import type { ActionIntent, AutomationMode, RoutineConfig, TrialControlData, TrialState } from '@subtract/contracts';
import { compile, evaluateCandidate, evaluateStaticCoverage } from '@subtract/engine';
import type { RoutineHeadRow } from './ports';

/**
 * The single authority resolver (§10, R03). Banner, issue panel, inbox, trial view, Automation and
 * Rovo explanations all call this one function so every surface agrees per group.
 *
 * FULL keeps original work; CHECK requires the defined check; SKIP excuses the approved work for this
 * cycle only. Anything unknown, stale, unauthorized or expired defaults to an unverified FULL.
 */
export interface ResolvedInstruction {
  scope: string;
  mode: AutomationMode;
  /** True only when a current, verified one-cycle authority (or a verified restoration) backs the mode. */
  verified: boolean;
  /** Plain reason the actor can read. */
  reason: string;
  /** Machine-readable reason code for tests and surfaces. */
  code:
    | 'NO_TRIAL'
    | 'NOT_IN_FORCE'
    | 'REVOKED'
    | 'EXPIRED'
    | 'WRONG_OCCURRENCE'
    | 'STALE_PLAN'
    | 'RESTORED'
    | 'SHARED_DEPENDENCY_FAILED'
    | 'UNVERIFIED_REPLACEMENT'
    | 'APPROVAL_WITHDRAWN'
    | 'UNMAPPED_SCOPE'
    | 'IN_FORCE';
  cycleKey: string | null;
  planHash: string | null;
  expiresAt: string | null;
  checkedAt: string;
}

const IN_FORCE_STATES: TrialState[] = ['ACTIVE', 'EVALUATING', 'RECOVERING', 'REVIEWING_OUTCOME'];

function unverified(scope: string, code: ResolvedInstruction['code'], reason: string, nowIso: string, trial?: TrialControlData | null): ResolvedInstruction {
  return {
    scope,
    mode: 'FULL',
    verified: false,
    code,
    reason,
    cycleKey: trial?.cycleKey ?? null,
    planHash: null,
    expiresAt: null,
    checkedAt: nowIso,
  };
}

/**
 * Groups whose approved reduction depends on a failed shared step. Recomputes coverage for the trial's
 * plan with the failed steps removed (and restored groups' full work added); any group left with an
 * uncovered requirement loses authority. A local failure therefore preserves independent groups, and a
 * failed shared dependency revokes every affected group.
 */
export function scopesAffectedByFailedSteps(config: RoutineConfig, trial: TrialControlData): Set<string> {
  const affected = new Set<string>();
  if (trial.failedStepIds.length === 0) return affected;
  const compiled = compile(config, trial.periodWindow, { isClose: trial.periodWindow.isClose });
  if (!compiled.ok) {
    for (const s of Object.keys(trial.modeByScope)) affected.add(s);
    return affected;
  }
  const model = compiled.model;
  const plan = evaluateCandidate(model, trial.selectedChoices, true);
  const failed = new Set(trial.failedStepIds);
  const retained = new Set(plan.retainedStepIds.filter((id) => !failed.has(id)));
  for (const scope of trial.restoredScopes) {
    for (const st of config.steps) if (st.scope === scope && st.kind === 'PREP' && !failed.has(st.id)) retained.add(st.id);
  }
  const coverage = evaluateStaticCoverage({
    retainedStepIds: retained,
    steps: model.steps,
    routes: model.routes,
    sourceRuleMap: model.sourceRuleMap,
    requirements: model.requirements,
    isClose: model.isClose,
    assumeAllIndependent: false,
    allowUnconfirmedRoutes: false,
    localDate: trial.periodWindow.localDate,
  });
  for (const gap of coverage.uncoveredRequirements) {
    if (gap.scope === '*') {
      for (const s of Object.keys(trial.modeByScope)) affected.add(s);
    } else {
      affected.add(gap.scope);
    }
  }
  return affected;
}

