import type {
  BaselineState,
  EventRecord,
  PeriodWindow,
  RoutineConfig,
  TargetedResponse,
} from '@subtract/contracts';
import { recovery } from './calendar';
import { evaluateStaticCoverage, resolveSourceRule } from './evidence';
import type { VisibilityContext } from './explain';
import { evaluateCandidate } from './optimize';
import type {
  CandidatePlan,
  ComparisonResult,
  PeriodPrediction,
  PlanResult,
  PlanningModel,
} from './types';

export type EpistemicClass =
  | 'OBSERVED_EVENT'
  | 'OWNER_ASSERTION'
  | 'ASSUMPTION'
  | 'MISSING_FACT'
  | 'INDEPENDENTLY_SCORED';

export interface ProvenanceEvidenceItem {
  id: string;
  epistemic: EpistemicClass;
  label: string;
  detail: string;
  timestamp: string | null;
  cutoff: string;
  beforeCutoff: boolean | null;
  ownerActorId: string | null;
  ownerName: string | null;
  source: string;
  redacted: boolean;
}

export interface CaseProvenanceTrace {
  subjectId: string;
  subjectLabel: string;
  subjectKey: string;
  scope: string;
  scopeLabel: string;
  obligationId: string;
  obligationLabel: string;
  obligationKind: string;
  field: string;
  periodKey: string;
  status: 'KEPT' | 'DROPPED' | 'RECOVERED' | 'ADDED';
  recipientNames: string[];
  triggerCondition: string;
  observedValueAtDecision: string | null;
  modeledValueAtDecision: string | null;
  earlierValue: string | null;
  minimalEvidenceDiff: string;
  uncertainty: string | null;
  causalityCaveat: string;
  accountableOwnerId: string | null;
  accountableOwnerName: string | null;
  survivingAlternatives: string[];
  evidenceItems: ProvenanceEvidenceItem[];
  independentlyScored: 'PASS' | 'MISS' | 'EXTRA' | 'UNSCORED';
}

export interface AlternativeDiagnostic {
  planKey: string;
  recurringMinutes: number;
  summary: string;
  feasible: boolean;
  uncoveredRequirements: Array<{
    requirementId: string;
    label: string;
    scope: string;
    scopeLabel: string;
    reason: string;
    whatMakesItWork: string;
  }>;
}

export interface FragilityFinding {
  faultKind: 'MISSING_REPLY' | 'STEP_UNAVAILABLE' | 'SOURCE_UNCONFIRMED' | 'OWNER_UNAVAILABLE';
  targetId: string;
  targetLabel: string;
  breaksCoverage: boolean;
  uncoveredLabels: string[];
  recoveryOwnerId: string;
  recoveryOwnerName: string;
  detectionTime: string;
  latestFallbackStart: string;
  marginMinutes: number;
  fallbackTooLate: boolean;
  explanation: string;
}

export interface ResilienceAnalysis {
  periodKey: string;
  localDate: string;
  isClose: boolean;
  proofStatus: PlanResult['proofStatus'];
  cheapestPlanKey: string | null;
  cheapestMinutes: number | null;
  cheapestProofNote: string;
  fragile: boolean;
  findings: FragilityFinding[];
  fallbackTooLate: boolean;
  cheapestResilientPlanKey: string | null;
  cheapestResilientMinutes: number | null;
  cheapestResilientSummary: string | null;
  resilienceExtraMinutes: number | null;
  resilienceNote: string;
  recoveryTiming: {
    status: string;
    checkGateAt: string;
    latestFallbackStart: string;
    deliveryDeadline: string;
    marginMinutes: number;
    backupOwnerId: string;
    backupOwnerName: string;
    backupAvailable: boolean;
    canRecover: boolean;
  };
}

function actorName(config: RoutineConfig, actorId?: string | null): string | null {
  if (!actorId) return null;
  return config.participants.find((p) => p.actorId === actorId)?.displayName ?? actorId;
}

