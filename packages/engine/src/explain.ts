import type { DisclosureLevel, PeriodWindow, RoutineConfig } from '@subtract/contracts';
import { buildWeeklyCalendar } from './calendar';
import { choose, compile, evaluateCandidate } from './optimize';
import { applicableRequirementKey } from './scenario';
import type {
  CandidatePlan,
  ComparisonResult,
  CompileOptions,
  ExplanationItem,
  ExplanationResult,
  PeriodPrediction,
  PeriodPriceRow,
  PlanningModel,
  PriceComparison,
  QuestionPriority,
  StrategyCalendarTotal,
} from './types';

const DISCLOSURE_RANK: Record<DisclosureLevel, number> = {
  PRIVATE: 0,
  SCOPE_ONLY: 1,
  SHARED_SUMMARY: 2,
  PUBLIC_PROJECT: 3,
};

export interface VisibilityContext {
  allowedScopes: ReadonlySet<string>; // '*' means all scopes
  canViewPrivateSources: boolean;
  maxDisclosure: DisclosureLevel;
}

function isSourceVisible(scope: string, disclosure: DisclosureLevel, visibility: VisibilityContext): boolean {
  if (disclosure === 'PRIVATE' && !visibility.canViewPrivateSources) return false;
  if (disclosure === 'SCOPE_ONLY' && !visibility.allowedScopes.has('*') && !visibility.allowedScopes.has(scope)) {
    return false;
  }
  return DISCLOSURE_RANK[disclosure] >= DISCLOSURE_RANK[visibility.maxDisclosure] || disclosure === 'SHARED_SUMMARY' || disclosure === 'PUBLIC_PROJECT';
}

/**
 * Produces provenance-backed explanations for predicted follow-ups, missing cases,
 * and coverage gaps, redacting private source records for unauthorized viewers (§6.5).
 */
export function explain(
  plan: CandidatePlan,
  model: PlanningModel,
  prediction: PeriodPrediction,
  comparison: ComparisonResult | null,
  visibility: VisibilityContext,
): ExplanationResult {
  const items: ExplanationItem[] = [];
  const periodComp = comparison?.periods.find((p) => p.periodKey === prediction.periodKey);

  // 1. Covered / predicted items from traces.
  for (const trace of prediction.traces) {
    const subj = model.subjects.get(trace.subjectId);
    const label = subj?.label ?? trace.subjectId;
    const redacted = !isSourceVisible(trace.scope, trace.disclosureLevel, visibility);
    const witnessRoute = trace.witnessRouteId ? model.routeMap.get(trace.witnessRouteId) : undefined;
    items.push({
      subjectId: trace.subjectId,
      subjectLabel: label,
      obligationId: trace.obligationId,
      scope: trace.scope,
      status: 'COVERED',
      summary: redacted
        ? `Covered via an approved scoped confirmation for ${trace.scope}. Details stay private to authorized owners.`
        : trace.summary,
      witnessSteps: witnessRoute ? [...witnessRoute.requiredStepIds] : [],
      removedPrerequisites: [],
      redacted,
      confirmationRequest: redacted
        ? `Request confirmation from the assigned ${trace.scope} owner without disclosing the restricted record.`
        : undefined,
    });
  }

  // 2. Missing & extra items from comparison (when available and authorized).
  if (periodComp) {
    for (const [obId, obComp] of Object.entries(periodComp.byObligation)) {
      for (const sid of obComp.missing) {
        const subj = model.subjects.get(sid);
        const scope = subj?.scope ?? '*';
        const masked = prediction.maskedEvents.filter((m) => m.subjectId === sid);
        const removedSteps = [...new Set(masked.flatMap((m) => m.removedStepIds))].sort();
        const rule = masked[0]?.sourceRuleId ? model.sourceRuleMap.get(masked[0]!.sourceRuleId!) : undefined;
        const isPrivate = rule?.isPrivateSource ?? false;
        const redacted = isPrivate && !visibility.canViewPrivateSources && !visibility.allowedScopes.has(scope);

        items.push({
          subjectId: sid,
          subjectLabel: subj?.label ?? sid,
          obligationId: obId,
          scope,
          status: 'MISSING',
          summary:
            removedSteps.length > 0
              ? `Missed because removing ${removedSteps.join(', ')} also removed the dependent source update for ${scope}.`
              : `Missed in ${plan.planKey}: no surviving evidence route captured this case for ${scope}.`,
          witnessSteps: [],
          removedPrerequisites: removedSteps,
          redacted,
          confirmationRequest:
            redacted && rule
              ? `Ask assigned owner (${rule.owner}) to confirm ${rule.field} changes for ${scope} using permitted references only.`
              : undefined,
        });
      }
      for (const sid of obComp.extra) {
        const subj = model.subjects.get(sid);
        items.push({
          subjectId: sid,
          subjectLabel: subj?.label ?? sid,
          obligationId: obId,
          scope: subj?.scope ?? '*',
          status: 'EXTRA',
          summary: `Predicted by ${plan.planKey} but absent from the sealed reference.`,
          witnessSteps: [],
          removedPrerequisites: [],
          redacted: false,
        });
      }
    }
  }

  // 3. Static coverage gaps.
  const gaps = prediction.coverage.uncoveredRequirements.map((gap) => {
    const scopeDef = model.scopes.find((s) => s.id === gap.scope);
    const owner = gap.ownerActorId ?? scopeDef?.ownerId;
    const redacted = !visibility.allowedScopes.has('*') && !visibility.allowedScopes.has(gap.scope) && !visibility.canViewPrivateSources;
    return {
      gapId: gap.gapId,
      scope: gap.scope,
      requirementLabel: gap.requirementLabel,
      reason: gap.reason,
      ownerActorId: owner,
      redacted,
      clarificationPrompt: `Confirm whether ${gap.scope} has an independent or retained route covering "${gap.requirementLabel}" for ${prediction.localDate}.`,
    };
  });

  return {
    planKey: plan.planKey,
    hypothetical: plan.hypothetical,
    items,
    gaps,
  };
}

