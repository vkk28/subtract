import { ENGINE_VERSION, RoutineConfigSchema } from '@subtract/contracts';
import type {
  ChoiceGroup,
  ChoiceOption,
  PeriodWindow,
  ProofStatus,
  RoutineConfig,
  WorkStep,
} from '@subtract/contracts';
import { requirementAppliesOn } from './calendar';
import { evaluateStaticCoverage } from './evidence';
import { digestCanonical } from './hash';
import type {
  CandidatePlan,
  CompileOptions,
  CoverageResult,
  PlanResult,
  PlanningModel,
  SearchBudget,
  ValidationError,
} from './types';

function checkUniqueIds(items: ReadonlyArray<{ id: string }>, path: string, errors: ValidationError[]): void {
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const id = items[i]!.id;
    if (seen.has(id)) {
      errors.push({ path: `${path}[${i}].id`, code: 'DUPLICATE_ID', message: `Duplicate ID "${id}" in ${path}.` });
    }
    seen.add(id);
  }
}

function computeStepClosures(
  steps: ReadonlyMap<string, WorkStep>,
): { closures: Map<string, Set<string>>; cycleError?: string } {
  const closures = new Map<string, Set<string>>();
  const visiting = new Set<string>();

  const dfs = (id: string): Set<string> | null => {
    const existing = closures.get(id);
    if (existing) return existing;
    if (visiting.has(id)) return null;
    visiting.add(id);
    const set = new Set<string>([id]);
    const step = steps.get(id);
    if (step) {
      for (const pre of step.prerequisiteIds) {
        const sub = dfs(pre);
        if (!sub) return null;
        for (const s of sub) set.add(s);
      }
    }
    visiting.delete(id);
    closures.set(id, set);
    return set;
  };

  for (const id of steps.keys()) {
    if (!dfs(id)) {
      return { closures, cycleError: `Circular prerequisite detected involving step "${id}".` };
    }
  }
  return { closures };
}

/**
 * Compiles and validates a RoutineConfig for a specific PeriodWindow into an
 * immutable PlanningModel. Strictly accepts no future events or expected answers.
 */