function planLabel(config: RoutineConfig, plan: CandidatePlan): string {
  const delivery = config.choiceGroups.find((g) => g.kind === 'DELIVERY');
  const del = delivery?.options.find((o) => o.id === plan.selectedChoices[delivery.id]);
  const sLabel = (id: string) => config.scopes.find((s) => s.id === id)?.label ?? id;
  const checks = Object.entries(plan.modeByScope)
    .filter(([, m]) => m === 'CHECK')
    .map(([s]) => sLabel(s));
  const fulls = Object.entries(plan.modeByScope)
    .filter(([, m]) => m === 'FULL')
    .map(([s]) => sLabel(s));
  const parts: string[] = [];
  if (del && !del.isOriginalOutput) parts.push(del.label);
  else if (del) parts.push(del.label);
  if (fulls.length === Object.keys(plan.modeByScope).length && fulls.length > 0) parts.push('all full packs');
  else if (fulls.length > 0) parts.push(`${fulls.join(', ')} full`);
  if (checks.length > 0) parts.push(`${checks.join(', ')} check`);
  return parts.join(' + ');
}

/**
 * Traces one case & obligation across observed history, modeled history, epistemic classes,
 * minimal evidence diff, uncertainty, accountable owner, and surviving alternatives.
 * Works generically for date-change, current-state, and unconfirmed-fact obligations.
 */