/** Readable plan summary from the config's own labels, e.g. "Shared Jira history review + Jade check". */
export function summarizePlan(plan: CandidatePlan, config: RoutineConfig): string {
  const delivery = config.choiceGroups.find((g) => g.kind === 'DELIVERY');
  const del = delivery?.options.find((o) => o.id === plan.selectedChoices[delivery.id]);
  const parts: string[] = [];
  if (del) parts.push(del.label);
  const scopeLabel = (id: string) => config.scopes.find((s) => s.id === id)?.label ?? id;
  const checks = Object.entries(plan.modeByScope).filter(([, m]) => m === 'CHECK').map(([s]) => scopeLabel(s));
  const fulls = Object.entries(plan.modeByScope).filter(([, m]) => m === 'FULL').map(([s]) => scopeLabel(s));
  const total = Object.keys(plan.modeByScope).length;
  if (fulls.length === total && total > 0) parts.push('all full packs');
  else if (fulls.length > 0) parts.push(`${fulls.join(', ')} full`);
  if (checks.length === total && total > 0) parts.push('checks from every group');
  else if (checks.length > 0) parts.push(`${checks.join(', ')} check`);
  return parts.join(' + ');
}

/**
 * Ranks unresolved origins, requirements, and routes by value of information (§6.5):
 * 1. Exposes a change in required actions / chosen plan
 * 2. Largest effort difference across plausible answers (descending)
 * 3. Mandatory / hard-control confirmation
 * 4. Stable ID
 * Never suppresses mandatory confirmations when costs tie.
 */