export function resolveInstruction(params: {
  head: RoutineHeadRow | null;
  config: RoutineConfig | null;
  scope: string;
  occurrence?: string;
  nowIso: string;
  /** Stored action records (source of truth for staged replacement tasks). */
  storedActions?: ReadonlyArray<ActionIntent>;
  /** Precomputed affected scopes (avoid recomputing per scope). */
  sharedFailureScopes?: ReadonlySet<string>;
}): ResolvedInstruction {
  const { head, config, scope, nowIso } = params;
  if (!head || !config || !head.controlData) {
    return unverified(scope, 'NO_TRIAL', 'No approved change is in force; do the original work.', nowIso);
  }
  const trial = head.controlData;
  if (!IN_FORCE_STATES.includes(head.state)) {
    return unverified(scope, 'NOT_IN_FORCE', `No change is in force (status ${head.state.toLowerCase().replace(/_/g, ' ')}); do the original work.`, nowIso, trial);
  }
  if (Date.parse(trial.expiresAt) <= Date.parse(nowIso)) {
    return unverified(scope, 'EXPIRED', `The one-cycle authority ended at ${trial.expiresAt}; do the original work.`, nowIso, trial);
  }
  if (params.occurrence && params.occurrence !== trial.cycleKey) {
    return unverified(scope, 'WRONG_OCCURRENCE', `The approved change covers ${trial.cycleKey} only; do the original work for ${params.occurrence}.`, nowIso, trial);
  }
  if (!trial.parallelPassed || (head.environment==='LIVE' && !trial.parallelRunId)) return unverified(scope,'STALE_PLAN','Independent validation is missing.',nowIso);
  if (!trial.planHash || trial.planHash !== head.planHash) {
    return unverified(scope, 'STALE_PLAN', 'The approved plan no longer matches the routine; do the original work until it is re-approved.', nowIso, trial);
  }
  if (trial.restoredScopes.includes(scope) || trial.instructionsRevokedScopes.includes(scope)) {
    return {
      scope,
      mode: 'FULL',
      verified: true,
      code: 'RESTORED',
      reason: `Original work was restored for this group in cycle ${trial.cycleKey}.`,
      cycleKey: trial.cycleKey,
      planHash: trial.planHash,
      expiresAt: trial.expiresAt,
      checkedAt: nowIso,
    };
  }
  if (!trial.instructionsValid) {
    return unverified(scope, 'REVOKED', 'Authority for this cycle was revoked; do the original work.', nowIso, trial);
  }
  if (trial.signatures.length === 0 || trial.signatures.some((s) => !s.signedAt || Boolean(s.withdrawnAt))) {
    return unverified(scope, 'APPROVAL_WITHDRAWN', 'A required approval is missing or was withdrawn; do the original work.', nowIso, trial);
  }
  const staged = (params.storedActions && params.storedActions.length > 0 ? params.storedActions : trial.actionIntents).filter(
    (a) => a.kind === 'STAGE_REVIEW_TASK' || a.kind === 'STAGE_CHECK_TASK',
  );
  const requiredChecks=Object.keys(trial.modeByScope).filter(k=>trial.modeByScope[k]==='CHECK');
  if (!staged.some(a=>a.kind==='STAGE_REVIEW_TASK') || requiredChecks.some(k=>!staged.some(a=>a.kind==='STAGE_CHECK_TASK' && a.scope===k)) || staged.some((a) => a.status !== 'VERIFIED')) {
    return unverified(scope, 'UNVERIFIED_REPLACEMENT', 'A replacement task is not verified in Jira yet; do the original work.', nowIso, trial);
  }
  const sharedFailures = params.sharedFailureScopes ?? scopesAffectedByFailedSteps(config, trial);
  if (sharedFailures.has(scope)) {
    return {
      scope,
      mode: 'FULL',
      verified: true,
      code: 'SHARED_DEPENDENCY_FAILED',
      reason: 'A shared input this group relied on failed; do the original work for this cycle.',
      cycleKey: trial.cycleKey,
      planHash: trial.planHash,
      expiresAt: trial.expiresAt,
      checkedAt: nowIso,
    };
  }
  const mode = trial.modeByScope[scope];
  if (!mode) {
    return unverified(scope, 'UNMAPPED_SCOPE', 'This group is not part of the approved change; do the original work.', nowIso, trial);
  }
  const label = mode === 'SKIP' ? 'skip the approved work' : mode === 'CHECK' ? 'do the defined check instead of the full work' : 'do the original work';
  return {
    scope,
    mode,
    verified: true,
    code: 'IN_FORCE',
    reason: `Approved for cycle ${trial.cycleKey} only: ${label}. Ends ${trial.expiresAt}.`,
    cycleKey: trial.cycleKey,
    planHash: trial.planHash,
    expiresAt: trial.expiresAt,
    checkedAt: nowIso,
  };
}

export function resolveAllInstructions(params: {
  head: RoutineHeadRow | null;
  config: RoutineConfig | null;
  occurrence?: string;
  nowIso: string;
  storedActions?: ReadonlyArray<ActionIntent>;
}): Record<string, ResolvedInstruction> {
  const out: Record<string, ResolvedInstruction> = {};
  if (!params.config) return out;
  const trial = params.head?.controlData;
  const shared = trial && params.config ? scopesAffectedByFailedSteps(params.config, trial) : new Set<string>();
  for (const s of params.config.scopes) {
    out[s.id] = resolveInstruction({ ...params, scope: s.id, sharedFailureScopes: shared });
  }
  return out;
}