export function traceCaseProvenance(params: {
  config: RoutineConfig;
  model: PlanningModel;
  period: PeriodWindow;
  baseline: BaselineState;
  events: ReadonlyArray<EventRecord>;
  responses: ReadonlyArray<TargetedResponse>;
  basePred?: PeriodPrediction;
  selectedPred?: PeriodPrediction;
  naivePred?: PeriodPrediction;
  comparison?: ComparisonResult | null;
  subjectId: string;
  obligationId: string;
  visibility: VisibilityContext;
}): CaseProvenanceTrace | null {
  const { config, period, events, responses, basePred, selectedPred, naivePred, comparison, subjectId, obligationId, visibility } = params;
  const subject = config.subjects.find((s) => s.id === subjectId);
  const obligation = config.obligations.find((o) => o.id === obligationId);
  if (!subject || !obligation) return null;

  const canViewScope =
    visibility.allowedScopes.has('*') || visibility.allowedScopes.has(subject.scope);
  const scopeDef = config.scopes.find((s) => s.id === subject.scope);
  const rule = resolveSourceRule(config.sourceRules, obligation.field, subject.scope, subject.id, period.localDate);
  const ownerId = rule?.owner ?? scopeDef?.ownerId ?? config.coordinatorId;
  const ownerName = actorName(config, ownerId);
  const isPrivateRedacted = Boolean(rule?.isPrivateSource && !visibility.canViewPrivateSources && !canViewScope);

  const inBase = (basePred?.predictedByObligation[obligationId] ?? []).includes(subjectId);
  const inSel = (selectedPred?.predictedByObligation[obligationId] ?? []).includes(subjectId);
  const inNaive = (naivePred?.predictedByObligation[obligationId] ?? []).includes(subjectId);
  const status: CaseProvenanceTrace['status'] =
    inBase && !inSel
      ? 'DROPPED'
      : inSel && !inNaive
        ? 'RECOVERED'
        : !inBase && inSel
          ? 'ADDED'
          : 'KEPT';

  const recipients = [
    ...new Set(
      config.requirements
        .filter((r) => r.active && (r.scope === subject.scope || r.scope === '*') && r.predicate === obligation.predicate)
        .map((r) => actorName(config, r.recipientActorId) ?? r.audience),
    ),
  ];

  const obsCell = basePred?.finalState[subjectId]?.fields[obligation.field];
  const modCell = selectedPred?.finalState[subjectId]?.fields[obligation.field];

  const windowEvents = events
    .filter(
      (e) =>
        e.subjectId === subjectId &&
        e.field === obligation.field &&
        Date.parse(e.observableAt) > Date.parse(period.previousCutoff) &&
        Date.parse(e.observableAt) <= Date.parse(period.cutoff),
    )
    .sort((a, b) => Date.parse(a.observableAt) - Date.parse(b.observableAt));

  const earlierValue = windowEvents[0]?.oldValue ?? params.baseline.values[subjectId]?.[obligation.field]?.value ?? null;
  const evidenceItems: ProvenanceEvidenceItem[] = [];

  for (const ev of windowEvents) {
    const masked = selectedPred?.maskedEvents.some((m) => m.eventId === ev.id) ?? false;
    evidenceItems.push({
      id: ev.id,
      epistemic: masked ? 'MISSING_FACT' : 'OBSERVED_EVENT',
      label: masked
        ? `${obligation.field} edit masked when preparation is removed`
        : `${obligation.field}: ${ev.oldValue ?? 'unset'} → ${ev.newValue ?? 'unset'}`,
      detail: isPrivateRedacted
        ? 'Restricted source record; details withheld outside scope owner.'
        : masked
          ? `Observed in full history at ${ev.observableAt}, but unavailable without the step that caused it.`
          : `Observed from ${ev.source} at ${ev.observableAt}.`,
      timestamp: ev.observableAt,
      cutoff: period.cutoff,
      beforeCutoff: Date.parse(ev.observableAt) <= Date.parse(period.cutoff),
      ownerActorId: ev.authorId ?? ownerId,
      ownerName: actorName(config, ev.authorId ?? ownerId),
      source: isPrivateRedacted ? 'Restricted source' : ev.source,
      redacted: isPrivateRedacted,
    });
  }

  if (rule) {
    const isAssertion = rule.confirmed && rule.origin !== 'UNKNOWN';
    evidenceItems.push({
      id: `rule:${rule.id}`,
      epistemic: isAssertion ? 'OWNER_ASSERTION' : rule.origin === 'UNKNOWN' ? 'MISSING_FACT' : 'ASSUMPTION',
      label:
        rule.origin === 'INDEPENDENT'
          ? `${rule.field} recorded independently`
          : rule.origin === 'REQUIRES_STEP'
            ? `${rule.field} recorded only during preparation`
            : `${rule.field} origin is unconfirmed`,
      detail: isPrivateRedacted
        ? 'Private source reference withheld outside assigned owner.'
        : rule.sourceReference || rule.rationale || 'No source note recorded yet.',
      timestamp: rule.confirmedAt ?? null,
      cutoff: period.cutoff,
      beforeCutoff: rule.confirmedAt ? Date.parse(rule.confirmedAt) <= Date.parse(period.cutoff) : null,
      ownerActorId: rule.owner,
      ownerName: actorName(config, rule.owner),
      source: isAssertion ? 'Owner confirmation' : 'Unconfirmed assumption',
      redacted: isPrivateRedacted,
    });
  }

  const scopeReplies = responses.filter(
    (r) => r.periodKey === period.key && r.scope === subject.scope && (!r.obligationId || r.obligationId === obligationId),
  );
  const reply = scopeReplies.filter((r) => r.confirmation !== 'ITEM_DRAFT').at(-1) ?? scopeReplies.at(-1);
  if (reply) {
    const includes = reply.subjectIds.includes(subjectId);
    evidenceItems.push({
      id: reply.id,
      epistemic: reply.kind === 'CANNOT_VERIFY' || reply.kind === 'PENDING' ? 'MISSING_FACT' : 'OWNER_ASSERTION',
      label:
        reply.kind === 'ITEMS'
          ? includes
            ? `Targeted check named ${subject.label}`
            : `Targeted check did not list ${subject.label}`
          : reply.kind === 'NONE'
            ? 'Targeted check confirmed none changed'
            : reply.kind === 'CANNOT_VERIFY'
              ? 'Owner reported: cannot verify'
              : 'Targeted check reply pending',
      detail: canViewScope ? reply.evidencePointer || 'No pointer recorded.' : 'Scoped reply reference withheld.',
      timestamp: reply.submittedAt,
      cutoff: period.cutoff,
      beforeCutoff: reply.submittedAt ? Date.parse(reply.submittedAt) <= Date.parse(period.cutoff) : null,
      ownerActorId: reply.submittedBy ?? reply.expectedRespondent,
      ownerName: actorName(config, reply.submittedBy ?? reply.expectedRespondent),
      source: 'Targeted check reply',
      redacted: !canViewScope,
    });
  } else if (selectedPred?.replyIssues.some((ri) => ri.scope === subject.scope)) {
    const issue = selectedPred.replyIssues.find((ri) => ri.scope === subject.scope)!;
    evidenceItems.push({
      id: `reply-missing:${subject.scope}`,
      epistemic: 'MISSING_FACT',
      label: `Reply issue: ${issue.code.toLowerCase().replace(/_/g, ' ')}`,
      detail: issue.message,
      timestamp: null,
      cutoff: period.cutoff,
      beforeCutoff: null,
      ownerActorId: issue.expectedRespondent ?? ownerId,
      ownerName: actorName(config, issue.expectedRespondent ?? ownerId),
      source: 'Check gate',
      redacted: false,
    });
  }

  let independentlyScored: CaseProvenanceTrace['independentlyScored'] = 'UNSCORED';
  const periodComp = comparison?.periods.find((p) => p.periodKey === period.key);
  const obComp = periodComp?.byObligation[obligationId];
  if (obComp) {
    if (obComp.missing.includes(subjectId)) independentlyScored = 'MISS';
    else if (obComp.extra.includes(subjectId)) independentlyScored = 'EXTRA';
    else independentlyScored = 'PASS';
    evidenceItems.push({
      id: `score:${period.key}:${obligationId}:${subjectId}`,
      epistemic: 'INDEPENDENTLY_SCORED',
      label:
        independentlyScored === 'MISS'
          ? 'Independent reference marked this case as missed'
          : independentlyScored === 'EXTRA'
            ? 'Independent reference did not expect this case'
            : 'Matched independent reference',
      detail: 'Scored against the sealed evaluator reference (separate from planning history).',
      timestamp: null,
      cutoff: period.cutoff,
      beforeCutoff: null,
      ownerActorId: null,
      ownerName: 'Independent evaluator',
      source: `Reference ${comparison?.referenceSetId ?? ''}`.trim(),
      redacted: false,
    });
  }

  const ambiguous = (selectedPred?.ambiguousOrdering ?? []).some(
    (a) => a.subjectId === subjectId && a.field === obligation.field,
  );
  const uncertaintyParts: string[] = [];
  if (ambiguous) uncertaintyParts.push('Multiple events share the same timestamp with indeterminate order.');
  if (rule?.origin === 'UNKNOWN') uncertaintyParts.push(`Origin of "${obligation.field}" is not confirmed yet.`);
  if (obsCell?.known && !modCell?.known) uncertaintyParts.push('Removing preparation hides the field value in modeled history.');

  const minimalEvidenceDiff =
    status === 'DROPPED'
      ? windowEvents.length > 0 && obsCell?.value !== modCell?.value
        ? `Smallest difference: ${obligation.field} moved from ${earlierValue ?? 'unset'} to ${obsCell?.value ?? 'unset'} in observed history, while modeled history still shows ${modCell?.value ?? 'unknown'} because ${ownerName ?? 'the owner'} records it only during preparation.`
        : `Smallest difference: no surviving evidence route supplies ${obligation.label} for ${scopeDef?.label ?? subject.scope} in this plan.`
      : status === 'RECOVERED'
        ? `Smallest repair: the scoped check from ${ownerName ?? 'the owner'} restores ${subject.label} for this occurrence without modifying Jira.`
        : status === 'ADDED'
          ? `Added relative to today's list: verify whether ${subject.label} reflects a new check answer or an unconfirmed rule.`
          : obsCell?.known && modCell?.known && obsCell.value === modCell.value
            ? `Unchanged: ${obligation.field}=${obsCell.value} remains visible without the removed preparation.`
            : `Retained by surviving evidence in this plan.`;

  const survivingAlternatives = config.routes
    .filter((rt) => rt.scope === subject.scope && rt.outputFactKey === `${obligation.factKeyPrefix}:${subject.scope}` && rt.confirmed)
    .filter((rt) => rt.allowedAudiences.includes('*') || visibility.allowedScopes.has('*') || visibility.allowedScopes.has(subject.scope))
    .map((rt) => rt.label);

  return {
    subjectId,
    subjectLabel: subject.label,
    subjectKey: subject.key,
    scope: subject.scope,
    scopeLabel: scopeDef?.label ?? subject.scope,
    obligationId,
    obligationLabel: obligation.label,
    obligationKind: obligation.kind,
    field: obligation.field,
    periodKey: period.key,
    status,
    recipientNames: recipients,
    triggerCondition:
      obligation.kind === 'CURRENT_STATE_EQUALS'
        ? `${obligation.field} equals "${obligation.targetValue ?? ''}" at cutoff`
        : obligation.kind === 'CHANGED_IN_WINDOW'
          ? `${obligation.field} changes between ${period.previousCutoff.slice(0, 10)} and ${period.localDate}`
          : `${obligation.field} is not independently confirmed as "${obligation.targetValue ?? ''}"`,
    observedValueAtDecision: obsCell?.known ? obsCell.value : null,
    modeledValueAtDecision: modCell?.known ? modCell.value : null,
    earlierValue,
    minimalEvidenceDiff,
    uncertainty: uncertaintyParts.length > 0 ? uncertaintyParts.join(' ') : null,
    causalityCaveat: 'Timing alone does not prove causality; confirm record origin with its accountable owner.',
    accountableOwnerId: ownerId,
    accountableOwnerName: ownerName,
    survivingAlternatives,
    evidenceItems,
    independentlyScored,
  };
}