export function prioritizeQuestions(config: RoutineConfig, period: PeriodWindow): QuestionPriority[] {
  const questions: QuestionPriority[] = [];

  // 1. Source rules that are UNKNOWN or unconfirmed.
  for (const rule of config.sourceRules) {
    if (rule.origin !== 'UNKNOWN' && rule.confirmed) continue;
    const answers: Array<{ label: string; value: 'INDEPENDENT' | 'REQUIRES_STEP' }> = [
      { label: 'Independent (updated outside prep)', value: 'INDEPENDENT' },
      { label: 'Only during prep', value: 'REQUIRES_STEP' },
    ];
    const branches = answers.map((ans) => {
      const compiled = compile(config, period, {
        sourceOriginOverrides: { [rule.id]: ans.value },
      });
      if (!compiled.ok) {
        return {
          answerLabel: ans.label,
          answerValue: ans.value,
          minutes: null,
          proofStatus: 'INFEASIBLE' as const,
          planKey: null,
        };
      }
      const res = choose(compiled.model, { maxAlternatives: 1 });
      return {
        answerLabel: ans.label,
        answerValue: ans.value,
        minutes: res.chosenPlan?.recurringMinutes ?? null,
        proofStatus: res.proofStatus,
        planKey: res.chosenPlan?.planKey ?? null,
        planSummary: res.chosenPlan ? summarizePlan(res.chosenPlan, config) : undefined,
      };
    });

    const planKeys = new Set(branches.map((b) => b.planKey ?? 'NONE'));
    const validMins = branches.map((b) => b.minutes).filter((m): m is number => m !== null);
    const delta = validMins.length >= 2 ? Math.max(...validMins) - Math.min(...validMins) : validMins.length === 1 ? validMins[0]! : 0;
    const owner = config.participants.find((p) => p.actorId === rule.owner);

    questions.push({
      questionId: `q:source:${rule.id}`,
      kind: 'SOURCE_ORIGIN',
      targetId: rule.id,
      scope: rule.scope,
      ownerActorId: rule.owner,
      prompt: `${owner?.displayName ?? rule.owner}, is "${rule.field}" for ${rule.scope} updated independently of the recurring prep, or only while preparing it?`,
      mandatory: rule.origin === 'UNKNOWN' || !rule.confirmed,
      changesRequiredAction: planKeys.size > 1,
      effortDeltaMinutes: delta,
      explanation: '',
      affectedRole: 'PRODUCER',
      branches,
    });
  }

  // 2. Unconfirmed requirements.
  for (const req of config.requirements) {
    if (req.confirmed) continue;
    const branches = [true, false].map((active) => {
      const compiled = compile(config, period, { requirementActiveOverrides: { [req.id]: active } });
      if (!compiled.ok) {
        return { answerLabel: active ? 'Required' : 'Not required', answerValue: String(active), minutes: null, proofStatus: 'INFEASIBLE' as const, planKey: null };
      }
      const res = choose(compiled.model, { maxAlternatives: 1 });
      return {
        answerLabel: active ? 'Required' : 'Not required',
        answerValue: String(active),
        minutes: res.chosenPlan?.recurringMinutes ?? null,
        proofStatus: res.proofStatus,
        planKey: res.chosenPlan?.planKey ?? null,
      };
    });
    const planKeys = new Set(branches.map((b) => b.planKey ?? 'NONE'));
    const validMins = branches.map((b) => b.minutes).filter((m): m is number => m !== null);
    const delta = validMins.length >= 2 ? Math.max(...validMins) - Math.min(...validMins) : 0;
    questions.push({
      questionId: `q:req:${req.id}`,
      kind: 'REQUIREMENT_CONFIRMATION',
      targetId: req.id,
      scope: req.scope,
      ownerActorId: req.recipientActorId ?? config.coordinatorId,
      prompt: `Confirm whether "${req.label}" is required at ${req.cadence} cadence.`,
      mandatory: req.hardControl || !req.confirmed,
      changesRequiredAction: planKeys.size > 1,
      effortDeltaMinutes: delta,
      explanation: '',
      affectedRole: req.recipientRole,
      branches,
    });
  }

  // 3. Unconfirmed alternative routes.
  for (const route of config.routes) {
    if (route.confirmed) continue;
    const branches = [true, false].map((conf) => {
      const compiled = compile(config, period, { routeConfirmedOverrides: { [route.id]: conf } });
      if (!compiled.ok) {
        return { answerLabel: conf ? 'Approve alternative' : 'Keep unapproved', answerValue: String(conf), minutes: null, proofStatus: 'INFEASIBLE' as const, planKey: null };
      }
      const res = choose(compiled.model, { maxAlternatives: 1 });
      return {
        answerLabel: conf ? 'Approve alternative' : 'Keep unapproved',
        answerValue: String(conf),
        minutes: res.chosenPlan?.recurringMinutes ?? null,
        proofStatus: res.proofStatus,
        planKey: res.chosenPlan?.planKey ?? null,
      };
    });
    const planKeys = new Set(branches.map((b) => b.planKey ?? 'NONE'));
    const validMins = branches.map((b) => b.minutes).filter((m): m is number => m !== null);
    const delta = validMins.length >= 2 ? Math.max(...validMins) - Math.min(...validMins) : 0;
    questions.push({
      questionId: `q:route:${route.id}`,
      kind: 'ROUTE_CONFIRMATION',
      targetId: route.id,
      scope: route.scope,
      ownerActorId: route.owner ?? config.coordinatorId,
      prompt: `Owner confirmation: can "${route.label}" serve as an approved evidence route for ${route.scope}?`,
      mandatory: route.requiresOwnerConfirmation,
      changesRequiredAction: planKeys.size > 1,
      effortDeltaMinutes: delta,
      explanation: '',
      affectedRole: 'COORDINATOR',
      branches,
    });
  }

  for (const q of questions) {
    const [a, b] = q.branches;
    const fmt = (x?: QuestionPriority['branches'][number]) =>
      !x ? 'unknown' : x.minutes === null ? `“${x.answerLabel}”: no supported plan` : `“${x.answerLabel}”: ${x.minutes} min${x.planSummary ? ` (${x.planSummary})` : ''}`;
    if (!a || !b) {
      q.explanation = 'Only one answer is possible.';
    } else if (!q.changesRequiredAction) {
      q.explanation = `Both answers lead to the same plan and the same effort (${a.minutes ?? '—'} min), so this answer does not change anyone's work today.${q.mandatory ? ' It is still required before approval.' : ''}`;
    } else if (q.effortDeltaMinutes === 0) {
      q.explanation = `Both answers cost the same (${a.minutes ?? '—'} min) but change who does the work: ${fmt(a)}; ${fmt(b)}.`;
    } else {
      q.explanation = `${fmt(a)}; ${fmt(b)}. The answer changes the required work by ${q.effortDeltaMinutes} min.`;
    }
  }

  questions.sort((a, b) => {
    if (a.changesRequiredAction !== b.changesRequiredAction) return a.changesRequiredAction ? -1 : 1;
    if (a.effortDeltaMinutes !== b.effortDeltaMinutes) return b.effortDeltaMinutes - a.effortDeltaMinutes;
    if (a.mandatory !== b.mandatory) return a.mandatory ? -1 : 1;
    return a.questionId.localeCompare(b.questionId);
  });

  return questions;
}