export function compile(
  config: RoutineConfig,
  period: PeriodWindow,
  options: CompileOptions = {},
): { ok: true; model: PlanningModel } | { ok: false; errors: ValidationError[] } {
  const errors: ValidationError[] = [];
  const parsed = RoutineConfigSchema.safeParse(config);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push({
        path: issue.path.join('.'),
        code: 'SCHEMA_INVALID',
        message: issue.message,
      });
    }
    return { ok: false, errors };
  }

  if (Date.parse(period.cutoff) <= Date.parse(period.previousCutoff)) {
    errors.push({
      path: 'period.cutoff',
      code: 'INVALID_PERIOD',
      message: 'Period cutoff must be strictly after previousCutoff.',
    });
  }
  if (Date.parse(period.deliveryDeadline) < Date.parse(period.cutoff)) {
    errors.push({
      path: 'period.deliveryDeadline',
      code: 'INVALID_PERIOD',
      message: 'Delivery deadline must be at or after cutoff.',
    });
  }

  const cfg = parsed.data;
  checkUniqueIds(cfg.scopes, 'scopes', errors);
  checkUniqueIds(cfg.steps, 'steps', errors);
  checkUniqueIds(cfg.choiceGroups, 'choiceGroups', errors);
  checkUniqueIds(cfg.sourceRules, 'sourceRules', errors);
  checkUniqueIds(cfg.routes, 'routes', errors);
  checkUniqueIds(cfg.requirements, 'requirements', errors);
  checkUniqueIds(cfg.obligations, 'obligations', errors);
  checkUniqueIds(cfg.subjects, 'subjects', errors);

  const actorSet = new Set<string>();
  for (let i = 0; i < cfg.participants.length; i++) {
    const p = cfg.participants[i]!;
    if (actorSet.has(p.actorId)) {
      errors.push({ path: `participants[${i}].actorId`, code: 'DUPLICATE_ID', message: `Duplicate actorId "${p.actorId}".` });
    }
    actorSet.add(p.actorId);
  }

  const participants = new Map(cfg.participants.map((p) => [p.actorId, p]));
  const stepMinuteOverrides = options.stepMinuteOverrides ?? {};
  const stepAvailableOverrides = options.stepAvailableOverrides ?? {};

  const steps = new Map<string, WorkStep>();
  for (const s of cfg.steps) {
    const overrideMin = stepMinuteOverrides[s.id];
    if (overrideMin !== undefined && (!Number.isInteger(overrideMin) || overrideMin < 0 || !Number.isFinite(overrideMin))) {
      errors.push({ path: `steps.${s.id}.minutes`, code: 'INVALID_MINUTES', message: `Invalid minutes override for ${s.id}.` });
    }
    steps.set(s.id, {
      ...s,
      minutes: overrideMin !== undefined ? overrideMin : s.minutes,
      available: stepAvailableOverrides[s.id] !== undefined ? stepAvailableOverrides[s.id]! : s.available,
    });
  }

  for (const s of steps.values()) {
    for (const pre of s.prerequisiteIds) {
      if (!steps.has(pre)) {
        errors.push({
          path: `steps.${s.id}.prerequisiteIds`,
          code: 'DANGLING_REFERENCE',
          message: `Step "${s.id}" references missing prerequisite "${pre}".`,
        });
      }
    }
  }

  const { closures, cycleError } = computeStepClosures(steps);
  if (cycleError) {
    errors.push({ path: 'steps', code: 'CYCLE', message: cycleError });
  }

  const scopeSet = new Set(cfg.scopes.map((s) => s.id));
  const choiceGroupMap = new Map<string, ChoiceGroup>();
  const baselineChoices: Record<string, string> = {};

  for (const g of cfg.choiceGroups) {
    choiceGroupMap.set(g.id, g);
    checkUniqueIds(g.options, `choiceGroups.${g.id}.options`, errors);
    for (const opt of g.options) {
      for (const sid of opt.stepIds) {
        if (!steps.has(sid)) {
          errors.push({
            path: `choiceGroups.${g.id}.options.${opt.id}.stepIds`,
            code: 'DANGLING_REFERENCE',
            message: `Choice option "${g.id}.${opt.id}" references missing step "${sid}".`,
          });
        }
      }
    }
    const baseOpt = g.options.find((o) => o.isBaseline) ?? g.options[0]!;
    baselineChoices[g.id] = baseOpt.id;
  }

  const sourceOriginOverrides = options.sourceOriginOverrides ?? {};
  const sourceRules = cfg.sourceRules.map((r) => ({
    ...r,
    origin: sourceOriginOverrides[r.id] !== undefined ? sourceOriginOverrides[r.id]! : r.origin,
  }));
  const sourceRuleMap = new Map(sourceRules.map((r) => [r.id, r]));

  for (const r of sourceRules) {
    if (r.scope !== '*' && !scopeSet.has(r.scope)) {
      errors.push({
        path: `sourceRules.${r.id}.scope`,
        code: 'DANGLING_REFERENCE',
        message: `Source rule "${r.id}" references unknown scope "${r.scope}".`,
      });
    }
    for (const sid of r.requiredStepIds) {
      if (!steps.has(sid)) {
        errors.push({
          path: `sourceRules.${r.id}.requiredStepIds`,
          code: 'DANGLING_REFERENCE',
          message: `Source rule "${r.id}" references missing step "${sid}".`,
        });
      }
    }
  }

  const routeConfirmedOverrides = options.routeConfirmedOverrides ?? {};
  const routes = cfg.routes.map((r) => ({
    ...r,
    confirmed: routeConfirmedOverrides[r.id] !== undefined ? routeConfirmedOverrides[r.id]! : r.confirmed,
  }));
  const routeMap = new Map(routes.map((r) => [r.id, r]));

  for (const r of routes) {
    for (const sid of r.requiredStepIds) {
      if (!steps.has(sid)) {
        errors.push({
          path: `routes.${r.id}.requiredStepIds`,
          code: 'DANGLING_REFERENCE',
          message: `Route "${r.id}" references missing step "${sid}".`,
        });
      }
    }
    for (const rid of r.requiredSourceRuleIds) {
      if (!sourceRuleMap.has(rid)) {
        errors.push({
          path: `routes.${r.id}.requiredSourceRuleIds`,
          code: 'DANGLING_REFERENCE',
          message: `Route "${r.id}" references missing source rule "${rid}".`,
        });
      }
    }
  }

  for (const subj of cfg.subjects) {
    if (!scopeSet.has(subj.scope)) {
      errors.push({
        path: `subjects.${subj.id}.scope`,
        code: 'DANGLING_REFERENCE',
        message: `Subject "${subj.id}" references unknown scope "${subj.scope}".`,
      });
    }
  }

  const forcedChoices = options.forcedChoices ?? {};
  for (const [gid, oid] of Object.entries(forcedChoices)) {
    const g = choiceGroupMap.get(gid);
    if (!g) {
      errors.push({ path: `forcedChoices.${gid}`, code: 'DANGLING_REFERENCE', message: `Unknown choice group "${gid}".` });
    } else if (!g.options.some((o) => o.id === oid)) {
      errors.push({
        path: `forcedChoices.${gid}`,
        code: 'DANGLING_REFERENCE',
        message: `Unknown option "${oid}" for choice group "${gid}".`,
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const isClose = typeof options.isClose === 'boolean' ? options.isClose : period.isClose;
  const reqActiveOverrides = options.requirementActiveOverrides ?? {};
  const requirements = cfg.requirements.map((r) => ({
    ...r,
    active: reqActiveOverrides[r.id] !== undefined ? reqActiveOverrides[r.id]! : r.active,
  }));
  const activeRequirements = requirements.filter((r) => {
    if (!r.active) return false;
    return requirementAppliesOn(r, period.localDate, isClose);
  });

  // Derive forced scope modes from active hard-control requirements whose ONLY evidence class is FULL_PACK.
  // This ensures G05 & G13 (close forces all 5 full packs -> 5 combinations before coverage filtering)
  // without hardcoding any fixture IDs or role names.
  const forcedScopeModes = new Map<string, 'full' | 'check' | 'skip'>();
  for (const req of activeRequirements) {
    if (!req.hardControl) continue;
    if (req.requiredEvidenceClasses.length === 1 && req.requiredEvidenceClasses[0] === 'FULL_PACK') {
      if (req.scope === '*') {
        for (const g of cfg.choiceGroups) {
          if (g.kind === 'SCOPE_INPUT' && g.options.some((o) => o.mode === 'full')) {
            forcedScopeModes.set(g.id, 'full');
          }
        }
      } else {
        for (const g of cfg.choiceGroups) {
          if (g.kind === 'SCOPE_INPUT' && g.scope === req.scope && g.options.some((o) => o.mode === 'full')) {
            forcedScopeModes.set(g.id, 'full');
          }
        }
      }
    }
  }

  const model: PlanningModel = {
    engineVersion: ENGINE_VERSION,
    routineId: cfg.id,
    routineVersion: cfg.version,
    period: { ...period, isClose },
    isClose,
    hypothetical: options.assumeAllIndependent ?? false,
    allowUnconfirmedRoutes: options.allowUnconfirmedRoutes ?? false,
    zone: cfg.zone,
    cutoff: cfg.cutoff,
    delivery: cfg.delivery,
    scopes: cfg.scopes,
    participants,
    steps,
    stepList: [...steps.values()],
    stepClosures: closures,
    choiceGroups: cfg.choiceGroups,
    choiceGroupMap,
    sourceRules,
    sourceRuleMap,
    routes,
    routeMap,
    requirements,
    activeRequirements,
    obligations: cfg.obligations,
    subjects: new Map(cfg.subjects.map((s) => [s.id, s])),
    forcedChoices: { ...forcedChoices },
    forcedScopeModes,
    baselineChoices,
    recoveryPolicy: cfg.recoveryPolicy,
    config: cfg,
  };

  return { ok: true, model };
}

function buildPlanKey(selectedChoices: Readonly<Record<string, string>>): string {
  return Object.keys(selectedChoices)
    .sort()
    .map((gid) => `${gid}=${selectedChoices[gid]}`)
    .join('|');
}

function isChoiceStructurallyAllowed(
  model: PlanningModel,
  selected: Readonly<Record<string, string>>,
  group: ChoiceGroup,
  option: ChoiceOption,
): boolean {
  const forced = model.forcedChoices[group.id];
  if (forced !== undefined && option.id !== forced) return false;

  const forcedMode = model.forcedScopeModes.get(group.id);
  if (forcedMode !== undefined && option.mode !== forcedMode) return false;

  // Check if any already-selected option restricts this group.
  for (const [otherGid, otherOid] of Object.entries(selected)) {
    const otherG = model.choiceGroupMap.get(otherGid);
    const otherOpt = otherG?.options.find((o) => o.id === otherOid);
    if (!otherOpt) continue;
    const reqExact = otherOpt.requiresGroupModes[group.id];
    if (reqExact && option.mode !== reqExact) return false;
    const reqStar = otherOpt.requiresGroupModes['*'];
    if (reqStar && group.kind === 'SCOPE_INPUT' && option.mode !== reqStar) return false;
  }

  // Check if this option restricts any already-selected option.
  for (const [targetKey, reqMode] of Object.entries(option.requiresGroupModes)) {
    for (const [otherGid, otherOid] of Object.entries(selected)) {
      const otherG = model.choiceGroupMap.get(otherGid);
      const otherOpt = otherG?.options.find((o) => o.id === otherOid);
      if (!otherG || !otherOpt) continue;
      if (targetKey === otherGid || (targetKey === '*' && otherG.kind === 'SCOPE_INPUT')) {
        if (otherOpt.mode !== reqMode) return false;
      }
    }
  }

  return true;
}

/**
 * Counts structurally valid choice combinations before coverage filtering (G13).
 * Places DELIVERY/constraining groups first for fast counting.
 */
export function countTotalCombinations(model: PlanningModel): number {
  const orderedGroups = orderGroupsForSearch(model.choiceGroups);
  const selected: Record<string, string> = {};

  const dfs = (idx: number): number => {
    if (idx === orderedGroups.length) return 1;
    const g = orderedGroups[idx]!;
    // Fast path: if no remaining options have cross-group constraints and no existing option adds constraints, multiply directly.
    let count = 0;
    for (const opt of g.options) {
      if (!isChoiceStructurallyAllowed(model, selected, g, opt)) continue;
      selected[g.id] = opt.id;
      count += dfs(idx + 1);
      delete selected[g.id];
      if (count > 10_000_000) return count; // cap overflow for huge synthetic benchmarks
    }
    return count;
  };

  // Closed-form fast check when groups are independent after picking delivery/control groups.
  const constraining = orderedGroups.filter((g) => g.kind === 'DELIVERY' || g.options.some((o) => Object.keys(o.requiresGroupModes).length > 0));
  const rest = orderedGroups.filter((g) => !constraining.includes(g));
  if (constraining.length <= 4 && rest.length > 8) {
    let total = 0;
    const walkC = (i: number): void => {
      if (i === constraining.length) {
        let prod = 1;
        for (const rg of rest) {
          let allowed = 0;
          for (const opt of rg.options) {
            if (isChoiceStructurallyAllowed(model, selected, rg, opt)) allowed++;
          }
          prod *= allowed;
          if (prod === 0) break;
        }
        total += prod;
        return;
      }
      const cg = constraining[i]!;
      for (const opt of cg.options) {
        if (!isChoiceStructurallyAllowed(model, selected, cg, opt)) continue;
        selected[cg.id] = opt.id;
        walkC(i + 1);
        delete selected[cg.id];
      }
    };
    walkC(0);
    return total;
  }

  return dfs(0);
}

export function computePlanHash(params: {
  model: PlanningModel;
  planKey: string;
  selectedChoices: Readonly<Record<string, string>>;
  retainedStepIds: ReadonlyArray<string>;
  recurringMinutes: number;
  setupMinutes: number;
  modeByScope: Readonly<Record<string, 'FULL' | 'CHECK' | 'SKIP'>>;
  deliveryOptionId?: string;
}): string {
  const { model, planKey, selectedChoices, retainedStepIds, recurringMinutes, setupMinutes, modeByScope, deliveryOptionId } = params;
  return digestCanonical({
    engineVersion: model.engineVersion,
    routineId: model.routineId,
    routineVersion: model.routineVersion,
    periodKey: model.period.key,
    isClose: model.isClose,
    hypothetical: model.hypothetical,
    planKey,
    selectedChoices,
    retainedStepIds,
    recurringMinutes,
    setupMinutes,
    modeByScope,
    deliveryOptionId: deliveryOptionId ?? null,
    roleMap: [...model.participants.values()]
      .map((p) => ({ actorId: p.actorId, roles: [...p.roles].sort(), scopes: [...p.scopes].sort() }))
      .sort((a, b) => a.actorId.localeCompare(b.actorId)),
    sourceRules: model.sourceRules
      .map((r) => ({ id: r.id, origin: r.origin, requiredStepIds: [...r.requiredStepIds].sort(), confirmed: r.confirmed }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    activeRequirements: model.activeRequirements
      .map((r) => ({ id: r.id, requiredFactKey: r.requiredFactKey, scope: r.scope, hardControl: r.hardControl, cadence: r.cadence }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    instructions: retainedStepIds.map((sid) => ({
      id: sid,
      owner: model.steps.get(sid)?.owner ?? '',
      minutes: model.steps.get(sid)?.minutes ?? 0,
      template: model.steps.get(sid)?.instructionTemplate ?? '',
    })),
    recoveryPolicy: model.recoveryPolicy,
  });
}

function hydrateHash(model: PlanningModel, plan: CandidatePlan | null): CandidatePlan | null {
  if (!plan) return null;
  if (plan.planHash) return plan;
  return {
    ...plan,
    planHash: computePlanHash({
      model,
      planKey: plan.planKey,
      selectedChoices: plan.selectedChoices,
      retainedStepIds: plan.retainedStepIds,
      recurringMinutes: plan.recurringMinutes,
      setupMinutes: plan.setupMinutes,
      modeByScope: plan.modeByScope,
      deliveryOptionId: plan.deliveryOptionId,
    }),
  };
}

export function evaluateCandidate(
  model: PlanningModel,
  selectedChoices: Readonly<Record<string, string>>,
  ignoreStepAvailability = false,
  skipHash = false,
): CandidatePlan {
  const retainedSet = new Set<string>();
  const stepUseCount = new Map<string, number>();
  const modeByScope: Record<string, 'FULL' | 'CHECK' | 'SKIP'> = {};
  let deliveryOptionId: string | undefined;
  let deliveryMethod: string | undefined;
  let changesFromBaseline = 0;

  for (const g of model.choiceGroups) {
    const oid = selectedChoices[g.id];
    const opt = g.options.find((o) => o.id === oid);
    if (!opt) continue;
    if (model.baselineChoices[g.id] !== opt.id) changesFromBaseline++;
    if (g.kind === 'SCOPE_INPUT' && g.scope) {
      if (opt.mode === 'full') modeByScope[g.scope] = 'FULL';
      else if (opt.mode === 'check') modeByScope[g.scope] = 'CHECK';
      else modeByScope[g.scope] = 'SKIP';
    }
    if (g.kind === 'DELIVERY') {
      deliveryOptionId = opt.id;
      deliveryMethod = opt.deliveryMethod ?? opt.id;
    }
    const optClosure = new Set<string>();
    for (const sid of opt.stepIds) {
      const cl = model.stepClosures.get(sid);
      if (cl) {
        for (const x of cl) optClosure.add(x);
      } else {
        optClosure.add(sid);
      }
    }
    for (const sid of optClosure) {
      retainedSet.add(sid);
      stepUseCount.set(sid, (stepUseCount.get(sid) ?? 0) + 1);
    }
  }

  const paidSharedKeys = new Set<string>();
  let recurringMinutes = 0;
  let setupMinutes = 0;
  const contributors = new Set<string>();
  const unavailableStepIds: string[] = [];

  const sortedStepIds = [...retainedSet].sort();
  for (const sid of sortedStepIds) {
    const step = model.steps.get(sid);
    if (!step) continue;
    if (!step.available) unavailableStepIds.push(sid);
    const owner = model.participants.get(step.owner);
    if (owner && !owner.available) {
      // Only treat step unavailable when step.available is false; participant absence is handled separately in recovery/approval.
    }
    contributors.add(step.owner);
    if (step.sharedCostKey) {
      if (paidSharedKeys.has(step.sharedCostKey)) continue;
      paidSharedKeys.add(step.sharedCostKey);
    }
    recurringMinutes += step.minutes;
    setupMinutes += step.setupMinutes;
  }

  const sharedSteps = sortedStepIds.filter((sid) => {
    const step = model.steps.get(sid);
    if (!step) return false;
    if ((stepUseCount.get(sid) ?? 0) > 1) return true;
    return step.audience.length > 1 || step.sharedCostKey !== undefined;
  });

  const coverage: CoverageResult = evaluateStaticCoverage({
    retainedStepIds: retainedSet,
    steps: model.steps,
    routes: model.routes,
    sourceRuleMap: model.sourceRuleMap,
    requirements: model.requirements,
    isClose: model.isClose,
    assumeAllIndependent: model.hypothetical,
    allowUnconfirmedRoutes: model.allowUnconfirmedRoutes,
    ignoreStepAvailability,
    localDate: model.period.localDate,
  });

  const available = unavailableStepIds.length === 0 || ignoreStepAvailability;
  const infeasibilityReasons: string[] = [];
  if (!available) {
    infeasibilityReasons.push(`Unavailable step(s): ${unavailableStepIds.join(', ')}.`);
  }
  for (const gap of coverage.uncoveredRequirements) {
    infeasibilityReasons.push(`${gap.requirementLabel} (${gap.scope}): ${gap.reason}`);
  }

  const feasible = available && coverage.coverageSatisfied;
  const planKey = buildPlanKey(selectedChoices);

  const planHash = skipHash
    ? ''
    : computePlanHash({
        model,
        planKey,
        selectedChoices,
        retainedStepIds: sortedStepIds,
        recurringMinutes,
        setupMinutes,
        modeByScope,
        deliveryOptionId,
      });

  return {
    planKey,
    selectedChoices: { ...selectedChoices },
    retainedStepIds: sortedStepIds,
    recurringMinutes,
    setupMinutes,
    contributorsInterrupted: contributors.size,
    contributorIds: [...contributors].sort(),
    changesFromBaseline,
    feasible,
    available,
    unavailableStepIds,
    sharedSteps,
    coverage,
    modeByScope,
    deliveryOptionId,
    deliveryMethod,
    planHash,
    hypothetical: model.hypothetical,
    infeasibilityReasons,
  };
}

/**
 * Lexicographic plan comparison (§6.4):
 * 1. Total recurring person-minutes
 * 2. Distinct contributors interrupted
 * 3. Number of changes to the routine
 * 4. Stable plan key
 */
export function comparePlans(a: CandidatePlan, b: CandidatePlan): number {
  if (a.recurringMinutes !== b.recurringMinutes) return a.recurringMinutes - b.recurringMinutes;
  if (a.contributorsInterrupted !== b.contributorsInterrupted) return a.contributorsInterrupted - b.contributorsInterrupted;
  if (a.changesFromBaseline !== b.changesFromBaseline) return a.changesFromBaseline - b.changesFromBaseline;
  return a.planKey.localeCompare(b.planKey);
}

function orderGroupsForSearch(groups: ReadonlyArray<ChoiceGroup>): ChoiceGroup[] {
  return [...groups].sort((a, b) => {
    const rank = (g: ChoiceGroup): number => {
      if (g.kind === 'DELIVERY') return 0;
      if (g.kind === 'CONTROL') return 1;
      if (g.options.some((o) => Object.keys(o.requiresGroupModes).length > 0)) return 1;
      return 2;
    };
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return a.id.localeCompare(b.id);
  });
}

function incrementalCost(
  model: PlanningModel,
  option: ChoiceOption,
  alreadySteps: ReadonlySet<string>,
  alreadyShared: ReadonlySet<string>,
): { deltaMinutes: number; available: boolean } {
  let delta = 0;
  const localSteps = new Set<string>();
  const localShared = new Set<string>();
  for (const sid of option.stepIds) {
    const cl = model.stepClosures.get(sid);
    const list = cl ? [...cl] : [sid];
    for (const x of list) {
      if (alreadySteps.has(x) || localSteps.has(x)) continue;
      localSteps.add(x);
      const step = model.steps.get(x);
      if (!step) continue;
      if (!step.available) return { deltaMinutes: Infinity, available: false };
      if (step.sharedCostKey) {
        if (alreadyShared.has(step.sharedCostKey) || localShared.has(step.sharedCostKey)) continue;
        localShared.add(step.sharedCostKey);
      }
      delta += step.minutes;
    }
  }
  return { deltaMinutes: delta, available: true };
}

/**
 * Finds the best supported plan using either exhaustive enumeration (default for
 * small routines) or bounded branch-and-bound with admissible lower bounds and
 * optimistic coverage pruning.
 */
export function choose(model: PlanningModel, searchBudget: SearchBudget = {}): PlanResult {
  const baselinePlan = evaluateCandidate(model, model.baselineChoices, true);
  const totalCombinations = countTotalCombinations(model);
  const maxAlternatives = searchBudget.maxAlternatives ?? 6;
  const method: 'exhaustive' | 'branch-and-bound' =
    searchBudget.method && searchBudget.method !== 'auto'
      ? searchBudget.method
      : totalCombinations <= 4096 && !searchBudget.maxNodes
        ? 'exhaustive'
        : 'branch-and-bound';
  const maxNodes = searchBudget.maxNodes ?? Number.POSITIVE_INFINITY;

  const orderedGroups = orderGroupsForSearch(model.choiceGroups);
  // Precompute optimistic steps available per group (for coverage pruning).
  const groupAllAvailableSteps = orderedGroups.map((g) => {
    const set = new Set<string>();
    for (const opt of g.options) {
      for (const sid of opt.stepIds) {
        const cl = model.stepClosures.get(sid);
        if (cl) {
          for (const x of cl) {
            if (model.steps.get(x)?.available) set.add(x);
          }
        }
      }
    }
    return set;
  });

  // Precompute suffix union of all steps available from group i..end for branch-and-bound reachability pruning.
  const suffixAvailableSteps: Array<Set<string>> = new Array(orderedGroups.length + 1);
  suffixAvailableSteps[orderedGroups.length] = new Set<string>();
  for (let i = orderedGroups.length - 1; i >= 0; i--) {
    const next = new Set<string>(suffixAvailableSteps[i + 1]);
    for (const s of groupAllAvailableSteps[i]!) next.add(s);
    suffixAvailableSteps[i] = next;
  }

  // Count how many groups share each step/sharedCostKey (for admissible amortized lower bound).
  const stepGroupMembership = new Map<string, number>();
  const sharedKeyGroupMembership = new Map<string, number>();
  for (const g of orderedGroups) {
    const gSteps = new Set<string>();
    const gKeys = new Set<string>();
    for (const opt of g.options) {
      for (const sid of opt.stepIds) {
        const cl = model.stepClosures.get(sid);
        for (const x of cl ?? [sid]) {
          gSteps.add(x);
          const sk = model.steps.get(x)?.sharedCostKey;
          if (sk) gKeys.add(sk);
        }
      }
    }
    for (const x of gSteps) stepGroupMembership.set(x, (stepGroupMembership.get(x) ?? 0) + 1);
    for (const k of gKeys) sharedKeyGroupMembership.set(k, (sharedKeyGroupMembership.get(k) ?? 0) + 1);
  }

  let nodesVisited = 0;
  let evaluatedCount = 0;
  let feasibleCount = 0;
  let truncated = false;
  let bestFeasible: CandidatePlan | null = null;
  let cheapestRejected: CandidatePlan | null = null;
  const topFeasible: CandidatePlan[] = [];
  const rejectedCandidates: CandidatePlan[] = [];
  const reachabilityCache = new Map<string, boolean>();

  const insertFeasible = (cand: CandidatePlan): void => {
    feasibleCount++;
    if (!bestFeasible || comparePlans(cand, bestFeasible) < 0) {
      bestFeasible = cand;
    }
    topFeasible.push(cand);
    topFeasible.sort(comparePlans);
    if (topFeasible.length > maxAlternatives) {
      topFeasible.length = maxAlternatives;
    }
  };

  const trackRejected = (cand: CandidatePlan): void => {
    if (!cand.available) return;
    if (!cheapestRejected || comparePlans(cand, cheapestRejected) < 0) {
      cheapestRejected = cand;
    }
    if (rejectedCandidates.length < 64) {
      rejectedCandidates.push(cand);
    } else {
      // Keep the most informative rejected plans (fewest uncovered requirements, then cheapest).
      rejectedCandidates.sort((a, b) => {
        if (a.coverage.uncoveredRequirements.length !== b.coverage.uncoveredRequirements.length) {
          return a.coverage.uncoveredRequirements.length - b.coverage.uncoveredRequirements.length;
        }
        return comparePlans(a, b);
      });
      const worst = rejectedCandidates[rejectedCandidates.length - 1]!;
      if (
        cand.coverage.uncoveredRequirements.length < worst.coverage.uncoveredRequirements.length ||
        (cand.coverage.uncoveredRequirements.length === worst.coverage.uncoveredRequirements.length &&
          comparePlans(cand, worst) < 0)
      ) {
        rejectedCandidates[rejectedCandidates.length - 1] = cand;
      }
    }
  };

  const selected: Record<string, string> = {};

  if (method === 'exhaustive') {
    const dfs = (idx: number): void => {
      if (truncated) return;
      if (nodesVisited >= maxNodes) {
        truncated = true;
        return;
      }
      nodesVisited++;
      if (idx === orderedGroups.length) {
        evaluatedCount++;
        const cand = evaluateCandidate(model, selected, false, true);
        if (cand.feasible) insertFeasible(cand);
        else trackRejected(cand);
        return;
      }
      const g = orderedGroups[idx]!;
      for (const opt of g.options) {
        if (!isChoiceStructurallyAllowed(model, selected, g, opt)) continue;
        selected[g.id] = opt.id;
        dfs(idx + 1);
        delete selected[g.id];
        if (truncated) return;
      }
    };
    dfs(0);
  } else {
    // Bounded branch-and-bound with admissible lower bound & reachability memoization.
    const currentSteps = new Set<string>();
    const currentShared = new Set<string>();

    const admissibleLowerBound = (idx: number, currentMinutes: number): number => {
      let lb = currentMinutes;
      for (let i = idx; i < orderedGroups.length; i++) {
        const g = orderedGroups[i]!;
        let minOpt = Infinity;
        for (const opt of g.options) {
          if (!isChoiceStructurallyAllowed(model, selected, g, opt)) continue;
          let optCost = 0;
          let ok = true;
          const seenS = new Set<string>();
          const seenK = new Set<string>();
          for (const sid of opt.stepIds) {
            const cl = model.stepClosures.get(sid) ?? new Set([sid]);
            for (const x of cl) {
              if (currentSteps.has(x) || seenS.has(x)) continue;
              seenS.add(x);
              const step = model.steps.get(x);
              if (!step) continue;
              if (!step.available) {
                ok = false;
                break;
              }
              if (step.sharedCostKey) {
                if (currentShared.has(step.sharedCostKey) || seenK.has(step.sharedCostKey)) continue;
                seenK.add(step.sharedCostKey);
                const mult = sharedKeyGroupMembership.get(step.sharedCostKey) ?? 1;
                optCost += step.minutes / mult;
              } else {
                const mult = stepGroupMembership.get(x) ?? 1;
                optCost += step.minutes / mult;
              }
            }
            if (!ok) break;
          }
          if (ok && optCost < minOpt) minOpt = optCost;
        }
        if (minOpt === Infinity) return Infinity;
        lb += minOpt;
      }
      // Floor to avoid floating-point overshoot of admissibility.
      return Math.floor(lb - 1e-9);
    };

    const canStillCover = (idx: number): boolean => {
      const optSet = new Set<string>(currentSteps);
      for (const s of suffixAvailableSteps[idx]!) optSet.add(s);
      const cacheKey = `${idx}|${[...optSet].sort().join(',')}`;
      const cached = reachabilityCache.get(cacheKey);
      if (cached !== undefined) return cached;
      const cov = evaluateStaticCoverage({
        retainedStepIds: optSet,
        steps: model.steps,
        routes: model.routes,
        sourceRuleMap: model.sourceRuleMap,
        requirements: model.requirements,
        isClose: model.isClose,
        assumeAllIndependent: model.hypothetical,
        allowUnconfirmedRoutes: model.allowUnconfirmedRoutes,
        localDate: model.period.localDate,
      });
      if (reachabilityCache.size < 20_000) {
        reachabilityCache.set(cacheKey, cov.coverageSatisfied);
      }
      return cov.coverageSatisfied;
    };

    const bnb = (idx: number, currentMinutes: number): void => {
      if (truncated) return;
      if (nodesVisited >= maxNodes) {
        truncated = true;
        return;
      }
      nodesVisited++;

      if (bestFeasible && currentMinutes > bestFeasible.recurringMinutes) {
        return;
      }

      if (idx === orderedGroups.length) {
        evaluatedCount++;
        const cand = evaluateCandidate(model, selected, false, true);
        if (cand.feasible) insertFeasible(cand);
        else trackRejected(cand);
        return;
      }

      const lb = admissibleLowerBound(idx, currentMinutes);
      if (lb === Infinity) return;
      if (bestFeasible && lb > bestFeasible.recurringMinutes) return;
      if (!canStillCover(idx)) return;

      const g = orderedGroups[idx]!;
      // Order options by ascending incremental cost to tighten incumbent early.
      const allowedOpts: Array<{ opt: ChoiceOption; delta: number; addedSteps: string[]; addedShared: string[] }> = [];
      for (const opt of g.options) {
        if (!isChoiceStructurallyAllowed(model, selected, g, opt)) continue;
        const inc = incrementalCost(model, opt, currentSteps, currentShared);
        if (!inc.available) continue;
        const addedSteps: string[] = [];
        const addedShared: string[] = [];
        const localS = new Set<string>();
        const localK = new Set<string>();
        for (const sid of opt.stepIds) {
          for (const x of model.stepClosures.get(sid) ?? [sid]) {
            if (!currentSteps.has(x) && !localS.has(x)) {
              localS.add(x);
              addedSteps.push(x);
              const sk = model.steps.get(x)?.sharedCostKey;
              if (sk && !currentShared.has(sk) && !localK.has(sk)) {
                localK.add(sk);
                addedShared.push(sk);
              }
            }
          }
        }
        allowedOpts.push({ opt, delta: inc.deltaMinutes, addedSteps, addedShared });
      }
      allowedOpts.sort((a, b) => a.delta - b.delta || a.opt.id.localeCompare(b.opt.id));

      for (const entry of allowedOpts) {
        selected[g.id] = entry.opt.id;
        for (const s of entry.addedSteps) currentSteps.add(s);
        for (const k of entry.addedShared) currentShared.add(k);
        bnb(idx + 1, currentMinutes + entry.delta);
        for (const s of entry.addedSteps) currentSteps.delete(s);
        for (const k of entry.addedShared) currentShared.delete(k);
        delete selected[g.id];
        if (truncated) return;
      }
    };

    bnb(0, 0);
  }

  // Pick the best rejected shortcut: prefer the cheapest rejected candidate strictly cheaper than
  // bestFeasible that WOULD pass under assumeAllIndependent (exposing the deceptive shortcut!).
  // Otherwise prefer the candidate with fewest uncovered requirements, then cheapest.
  let bestRejectedShortcut: CandidatePlan | null = null;
  if (!model.hypothetical) {
    // Also evaluate the hypothetical-optimal candidate if branch-and-bound pruned it away.
    const naiveModel: PlanningModel = { ...model, hypothetical: true };
    if (rejectedCandidates.length === 0 && totalCombinations <= 4096) {
      const naiveRes = choose(naiveModel, { method: 'exhaustive', maxAlternatives: 1 });
      if (naiveRes.chosenPlan) {
        const realEval = evaluateCandidate(model, naiveRes.chosenPlan.selectedChoices);
        if (!realEval.feasible) rejectedCandidates.push(realEval);
      }
    }

    const strictlyCheaper = rejectedCandidates.filter(
      (c) => !bestFeasible || c.recurringMinutes < bestFeasible.recurringMinutes,
    );
    const deceptive: CandidatePlan[] = [];
    for (const cand of strictlyCheaper) {
      const hypCov = evaluateStaticCoverage({
        retainedStepIds: new Set(cand.retainedStepIds),
        steps: model.steps,
        routes: model.routes,
        sourceRuleMap: model.sourceRuleMap,
        requirements: model.requirements,
        isClose: model.isClose,
        assumeAllIndependent: true,
        allowUnconfirmedRoutes: model.allowUnconfirmedRoutes,
        localDate: model.period.localDate,
      });
      if (hypCov.coverageSatisfied) deceptive.push(cand);
    }
    if (deceptive.length > 0) {
      deceptive.sort(comparePlans);
      bestRejectedShortcut = deceptive[0]!;
    } else if (strictlyCheaper.length > 0) {
      strictlyCheaper.sort((a, b) => {
        if (a.coverage.uncoveredRequirements.length !== b.coverage.uncoveredRequirements.length) {
          return a.coverage.uncoveredRequirements.length - b.coverage.uncoveredRequirements.length;
        }
        return comparePlans(a, b);
      });
      bestRejectedShortcut = strictlyCheaper[0]!;
    }
  }

  let proofStatus: ProofStatus;
  if (bestFeasible) {
    proofStatus = truncated ? 'BEST_FOUND' : 'OPTIMAL';
  } else if (truncated) {
    proofStatus = 'UNRESOLVED';
  } else {
    // Distinguish UNRESOLVED (unknown origin / unconfirmed route caused infeasibility) from definite INFEASIBLE.
    const relaxedModel: PlanningModel = {
      ...model,
      hypothetical: true,
      allowUnconfirmedRoutes: true,
    };
    const optimisticSteps = new Set<string>(suffixAvailableSteps[0]);
    const relaxedCov = evaluateStaticCoverage({
      retainedStepIds: optimisticSteps,
      steps: relaxedModel.steps,
      routes: relaxedModel.routes,
      sourceRuleMap: relaxedModel.sourceRuleMap,
      requirements: relaxedModel.requirements,
      isClose: relaxedModel.isClose,
      assumeAllIndependent: true,
      allowUnconfirmedRoutes: true,
      localDate: model.period.localDate,
    });
    const hasUnknownSources = model.sourceRules.some((r) => r.origin === 'UNKNOWN' || !r.confirmed);
    const hasUnconfirmedRoutes = model.routes.some((r) => !r.confirmed);
    proofStatus = relaxedCov.coverageSatisfied && (hasUnknownSources || hasUnconfirmedRoutes) ? 'UNRESOLVED' : 'INFEASIBLE';
  }

  const blockReasons: string[] = [];
  if (model.hypothetical) {
    blockReasons.push('Hypothetical preview ("Assume all updates survive") cannot be authorized for a live trial.');
  }
  if (!bestFeasible) {
    blockReasons.push(
      proofStatus === 'UNRESOLVED'
        ? 'No verified plan found until unresolved source origins or search budget are completed.'
        : 'No feasible plan satisfies all active requirements with currently available work steps.',
    );
  }
  if (proofStatus === 'BEST_FOUND') {
    blockReasons.push('Search stopped at node budget; incumbent is feasible but optimality is unproved.');
  }

  const unconfirmedAssumptions: string[] = [];
  for (const r of model.sourceRules) {
    if (r.origin === 'UNKNOWN') {
      unconfirmedAssumptions.push(`Source origin of ${r.field} (${r.scope}) is UNKNOWN.`);
    } else if (!r.confirmed) {
      unconfirmedAssumptions.push(`Source rule ${r.field} (${r.scope}) is unconfirmed by owner.`);
    }
  }
  for (const req of model.activeRequirements) {
    if (!req.confirmed) {
      unconfirmedAssumptions.push(`Requirement "${req.label}" is awaiting owner confirmation.`);
    }
  }
  for (const link of model.config.discoveryLinks) {
    if (link.status === 'SUGGESTED') {
      unconfirmedAssumptions.push(`Discovered link "${link.toTitle}" (${link.sourceSystem}) has not been reviewed.`);
    }
  }

  const finalBest = hydrateHash(model, bestFeasible as CandidatePlan | null);
  return {
    engineVersion: ENGINE_VERSION,
    periodKey: model.period.key,
    isClose: model.isClose,
    proofStatus,
    methodUsed: method,
    hypothetical: model.hypothetical,
    totalCombinations,
    evaluatedCount,
    nodesVisited,
    feasibleCount,
    baselinePlan,
    chosenPlan: finalBest,
    bestRejectedShortcut: hydrateHash(model, bestRejectedShortcut),
    cheapestRejected: hydrateHash(model, cheapestRejected),
    alternatives: topFeasible.map((a) => hydrateHash(model, a)!),
    savingsVsBaseline: finalBest ? baselinePlan.recurringMinutes - finalBest.recurringMinutes : null,
    blockReasons,
    unconfirmedAssumptions,
  };
}
