import type {
  BaselineState,
  EventRecord,
  PeriodSpec,
  PeriodWindow,
  Requirement,
  RequirementSchedule,
  RoutineConfig,
  TargetedResponse,
} from '@subtract/contracts';
import { requirementAppliesOn, scheduleClarification } from './calendar';
import { digestCanonical } from './hash';
import { choose, compile } from './optimize';
import { replay } from './replay';
import type { CandidatePlan, CompileOptions, PlanningModel, ReplayResult } from './types';

/**
 * A change to *when* specific requirements apply. ADD keeps every existing obligation in force
 * (the change only adds occurrences); REPLACE swaps the targeted requirements' schedule and must
 * only be used when the authorized change explicitly replaces them.
 */
export interface RequestChange {
  requirementIds: string[];
  schedule: RequirementSchedule;
  mode: 'ADD' | 'REPLACE';
}

export interface AppliedRequestChange {
  config: RoutineConfig;
  clarification: string | null;
  unknownRequirementIds: string[];
  affectedRequirementIds: string[];
}

export const ADDED_REQUIREMENT_SUFFIX = '~requested';

export function applyRequestChange(config: RoutineConfig, change: RequestChange): AppliedRequestChange {
  const clarification = scheduleClarification(change.schedule);
  const known = new Set(config.requirements.map((r) => r.id));
  const unknownRequirementIds = change.requirementIds.filter((id) => !known.has(id));
  if (clarification || unknownRequirementIds.length > 0 || change.requirementIds.length === 0) {
    return {
      config,
      clarification:
        clarification ??
        (change.requirementIds.length === 0
          ? 'Which request should change? Select the specific requirement or passage.'
          : `Unknown requirement(s): ${unknownRequirementIds.join(', ')}.`),
      unknownRequirementIds,
      affectedRequirementIds: [],
    };
  }
  const targets = new Set(change.requirementIds);
  let requirements: Requirement[];
  if (change.mode === 'REPLACE') {
    requirements = config.requirements.map((r) =>
      targets.has(r.id) ? { ...r, schedule: change.schedule, closeOnly: false, ordinaryOnly: false } : r,
    );
  } else {
    const added: Requirement[] = config.requirements
      .filter((r) => targets.has(r.id))
      .map((r) => ({
        ...r,
        id: `${r.id}${ADDED_REQUIREMENT_SUFFIX}`,
        label: `${r.label} (requested schedule)`,
        schedule: change.schedule,
        closeOnly: false,
        ordinaryOnly: false,
        active: true,
      }));
    requirements = [...config.requirements, ...added];
  }
  return {
    config: { ...config, requirements },
    clarification: null,
    unknownRequirementIds: [],
    affectedRequirementIds: [...targets].sort(),
  };
}

/** Requirement IDs applying on an occurrence; used to key caches by effective inputs. */
export function applicableRequirementKey(config: RoutineConfig, period: Pick<PeriodWindow, 'localDate' | 'isClose'>, isCloseOverride?: boolean): string {
  const isClose = typeof isCloseOverride === 'boolean' ? isCloseOverride : period.isClose;
  return config.requirements
    .filter((r) => r.active && requirementAppliesOn(r, period.localDate, isClose))
    .map((r) => r.id)
    .sort()
    .join(',');
}

export interface PolicyReplayResult {
  replay: ReplayResult;
  planByPeriod: Record<string, CandidatePlan>;
  modelByPeriod: Record<string, PlanningModel>;
  unresolvedPeriods: string[];
  policyDigest: string;
}

/**
 * Calendar-aware validation of the actual per-date policy: every occurrence is compiled with its
 * own close flag and applicable requirements, solved independently, and replayed with close
 * obligations enforced. Never reuse an ordinary-rules score for this policy.
 */
export function replayPolicy(params: {
  config: RoutineConfig;
  periods: ReadonlyArray<PeriodWindow>;
  baseline: BaselineState;
  events: ReadonlyArray<EventRecord>;
  responses: ReadonlyArray<TargetedResponse>;
  periodSpecs?: PeriodSpec[];
  compileOptions?: CompileOptions;
}): PolicyReplayResult | null {
  const planByPeriod: Record<string, CandidatePlan> = {};
  const modelByPeriod: Record<string, PlanningModel> = {};
  const unresolvedPeriods: string[] = [];
  let firstPlan: CandidatePlan | null = null;
  let firstModel: PlanningModel | null = null;
  const cache = new Map<string, { plan: CandidatePlan | null; model: PlanningModel }>();
  for (const period of params.periods) {
    const key = `${period.isClose}|${applicableRequirementKey(params.config, period)}`;
    let entry = cache.get(key);
    if (!entry) {
      const compiled = compile(params.config, period, { ...params.compileOptions, isClose: period.isClose });
      if (!compiled.ok) return null;
      const res = choose(compiled.model, { maxAlternatives: 1 });
      entry = { plan: res.chosenPlan, model: compiled.model };
      cache.set(key, entry);
    }
    if (!entry.plan) {
      unresolvedPeriods.push(period.key);
      // Fall back to the original routine for this period (no reduction is authorized).
      const compiled = compile(params.config, period, { ...params.compileOptions, isClose: period.isClose });
      if (!compiled.ok) return null;
      const base = choose(compiled.model, { maxAlternatives: 1 }).baselinePlan;
      planByPeriod[period.key] = base;
    } else {
      planByPeriod[period.key] = entry.plan;
    }
    // The model must carry this period's own window (dates matter for schedules).
    modelByPeriod[period.key] = { ...entry.model, period: { ...period } };
    firstPlan ??= planByPeriod[period.key]!;
    firstModel ??= modelByPeriod[period.key]!;
  }
  if (!firstPlan || !firstModel) return null;
  const rep = replay(firstPlan, firstModel, params.baseline, params.events, params.responses, params.periods, {
    enforceCloseRequirements: true,
    planByPeriod,
    modelByPeriod,
    periodSpecs: params.periodSpecs,
  });
  return {
    replay: rep,
    planByPeriod,
    modelByPeriod,
    unresolvedPeriods,
    policyDigest: digestCanonical(
      Object.keys(planByPeriod)
        .sort()
        .map((k) => [k, planByPeriod[k]!.planHash]),
    ),
  };
}