/**
 * Prices a base vs proposed routine configuration over the same calendar of periods,
 * plus the standard four-strategy breakdown when the routine has delivery/scope choices (G14).
 */
export function price(params: {
  config: RoutineConfig;
  baseOptions?: CompileOptions;
  proposedOptions?: CompileOptions;
  startDate: string;
  count: number;
  proposedConfig?: RoutineConfig;
}): PriceComparison {
  const { config, baseOptions = {}, proposedOptions = {}, startDate, count, proposedConfig = config } = params;
  const calendar = buildWeeklyCalendar(startDate, count, {
    zone: config.zone,
    cutoff: config.cutoff,
    delivery: config.delivery,
    dayOfWeek: config.dayOfWeek,
    closeRule: config.closeRule,
    explicitCloseDates: config.explicitCloseDates,
  });

  const rows: PeriodPriceRow[] = [];
  let baseTotal = 0;
  let propTotal = 0;
  let baseAll = true;
  let propAll = true;
  const affectedRoleSet = new Set<string>();
  const sharedStepSet = new Set<string>();

  const originalPerPeriod: number[] = [];
  const allFullSnapshotPerPeriod: number[] = [];
  const checksEverywherePerPeriod: number[] = [];

  const sameInputs =
    proposedConfig === config &&
    Object.keys(baseOptions).length === 0 &&
    Object.keys(proposedOptions).length === 0;
  // Cache solved models by effective inputs: close flag AND the exact requirements that apply on the date.
  const baseCacheByKey = new Map<string, ReturnType<typeof choose>>();
  const propCacheByKey = new Map<string, ReturnType<typeof choose>>();
  const compiledCacheByKey = new Map<string, ReturnType<typeof compile>>();

  for (const period of calendar) {
    const isCloseEff = typeof baseOptions.isClose === 'boolean' ? baseOptions.isClose : period.isClose;
    const baseKey = `${isCloseEff}|${applicableRequirementKey(config, period, baseOptions.isClose)}`;
    const propKey = `${typeof proposedOptions.isClose === 'boolean' ? proposedOptions.isClose : period.isClose}|${applicableRequirementKey(proposedConfig, period, proposedOptions.isClose)}`;
    const baseCompiled = compiledCacheByKey.get(`b:${baseKey}`) ?? compile(config, period, baseOptions);
    compiledCacheByKey.set(`b:${baseKey}`, baseCompiled);
    const propCompiled = sameInputs
      ? baseCompiled
      : (compiledCacheByKey.get(`p:${propKey}`) ?? compile(proposedConfig, period, proposedOptions));
    if (!sameInputs) compiledCacheByKey.set(`p:${propKey}`, propCompiled);

    if (!baseCompiled.ok || !propCompiled.ok) {
      baseAll = false;
      propAll = false;
      rows.push({
        periodKey: period.key,
        localDate: period.localDate,
        isClose: period.isClose,
        baseMinutes: null,
        proposedMinutes: null,
        deltaMinutes: null,
        basePlanKey: null,
        proposedPlanKey: null,
        baseProofStatus: 'INFEASIBLE',
        proposedProofStatus: 'INFEASIBLE',
        baseSharedSteps: [],
        proposedSharedSteps: [],
      });
      continue;
    }

    let baseRes = baseCacheByKey.get(baseKey);
    if (!baseRes) {
      baseRes = choose(baseCompiled.model, { maxAlternatives: 1 });
      baseCacheByKey.set(baseKey, baseRes);
    }
    let propRes = sameInputs ? baseRes : propCacheByKey.get(propKey);
    if (!propRes) {
      propRes = choose(propCompiled.model, { maxAlternatives: 1 });
      propCacheByKey.set(propKey, propRes);
    }

    const bMin = baseRes.chosenPlan?.recurringMinutes ?? null;
    const pMin = propRes.chosenPlan?.recurringMinutes ?? null;
    if (bMin === null) baseAll = false;
    else baseTotal += bMin;
    if (pMin === null) propAll = false;
    else propTotal += pMin;

    if (baseRes.chosenPlan && propRes.chosenPlan) {
      const bSet = new Set(baseRes.chosenPlan.retainedStepIds);
      const pSet = new Set(propRes.chosenPlan.retainedStepIds);
      for (const sid of new Set([...bSet, ...pSet])) {
        if (bSet.has(sid) !== pSet.has(sid)) {
          const step = propCompiled.model.steps.get(sid) ?? baseCompiled.model.steps.get(sid);
          if (step) affectedRoleSet.add(step.role);
        }
      }
      for (const s of propRes.chosenPlan.sharedSteps) sharedStepSet.add(s);
    }

    rows.push({
      periodKey: period.key,
      localDate: period.localDate,
      isClose: period.isClose,
      baseMinutes: bMin,
      proposedMinutes: pMin,
      deltaMinutes: bMin !== null && pMin !== null ? pMin - bMin : null,
      basePlanKey: baseRes.chosenPlan?.planKey ?? null,
      proposedPlanKey: propRes.chosenPlan?.planKey ?? null,
      baseProofStatus: baseRes.proofStatus,
      proposedProofStatus: propRes.proofStatus,
      baseSharedSteps: baseRes.chosenPlan?.sharedSteps ?? [],
      proposedSharedSteps: propRes.chosenPlan?.sharedSteps ?? [],
    });

    // Compute generic strategy reference totals on the base model (if choices exist).
    const bm = propCompiled.model;
    originalPerPeriod.push(evaluateCandidate(bm, bm.baselineChoices, true).recurringMinutes);

    const deliveryGroup = bm.choiceGroups.find((g) => g.kind === 'DELIVERY');
    const snapshotOpt = deliveryGroup?.options.find((o) => o.deliveryMethod === 'snapshot');
    if (deliveryGroup && snapshotOpt) {
      const allFullChoices: Record<string, string> = { [deliveryGroup.id]: snapshotOpt.id };
      const allCheckChoices: Record<string, string> = { [deliveryGroup.id]: snapshotOpt.id };
      for (const g of bm.choiceGroups) {
        if (g.id === deliveryGroup.id) continue;
        const fullOpt = g.options.find((o) => o.mode === 'full') ?? g.options[0]!;
        const checkOpt = g.options.find((o) => o.mode === 'check') ?? fullOpt;
        allFullChoices[g.id] = fullOpt.id;
        allCheckChoices[g.id] = period.isClose || bm.forcedScopeModes.get(g.id) === 'full' ? fullOpt.id : checkOpt.id;
      }
      allFullSnapshotPerPeriod.push(evaluateCandidate(bm, allFullChoices, true).recurringMinutes);
      checksEverywherePerPeriod.push(evaluateCandidate(bm, allCheckChoices, true).recurringMinutes);
    }
  }

  const baseTotalMinutes = baseAll ? baseTotal : null;
  const proposedTotalMinutes = propAll ? propTotal : null;
  const deltaTotalMinutes =
    baseTotalMinutes !== null && proposedTotalMinutes !== null ? proposedTotalMinutes - baseTotalMinutes : null;

  const sum = (arr: number[]) => arr.reduce((acc, n) => acc + n, 0);
  const strategies: StrategyCalendarTotal[] = [];
  if (originalPerPeriod.length === calendar.length) {
    const t = sum(originalPerPeriod);
    strategies.push({
      strategyId: 'original',
      label: 'Original routine (unchanged)',
      totalMinutes: t,
      deltaVsProposed: proposedTotalMinutes !== null ? t - proposedTotalMinutes : null,
      deltaVsBase: baseTotalMinutes !== null ? t - baseTotalMinutes : null,
      perPeriodMinutes: originalPerPeriod,
    });
  }
  if (allFullSnapshotPerPeriod.length === calendar.length) {
    const t = sum(allFullSnapshotPerPeriod);
    strategies.push({
      strategyId: 'all-full-snapshot',
      label: 'All full inputs + snapshot every period',
      totalMinutes: t,
      deltaVsProposed: proposedTotalMinutes !== null ? t - proposedTotalMinutes : null,
      deltaVsBase: baseTotalMinutes !== null ? t - baseTotalMinutes : null,
      perPeriodMinutes: allFullSnapshotPerPeriod,
    });
  }
  if (checksEverywherePerPeriod.length === calendar.length) {
    const t = sum(checksEverywherePerPeriod);
    strategies.push({
      strategyId: 'checks-everywhere',
      label: 'Short checks everywhere + full at close',
      totalMinutes: t,
      deltaVsProposed: proposedTotalMinutes !== null ? t - proposedTotalMinutes : null,
      deltaVsBase: baseTotalMinutes !== null ? t - baseTotalMinutes : null,
      perPeriodMinutes: checksEverywherePerPeriod,
    });
  }
  if (proposedTotalMinutes !== null) {
    strategies.push({
      strategyId: 'targeted',
      label: 'Targeted optimal (close-aware)',
      totalMinutes: proposedTotalMinutes,
      deltaVsProposed: 0,
      deltaVsBase: baseTotalMinutes !== null ? proposedTotalMinutes - baseTotalMinutes : null,
      perPeriodMinutes: rows.map((r) => r.proposedMinutes ?? 0),
    });
  }

  return {
    startDate,
    count,
    periods: rows,
    baseTotalMinutes,
    proposedTotalMinutes,
    deltaTotalMinutes,
    affectedRoles: [...affectedRoleSet].sort(),
    survivingSharedSteps: [...sharedStepSet].sort(),
    strategies,
    baseFeasibleAll: baseAll,
    proposedFeasibleAll: propAll,
  };
}