/**
 * Explains why cheaper plausible rejected plans fail and what specific change would make each one work.
 */
export function analyzeAlternatives(params: {
  config: RoutineConfig;
  model: PlanningModel;
  planResult: PlanResult;
}): AlternativeDiagnostic[] {
  const { config, planResult } = params;
  const out: AlternativeDiagnostic[] = [];
  const seen = new Set<string>();
  const candidates: CandidatePlan[] = [];
  if (planResult.bestRejectedShortcut) candidates.push(planResult.bestRejectedShortcut);
  if (planResult.cheapestRejected && planResult.cheapestRejected.planKey !== planResult.bestRejectedShortcut?.planKey) {
    candidates.push(planResult.cheapestRejected);
  }
  for (const alt of planResult.alternatives) {
    if (!alt.feasible) candidates.push(alt);
  }

  for (const cand of candidates) {
    if (seen.has(cand.planKey)) continue;
    seen.add(cand.planKey);
    out.push({
      planKey: cand.planKey,
      recurringMinutes: cand.recurringMinutes,
      summary: planLabel(config, cand),
      feasible: cand.feasible,
      uncoveredRequirements: cand.coverage.uncoveredRequirements.map((gap) => {
        const sLabel = config.scopes.find((s) => s.id === gap.scope)?.label ?? gap.scope;
        const owner = actorName(config, gap.ownerActorId ?? config.scopes.find((s) => s.id === gap.scope)?.ownerId) ?? 'the owner';
        const whatMakesItWork =
          gap.kind === 'UNCONFIRMED'
            ? `Have ${owner} confirm whether the source is recorded independently, or add a check/full pack for ${sLabel}.`
            : gap.kind === 'MISSING_STEP'
              ? `Keep a targeted check or full pack for ${sLabel}, or move the source update before preparation.`
              : `Restore the unavailable step or provide an approved alternative route for ${sLabel}.`;
        return {
          requirementId: gap.requirementId,
          label: gap.requirementLabel,
          scope: gap.scope,
          scopeLabel: sLabel,
          reason: gap.reason,
          whatMakesItWork,
        };
      }),
    });
  }
  return out.sort((a, b) => a.recurringMinutes - b.recurringMinutes);
}

/**
 * Computes single-fault fragility, pre-approval fallback timing, and the cheapest resilient alternative
 * across the candidate plans already produced for this occurrence.
 * Never implies probabilities without data, and never claims BEST_FOUND is proven minimal.
 */
export function analyzeResilience(params: {
  config: RoutineConfig;
  model: PlanningModel;
  planResult: PlanResult;
  period: PeriodWindow;
  nowIso: string;
}): ResilienceAnalysis {
  const { config, model, planResult, period, nowIso } = params;
  const chosen = planResult.chosenPlan;
  const backupId = config.recoveryPolicy.backupOwnerId ?? config.coordinatorId;
  const backupParticipant = config.participants.find((p) => p.actorId === backupId);
  const backupAvailable = backupParticipant ? backupParticipant.available : true;

  const computeRec = (plan: CandidatePlan, extraUnavailableActors: string[] = []) => {
    const scopeModes = Object.entries(plan.modeByScope)
      .filter(([, m]) => m !== 'FULL')
      .map(([s]) => s);
    const fullSteps = scopeModes
      .map((s) => config.steps.find((st) => st.scope === s && st.kind === 'PREP'))
      .filter((st): st is NonNullable<typeof st> => Boolean(st));
    const scheduleSteps = fullSteps.map((st) => ({
      stepId: st.id,
      label: st.label,
      owner: st.owner,
      elapsedMinutes: st.elapsedMinutes,
      prerequisiteIds: [] as string[],
      available: st.available,
    }));
    const delGroup = config.choiceGroups.find((g) => g.kind === 'DELIVERY');
    const delOpt = delGroup?.options.find((o) => o.id === plan.deliveryOptionId) ?? delGroup?.options[0];
    if (delOpt) {
      for (const sid of delOpt.stepIds) {
        const st = config.steps.find((x) => x.id === sid);
        if (st) {
          scheduleSteps.push({
            stepId: st.id,
            label: st.label,
            owner: st.owner,
            elapsedMinutes: st.elapsedMinutes,
            prerequisiteIds: fullSteps.map((f) => f.id),
            available: st.available,
          });
        }
      }
    }
    const unavailableActors = [
      ...new Set([
        ...config.participants.filter((p) => !p.available).map((p) => p.actorId),
        ...extraUnavailableActors,
      ]),
    ];
    return recovery(
      {
        deliveryDeadline: period.deliveryDeadline,
        zone: config.zone,
        steps: scheduleSteps,
        policy: config.recoveryPolicy,
      },
      {
        backupOwnerId: backupId,
        backupAvailable: backupAvailable && !extraUnavailableActors.includes(backupId),
        unavailableActors,
      },
      nowIso,
    );
  };

  const proofNote =
    planResult.proofStatus === 'OPTIMAL'
      ? 'Proved smallest among valid plans for this occurrence.'
      : planResult.proofStatus === 'BEST_FOUND'
        ? 'Best plan found within the search budget (not proved minimal).'
        : planResult.proofStatus === 'INFEASIBLE'
          ? 'No supported reduction satisfies every hard requirement.'
          : 'Search did not resolve a winner.';

  const target = chosen ?? planResult.baselinePlan;
  const rec = computeRec(target);
  const findings: FragilityFinding[] = [];

  if (chosen) {
    // Fault 1: a required CHECK reply is missing or late.
    for (const [scopeId, mode] of Object.entries(chosen.modeByScope)) {
      if (mode !== 'CHECK') continue;
      const scopeDef = config.scopes.find((s) => s.id === scopeId);
      const ownerId = scopeDef?.ownerId ?? config.coordinatorId;
      const ownerName = actorName(config, ownerId) ?? ownerId;
      const checkSteps = config.steps.filter((st) => st.scope === scopeId && st.kind === 'CHECK').map((st) => st.id);
      const retainedWithoutCheck = new Set(chosen.retainedStepIds.filter((id) => !checkSteps.includes(id)));
      const cov = evaluateStaticCoverage({
        retainedStepIds: retainedWithoutCheck,
        steps: model.steps,
        routes: model.routes,
        sourceRuleMap: model.sourceRuleMap,
        requirements: model.requirements,
        isClose: model.isClose,
        assumeAllIndependent: false,
        allowUnconfirmedRoutes: false,
        localDate: period.localDate,
      });
      const lost = cov.uncoveredRequirements.map((g) => g.requirementLabel);
      const fallbackTooLate = !rec.canRecover || rec.status === 'WINDOW_CLOSED' || rec.marginMinutes < 0;
      if (lost.length > 0) {
        findings.push({
          faultKind: 'MISSING_REPLY',
          targetId: scopeId,
          targetLabel: `${scopeDef?.label ?? scopeId} check reply`,
          breaksCoverage: true,
          uncoveredLabels: lost,
          recoveryOwnerId: ownerId,
          recoveryOwnerName: ownerName,
          detectionTime: rec.checkGateAt,
          latestFallbackStart: rec.latestFallbackStart,
          marginMinutes: rec.marginMinutes,
          fallbackTooLate,
          explanation: fallbackTooLate
            ? `If ${ownerName}'s reply is missing, ${lost.length} requirement(s) break and the fallback window is already closed or unavailable.`
            : `If ${ownerName}'s reply is missing at ${rec.checkGateAt}, ${lost.length} requirement(s) break unless fallback starts by ${rec.latestFallbackStart} (${rec.marginMinutes} min margin).`,
        });
      }
    }

    // Fault 2: an owner becomes unavailable.
    for (const actorId of chosen.contributorIds) {
      const p = config.participants.find((x) => x.actorId === actorId);
      const ownedScopes = Object.entries(chosen.modeByScope)
        .filter(([sId, m]) => m !== 'SKIP' && config.scopes.find((s) => s.id === sId)?.ownerId === actorId)
        .map(([sId]) => sId);
      if (ownedScopes.length === 0 && actorId !== backupId) continue;
      const actorRec = computeRec(chosen, [actorId]);
      if (!actorRec.canRecover || actorId === backupId) {
        findings.push({
          faultKind: 'OWNER_UNAVAILABLE',
          targetId: actorId,
          targetLabel: p?.displayName ?? actorId,
          breaksCoverage: ownedScopes.length > 0,
          uncoveredLabels: ownedScopes.map((s) => config.scopes.find((x) => x.id === s)?.label ?? s),
          recoveryOwnerId: backupId,
          recoveryOwnerName: actorName(config, backupId) ?? backupId,
          detectionTime: actorRec.checkGateAt,
          latestFallbackStart: actorRec.latestFallbackStart,
          marginMinutes: actorRec.marginMinutes,
          fallbackTooLate: !actorRec.canRecover,
          explanation: `If ${p?.displayName ?? actorId} is unavailable, fallback cannot complete inside the window without backup reassignment.`,
        });
      }
    }

    // Fault 3: one dependent source step becomes unavailable.
    const checkedSteps = new Set<string>();
    for (const rule of config.sourceRules) {
      if (rule.origin !== 'REQUIRES_STEP') continue;
      for (const sid of rule.requiredStepIds) {
        if (checkedSteps.has(sid) || !chosen.retainedStepIds.includes(sid)) continue;
        checkedSteps.add(sid);
        const st = config.steps.find((x) => x.id === sid);
        const retainedWithoutStep = new Set(chosen.retainedStepIds.filter((id) => id !== sid));
        const cov = evaluateStaticCoverage({
          retainedStepIds: retainedWithoutStep,
          steps: model.steps,
          routes: model.routes,
          sourceRuleMap: model.sourceRuleMap,
          requirements: model.requirements,
          isClose: model.isClose,
          assumeAllIndependent: false,
          allowUnconfirmedRoutes: false,
          localDate: period.localDate,
        });
        const lost = cov.uncoveredRequirements.map((g) => g.requirementLabel);
        if (lost.length > 0) {
          findings.push({
            faultKind: 'STEP_UNAVAILABLE',
            targetId: sid,
            targetLabel: st?.label ?? sid,
            breaksCoverage: true,
            uncoveredLabels: lost,
            recoveryOwnerId: st?.owner ?? backupId,
            recoveryOwnerName: actorName(config, st?.owner ?? backupId) ?? backupId,
            detectionTime: rec.checkGateAt,
            latestFallbackStart: rec.latestFallbackStart,
            marginMinutes: rec.marginMinutes,
            fallbackTooLate: !rec.canRecover,
            explanation: `If "${st?.label ?? sid}" is dropped or unavailable, ${lost.length} requirement(s) lose support.`,
          });
        }
      }
    }
  }

  // Cheapest resilient alternative: among feasible candidates that do not rely on a CHECK reply
  // (or have a full pack / no missing-reply single point of failure) and keep recovery open.
  const isResilient = (cand: CandidatePlan): boolean => {
    if (!cand.feasible) return false;
    const hasCheck = Object.values(cand.modeByScope).some((m) => m === 'CHECK');
    if (hasCheck) return false;
    return computeRec(cand).canRecover || cand.planKey === planResult.baselinePlan.planKey;
  };
  const candidatePool = [
    ...planResult.alternatives,
    evaluateCandidate(model, model.baselineChoices, true),
  ];
  const resilientPool = candidatePool
    .filter((c) => c.feasible && isResilient(c))
    .sort((a, b) => a.recurringMinutes - b.recurringMinutes || a.planKey.localeCompare(b.planKey));
  const resilient = resilientPool[0] ?? null;

  const fragile = findings.some((f) => f.breaksCoverage);
  const fallbackTooLate = !rec.canRecover || rec.status === 'WINDOW_CLOSED' || rec.marginMinutes < 0;
  const extraMinutes = chosen && resilient ? resilient.recurringMinutes - chosen.recurringMinutes : null;

  return {
    periodKey: period.key,
    localDate: period.localDate,
    isClose: period.isClose,
    proofStatus: planResult.proofStatus,
    cheapestPlanKey: chosen?.planKey ?? null,
    cheapestMinutes: chosen?.recurringMinutes ?? null,
    cheapestProofNote: proofNote,
    fragile,
    findings,
    fallbackTooLate,
    cheapestResilientPlanKey: resilient?.planKey ?? null,
    cheapestResilientMinutes: resilient?.recurringMinutes ?? null,
    cheapestResilientSummary: resilient ? planLabel(config, resilient) : null,
    resilienceExtraMinutes: extraMinutes,
    resilienceNote: !chosen
      ? 'No reduction is feasible; keep the original routine.'
      : !fragile
        ? 'No single missing check reply breaks coverage in this plan.'
        : resilient && resilient.planKey !== chosen.planKey
          ? `Cheapest plan without a single reply dependency is ${resilient.recurringMinutes} min (${extraMinutes! >= 0 ? `+${extraMinutes}` : extraMinutes} min vs cheapest).`
          : 'Keeping the original full routine avoids check-reply fragility.',
    recoveryTiming: {
      status: rec.status,
      checkGateAt: rec.checkGateAt,
      latestFallbackStart: rec.latestFallbackStart,
      deliveryDeadline: rec.deliveryDeadline,
      marginMinutes: rec.marginMinutes,
      backupOwnerId: backupId,
      backupOwnerName: actorName(config, backupId) ?? backupId,
      backupAvailable,
      canRecover: rec.canRecover,
    },
  };
}
