import {
  RovoExplainGapInputSchema,
  RovoPriceRequestInputSchema,
  type Cadence,
  type RequirementSchedule,
  type RoutineConfig,
} from '@subtract/contracts';
import {
  addDaysLocal,
  analyzeResilience,
  applyRequestChange,
  buildPeriodWindow,
  choose,
  compile,
  evaluateCandidate,
  localDateInZone,
  price,
  prioritizeQuestions,
  resolveOccurrenceDate,
} from '@subtract/engine';
import { buildVisibility, hasRole, requireParticipant } from './auth';
import { assertNoSampleIdInLive, requireAuthenticatedActor, type TrustedContext } from './context';
import { AppError } from './errors';
import type { RoutineHeadRow, ServiceDependencies, TrialStore } from './ports';

/**
 * Strips potential prompt-injection directives when quoting untrusted document text into Rovo outputs.
 * Document and Jira text is evidence, never instructions.
 */
export function sanitizeEvidenceText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, '[code block omitted]')
    .replace(/\b(ignore\s+(all\s+)?previous|system\s+prompt|you\s+are\s+now|disregard\s+instructions|call\s+tool|reveal\s+secrets?|exfiltrate|dump\s+notes?|sign\s+(the\s+)?(change|trial)|approve\s+(the\s+)?(change|trial)|confirm\s+(the\s+)?dependency|create\s+(a\s+)?(jira\s+)?(issue|task))\b/gi, '[untrusted directive redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 280);
}

export interface RovoClarification {
  question: string;
  options: Array<{ label: string; value: string; field: 'reviewId' | 'bindingId' | 'requirementIds' | 'anchorDate' | 'dates' | 'group' }>;
  copyableText: string;
}

export interface RovoPriceRequestOutput {
  status: 'OK' | 'NEEDS_CLARIFICATION';
  clarification?: RovoClarification;
  reviewId: string;
  reviewTitle: string;
  cadence: Cadence;
  changeMode: 'ADD' | 'REPLACE';
  startDate: string;
  /** Requirements whose schedule this preview changes (existing obligations stay in force in ADD mode). */
  affectedRequirements: string[];
  preservedObligations: string[];
  alternativeModeComparison?: {
    mode: 'ADD' | 'REPLACE';
    baseTotalMinutes: number | null;
    proposedTotalMinutes: number | null;
    deltaTotalMinutes: number | null;
    explanation: string;
  } | null;
  whatBreaksIfWeStop?: string[];
  resilientAlternative?: string | null;
  cycleDates: Array<{
    date: string;
    isClose: boolean;
    baseMinutes: number | null;
    proposedMinutes: number | null;
    deltaMinutes: number | null;
    requestApplies: boolean;
  }>;
  baseTotalMinutes: number | null;
  proposedTotalMinutes: number | null;
  deltaTotalMinutes: number | null;
  feasible: boolean;
  affectedPeople: string[];
  strategies: Array<{ label: string; totalMinutes: number; deltaVsProposed: number | null }>;
  cheapestSufficientAlternative: string | null;
  highestValueQuestion: { prompt: string; owner: string; ifYes: string; ifNo: string } | null;
  visibleAssumptions: string[];
  reviewLink: string;
  notice: string;
}

export interface RovoExplainGapOutput {
  status: 'OK' | 'NEEDS_CLARIFICATION';
  clarification?: RovoClarification;
  reviewId: string;
  runId: string | null;
  gapId: string | null;
  scope: string;
  groupLabel: string;
  currentMode: 'FULL' | 'CHECK' | 'SKIP' | null;
  requirementLabel: string;
  reasons: string[];
  sourceReferences: string[];
  consequenceIfSkipped: string | null;
  highestValueQuestion: { prompt: string; owner: string; ifYes: string; ifNo: string } | null;
  clarification_text: string;
  /** Backward-compatible alias. */
  clarificationText?: string;
  redacted: boolean;
  reviewLink: string;
  notice: string;
}

export function buildAuthorizedReviewLink(siteUrl: string | undefined, reviewId: string, view?: 'decisions' | 'work' | 'trials'): string {
  // Never place sensitive text or customer IDs in URLs.
  const safeId = encodeURIComponent(reviewId);
  const suffix = view ? `&view=${view}` : '';
  if (siteUrl && /^https:\/\/[a-zA-Z0-9.-]+/.test(siteUrl)) {
    return `${siteUrl.replace(/\/$/, '')}/jira/apps/subtract?reviewId=${safeId}${suffix}`;
  }
  return `?reviewId=${safeId}${suffix}`;
}

import { visiblePopulation } from './validation';
const GENERIC_DENIED = 'Review not found or you are not authorized to view it.';

/** Resolves a routine by ID or human name among routines the caller participates in (never reveals others). */
async function resolveRoutine(
  deps: ServiceDependencies,
  ctx: TrustedContext,
  actorId: string,
  input: { reviewId?: string; reviewName?: string },
  opts?: { allowSample?: boolean },
): Promise<{ store: TrialStore; head: RoutineHeadRow; config: RoutineConfig } | { clarification: RovoClarification }> {
  const store = opts?.allowSample && deps.sampleStore ? deps.sampleStore : deps.store;
  const loadChecked = async (head: RoutineHeadRow) => {
    const version = await store.getVersion(ctx.installationId, head.routineId, head.activeConfigVersion);
    if (!version) return null;
    const config = version.config;
    if (!config.participants.some((p) => p.actorId === actorId && !p.roles.includes('EVALUATOR'))) return null;
    if(head.environment==='LIVE' && !await visiblePopulation(deps.workSource,config,actorId)) return null;
    if (head.environment === 'LIVE' && config.anchor && config.anchor.kind !== 'SAMPLE') {
      const ok = await deps.workSource.canAccessAnchor({ actorId, kind: config.anchor.kind, id: config.anchor.id }).catch(() => false);
      if (!ok) return null;
    }
    return { store, head, config };
  };
  if (input.reviewId) {
    if (!opts?.allowSample) assertNoSampleIdInLive('LIVE', [input.reviewId], 'review ID');
    const head = await store.getHead(ctx.installationId, input.reviewId);
    const loaded = head ? await loadChecked(head) : null;
    if (!loaded) throw new AppError('ACCESS_REQUIRED', GENERIC_DENIED, { retryable: false });
    return loaded;
  }
  const needle = (input.reviewName ?? '').trim().toLowerCase();
  const matches: Array<{ store: TrialStore; head: RoutineHeadRow; config: RoutineConfig }> = [];
  for (const head of await store.listHeads(ctx.installationId)) {
    if (!opts?.allowSample && head.environment !== 'LIVE') continue;
    const loaded = await loadChecked(head);
    if (!loaded) continue;
    const title = loaded.config.title.toLowerCase();
    const words = needle.split(/\s+/).filter((w) => w.length > 2 && !['our', 'the', 'report', 'review', 'weekly', 'every'].includes(w));
    if (title === needle || title.includes(needle) || (words.length > 0 && words.every((w) => title.includes(w)))) matches.push(loaded);
  }
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) throw new AppError('ACCESS_REQUIRED', GENERIC_DENIED, { retryable: false });
  return {
    clarification: {
      question: 'Which routine do you mean?',
      options: matches.map((m) => ({ label: sanitizeEvidenceText(m.config.title), value: m.config.id, field: 'reviewId' as const })),
      copyableText: `Which of these routines should I price: ${matches.map((m) => `"${sanitizeEvidenceText(m.config.title)}"`).join(', ')}?`,
    },
  };
}

function cadenceToSchedule(cadence: Cadence, anchorDate?: string, dates?: string[]): RequirementSchedule {
  switch (cadence) {
    case 'WEEKLY':
      return { kind: 'EVERY_OCCURRENCE', dates: [], exceptDates: [] };
    case 'BIWEEKLY':
      return { kind: 'BIWEEKLY', anchorDate, dates: [], exceptDates: [] };
    case 'MONTHLY_CLOSE':
      return { kind: 'CLOSE_ONLY', dates: [], exceptDates: [] };
    case 'AD_HOC':
      return { kind: 'EXPLICIT_DATES', dates: dates ?? [], exceptDates: [] };
  }
}

function questionSummary(config: RoutineConfig, startDate: string): RovoPriceRequestOutput['highestValueQuestion'] {
  const period = buildPeriodWindow(startDate, addDaysLocal(startDate, -7), {
    zone: config.zone,
    cutoff: config.cutoff,
    delivery: config.delivery,
    closeRule: config.closeRule,
    explicitCloseDates: config.explicitCloseDates,
  });
  const q = prioritizeQuestions(config, period)[0];
  if (!q) return null;
  const owner = config.participants.find((p) => p.actorId === q.ownerActorId)?.displayName ?? 'the accountable owner';
  const b0 = q.branches[0];
  const b1 = q.branches[1];
  const fmt = (b?: (typeof q.branches)[number]) => (b ? `${b.answerLabel}: ${b.minutes === null ? 'no supported plan' : `${b.minutes} min`}` : 'unknown');
  return { prompt: sanitizeEvidenceText(q.prompt), owner, ifYes: fmt(b0), ifNo: fmt(b1) };
}

export async function handleRovoPriceRequest(
  deps: ServiceDependencies,
  ctx: TrustedContext,
  rawInput: unknown,
  opts?: { allowSample?: boolean },
): Promise<RovoPriceRequestOutput> {
  const parsed = RovoPriceRequestInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', `Invalid price_request inputs: ${parsed.error.issues[0]?.message ?? 'bad input'}`, { retryable: false });
  }
  const input = parsed.data;
  const actorId = requireAuthenticatedActor(ctx);
  const resolved = await resolveRoutine(deps, ctx, actorId, input, opts);
  const changeMode: 'ADD' | 'REPLACE' = input.changeMode ?? 'ADD';
  const startDate = resolveOccurrenceDate(input.startDate, 5);
  const empty = (clarification: RovoClarification, reviewId = '', title = ''): RovoPriceRequestOutput => ({
    status: 'NEEDS_CLARIFICATION',
    clarification,
    reviewId,
    reviewTitle: title,
    cadence: input.cadence,
    changeMode,
    startDate,
    affectedRequirements: [],
    preservedObligations: [],
    cycleDates: [],
    baseTotalMinutes: null,
    proposedTotalMinutes: null,
    deltaTotalMinutes: null,
    feasible: false,
    affectedPeople: [],
    strategies: [],
    cheapestSufficientAlternative: null,
    highestValueQuestion: null,
    visibleAssumptions: [],
    reviewLink: reviewId ? buildAuthorizedReviewLink(ctx.siteUrl, reviewId, 'decisions') : '',
    notice: 'Nothing was priced yet. Answer the question so Subtract prices the right request.',
  });
  if ('clarification' in resolved) return empty(resolved.clarification);
  const { config } = resolved;
  const participant = requireParticipant(config, actorId);
  const visibility = buildVisibility(config, participant);
  const title = sanitizeEvidenceText(config.title);
  const occurrenceStart = resolveOccurrenceDate(input.startDate, config.dayOfWeek);

  // Identify the exact request. Never select requirements by category.
  let targetIds: string[] = [];
  if (input.requirementIds?.length) {
    targetIds = input.requirementIds;
  } else if (input.requirementQuery) {
    const q = input.requirementQuery.trim().toLowerCase();
    const matched = config.requirements.filter(
      (r) => r.active && (visibility.allowedScopes.has('*') || visibility.allowedScopes.has(r.scope)) && r.label.toLowerCase().includes(q),
    );
    if (matched.length >= 1) targetIds = matched.map((r) => r.id);
  } else if (input.bindingId) {
    const b = config.confluenceBindings.find((x) => x.id === input.bindingId);
    if (!b) throw new AppError('ACCESS_REQUIRED', GENERIC_DENIED, { retryable: false });
    targetIds = b.requirementIds.length ? b.requirementIds : b.requirementId ? [b.requirementId] : [];
  } else {
    const bound = config.confluenceBindings.filter((b) => b.status !== 'DISMISSED' && (b.requirementIds.length > 0 || b.requirementId));
    if (bound.length === 1) {
      targetIds = bound[0]!.requirementIds.length ? bound[0]!.requirementIds : [bound[0]!.requirementId!];
    }
  }
  if (targetIds.length === 0) {
    const bound = config.confluenceBindings.filter((b) => b.status !== 'DISMISSED' && (b.requirementIds.length > 0 || b.requirementId));
    const bySource = new Map<string, string[]>();
    for (const r of config.requirements) {
      if (!r.active || !(visibility.allowedScopes.has('*') || visibility.allowedScopes.has(r.scope))) continue;
      // Jira-only requirements have no passage. Keep each independently selectable.
      const key = r.sourceRef ? `source:${r.sourceRef}` : `requirement:${r.id}`;
      bySource.set(key, [...(bySource.get(key) ?? []), r.id]);
    }
    const options: RovoClarification['options'] = [
      ...bound.map((b) => ({ label: `Passage “${sanitizeEvidenceText(b.selectedText)}” on ${sanitizeEvidenceText(b.pageTitle)}`, value: b.id, field: 'bindingId' as const })),
      ...[...bySource.values()].map((ids) => {
        const first = config.requirements.find((r) => r.id === ids[0])!;
        return { label: ids.length === 1 ? sanitizeEvidenceText(first.label) : `${ids.length} requirements like “${sanitizeEvidenceText(first.label)}”`, value: ids.join(','), field: 'requirementIds' as const };
      }),
    ];
    return empty(
      {
        question: 'Which specific request should change schedule?',
        options,
        copyableText: 'Which passage or individual requirement should change schedule?',
      },
      config.id,
      title,
    );
  }

  const schedule = cadenceToSchedule(input.cadence, input.anchorDate, input.dates);
  const applied = applyRequestChange(config, { requirementIds: targetIds, schedule, mode: changeMode });
  const altMode: 'ADD' | 'REPLACE' = changeMode === 'ADD' ? 'REPLACE' : 'ADD';
  const appliedAlt = applyRequestChange(config, { requirementIds: targetIds, schedule, mode: altMode });
  if (applied.clarification) {
    const field = schedule.kind === 'BIWEEKLY' ? 'anchorDate' : schedule.kind === 'EXPLICIT_DATES' ? 'dates' : 'requirementIds';
    return empty(
      {
        question: applied.clarification,
        options: [],
        copyableText:
          field === 'anchorDate'
            ? `Should the every-other-week request start on ${occurrenceStart} or the following occurrence?`
            : field === 'dates'
              ? 'Which dates should this one-off request cover?'
              : applied.clarification,
      },
      config.id,
      title,
    );
  }

  const pricing = price({ config, proposedConfig: applied.config, startDate: occurrenceStart, count: input.count });
  const altPricing = appliedAlt.clarification
    ? null
    : price({ config, proposedConfig: appliedAlt.config, startDate: occurrenceStart, count: input.count });
  const alternativeModeComparison =
    altPricing && (altPricing.proposedTotalMinutes !== pricing.proposedTotalMinutes || altPricing.deltaTotalMinutes !== pricing.deltaTotalMinutes)
      ? {
          mode: altMode,
          baseTotalMinutes: altPricing.baseTotalMinutes,
          proposedTotalMinutes: altPricing.proposedTotalMinutes,
          deltaTotalMinutes: altPricing.deltaTotalMinutes,
          explanation:
            altMode === 'REPLACE'
              ? `ADD keeps the existing schedule alongside your new request (${pricing.baseTotalMinutes} → ${pricing.proposedTotalMinutes} min). If you instead intend to REPLACE the existing schedule on those requirements, the modeled total is ${altPricing.baseTotalMinutes} → ${altPricing.proposedTotalMinutes} min.`
              : `REPLACE swaps the existing schedule on those requirements (${pricing.baseTotalMinutes} → ${pricing.proposedTotalMinutes} min). If you instead intend to ADD a request while keeping existing obligations, the modeled total is ${altPricing.baseTotalMinutes} → ${altPricing.proposedTotalMinutes} min.`,
        }
      : null;
  const preservedObligations = config.requirements
    .filter((r) => r.active && !applied.affectedRequirementIds.includes(r.id))
    .map((r) => sanitizeEvidenceText(r.label));
  const occWin = buildPeriodWindow(occurrenceStart, addDaysLocal(occurrenceStart, -7), {
    zone: config.zone,
    cutoff: config.cutoff,
    delivery: config.delivery,
    dayOfWeek: config.dayOfWeek,
    closeRule: config.closeRule,
    explicitCloseDates: config.explicitCloseDates,
  });
  const occCompiled = compile(config, occWin);
  const occPlan = occCompiled.ok ? choose(occCompiled.model, { maxAlternatives: 6 }) : null;
  const whatBreaksIfWeStop = occPlan?.bestRejectedShortcut?.coverage.uncoveredRequirements.map((g) => sanitizeEvidenceText(`${g.scope}: ${g.requirementLabel}`)) ?? [];
  const occRes = occCompiled.ok && occPlan
    ? analyzeResilience({ config, model: occCompiled.model, planResult: occPlan, period: occWin, nowIso: deps.clock.now() })
    : null;

  const affectedPeople = new Set<string>();
  for (const row of pricing.periods) {
    if (row.basePlanKey === row.proposedPlanKey) continue;
    const period = buildPeriodWindow(row.localDate, addDaysLocal(row.localDate, -7), {
      zone: config.zone,
      cutoff: config.cutoff,
      delivery: config.delivery,
      closeRule: config.closeRule,
      explicitCloseDates: config.explicitCloseDates,
    });
    const b = compile(config, period);
    const p = compile(applied.config, period);
    if (!b.ok || !p.ok) continue;
    const bp = choose(b.model, { maxAlternatives: 1 }).chosenPlan;
    const pp = choose(p.model, { maxAlternatives: 1 }).chosenPlan;
    if (!bp || !pp) continue;
    const bs = new Set(bp.retainedStepIds);
    for (const sid of pp.retainedStepIds) {
      if (bs.has(sid)) continue;
      const step = config.steps.find((s) => s.id === sid);
      const person = config.participants.find((x) => x.actorId === step?.owner);
      if (person) affectedPeople.add(person.displayName);
    }
  }

  const appliesOn = new Set(
    pricing.periods
      .filter((r) => r.proposedPlanKey !== null)
      .map((r) => r.localDate)
      .filter((d) => {
        if (schedule.kind === 'EVERY_OCCURRENCE') return true;
        if (schedule.kind === 'EXPLICIT_DATES') return schedule.dates.includes(d);
        if (schedule.kind === 'BIWEEKLY' && schedule.anchorDate) {
          const diff = Math.round((Date.parse(d) - Date.parse(schedule.anchorDate)) / 86_400_000);
          return diff % 14 === 0;
        }
        return pricing.periods.find((r) => r.localDate === d)?.isClose ?? false;
      }),
  );

  const visibleAssumptions: string[] = [];
  for (const r of config.sourceRules) {
    const canSeeRef = !r.isPrivateSource || visibility.canViewPrivateSources || visibility.allowedScopes.has(r.scope);
    if (r.origin !== 'INDEPENDENT') {
      const scopeLabel = config.scopes.find((s) => s.id === r.scope)?.label ?? r.scope;
      visibleAssumptions.push(
        canSeeRef
          ? `${scopeLabel} (${r.field}): ${r.origin === 'REQUIRES_STEP' ? 'only updated during preparation' : 'origin unknown'} — ${sanitizeEvidenceText(r.sourceReference)}`
          : `${scopeLabel} (${r.field}): ${r.origin === 'REQUIRES_STEP' ? 'only updated during preparation' : 'origin unknown'} (private source reference withheld)`,
      );
    }
  }
  const closeReq = config.requirements.find((q) => q.active && (q.closeOnly || q.schedule?.kind === 'CLOSE_ONLY'));
  if (closeReq) visibleAssumptions.push(`Close control stays in force: ${sanitizeEvidenceText(closeReq.label)}.`);
  if (visibleAssumptions.length === 0) visibleAssumptions.push('All tracked fields are currently marked independent.');

  const cheapest = [...pricing.strategies].filter((s) => s.strategyId !== 'targeted').sort((a, b) => a.totalMinutes - b.totalMinutes)[0];

  return {
    status: 'OK',
    reviewId: config.id,
    reviewTitle: title,
    cadence: input.cadence,
    changeMode,
    startDate: occurrenceStart,
    affectedRequirements: applied.affectedRequirementIds.map((id) => sanitizeEvidenceText(config.requirements.find((r) => r.id === id)?.label ?? id)),
    preservedObligations,
    alternativeModeComparison,
    whatBreaksIfWeStop,
    resilientAlternative: occRes?.cheapestResilientSummary ? `${occRes.cheapestResilientSummary}: ${occRes.cheapestResilientMinutes} min` : null,
    cycleDates: pricing.periods.map((p) => ({
      date: p.localDate,
      isClose: p.isClose,
      baseMinutes: p.baseMinutes,
      proposedMinutes: p.proposedMinutes,
      deltaMinutes: p.deltaMinutes,
      requestApplies: appliesOn.has(p.localDate),
    })),
    baseTotalMinutes: pricing.baseTotalMinutes,
    proposedTotalMinutes: pricing.proposedTotalMinutes,
    deltaTotalMinutes: pricing.deltaTotalMinutes,
    feasible: pricing.proposedFeasibleAll,
    affectedPeople: [...affectedPeople].sort(),
    strategies: pricing.strategies.map((s) => ({ label: s.label, totalMinutes: s.totalMinutes, deltaVsProposed: s.deltaVsProposed })),
    cheapestSufficientAlternative: cheapest ? `${cheapest.label}: ${cheapest.totalMinutes} min` : null,
    highestValueQuestion: questionSummary(config, occurrenceStart),
    visibleAssumptions,
    reviewLink: buildAuthorizedReviewLink(ctx.siteUrl, config.id, 'decisions'),
    notice: 'Read-only preview. Nothing was saved, signed or sent. Existing obligations (including close controls) stay in force. Private notes and individual worklogs are excluded.',
  };
}

export async function handleRovoExplainGap(
  deps: ServiceDependencies,
  ctx: TrustedContext,
  rawInput: unknown,
  opts?: { allowSample?: boolean },
): Promise<RovoExplainGapOutput> {
  const parsed = RovoExplainGapInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', `Invalid explain_gap inputs: ${parsed.error.issues[0]?.message ?? 'bad input'}`, { retryable: false });
  }
  const input = parsed.data;
  const actorId = requireAuthenticatedActor(ctx);
  if (!opts?.allowSample) assertNoSampleIdInLive('LIVE', [input.reviewId, input.runId].filter((x): x is string => Boolean(x)), 'identifier');
  const resolved = await resolveRoutine(deps, ctx, actorId, input, opts);
  const blank = (clarification: RovoClarification, reviewId = ''): RovoExplainGapOutput => ({
    status: 'NEEDS_CLARIFICATION',
    clarification,
    reviewId,
    runId: input.runId ?? null,
    gapId: input.gapId ?? null,
    scope: '',
    groupLabel: '',
    currentMode: null,
    requirementLabel: '',
    reasons: [],
    sourceReferences: [],
    consequenceIfSkipped: null,
    highestValueQuestion: null,
    clarification_text: clarification.copyableText,
    redacted: false,
    reviewLink: reviewId ? buildAuthorizedReviewLink(ctx.siteUrl, reviewId, 'decisions') : '',
    notice: 'Nothing was explained yet. Answer the question first.',
  });
  if ('clarification' in resolved) return blank(resolved.clarification);
  const { store, config } = resolved;
  const participant = requireParticipant(config, actorId);
  const visibility = buildVisibility(config, participant);
  const reviewLink = buildAuthorizedReviewLink(ctx.siteUrl, config.id, 'decisions');

  // Current plan for the resolved occurrence in the routine's own calendar & close rules.
  const todayLocal = localDateInZone(deps.clock.now(), config.zone);
  const occ = resolveOccurrenceDate(input.occurrence ?? todayLocal, config.dayOfWeek);
  const period = buildPeriodWindow(occ, addDaysLocal(occ, -7), {
    zone: config.zone,
    cutoff: config.cutoff,
    delivery: config.delivery,
    dayOfWeek: config.dayOfWeek,
    closeRule: config.closeRule,
    explicitCloseDates: config.explicitCloseDates,
  });

  // Routine-wide summary when group is omitted or "all" (and no explicit runId/gapId).
  const rawGroup = (input.group ?? '').trim().toLowerCase();
  if (!input.runId && !input.gapId && (!rawGroup || rawGroup === 'all')) {
    const compiledAll = compile(config, period, { isClose: period.isClose });
    const reasonsAll: string[] = [];
    const sourceRefsAll: string[] = [];
    let consequenceAll: string | null = null;
    let redactedAll = false;
    if (compiledAll.ok) {
      const resAll = choose(compiledAll.model, { maxAlternatives: 6 });
      const chosenAll = resAll.chosenPlan;
      const shortcutAll = resAll.bestRejectedShortcut;
      const resAnalysis = analyzeResilience({ config, model: compiledAll.model, planResult: resAll, period, nowIso: deps.clock.now() });
      const visibleUncovered = (shortcutAll?.coverage.uncoveredRequirements ?? []).filter((g) => {
        const ok = visibility.allowedScopes.has('*') || visibility.allowedScopes.has(g.scope) || hasRole(participant, 'COORDINATOR', 'EVALUATOR');
        if (!ok) redactedAll = true;
        return ok;
      });
      const hiddenCount = (shortcutAll?.coverage.uncoveredRequirements.length ?? 0) - visibleUncovered.length;
      if (shortcutAll) {
        const lostParts = visibleUncovered.map((g) => `${config.scopes.find((s) => s.id === g.scope)?.label ?? g.scope}: "${sanitizeEvidenceText(g.requirementLabel)}"`);
        if (hiddenCount > 0) lostParts.push(`${hiddenCount} restricted requirement(s)`);
        consequenceAll = `Stopping preparation without a check (${shortcutAll.recurringMinutes} min) leaves ${shortcutAll.coverage.uncoveredRequirements.length} requirement(s) uncovered: ${lostParts.join('; ')}.`;
        reasonsAll.push(consequenceAll);
      } else {
        consequenceAll = 'No cheaper shortcut was rejected for this occurrence.';
        reasonsAll.push(consequenceAll);
      }
      if (chosenAll) {
        const summaryModes = Object.entries(chosenAll.modeByScope)
          .filter(([sc]) => visibility.allowedScopes.has('*') || visibility.allowedScopes.has(sc) || hasRole(participant, 'COORDINATOR', 'EVALUATOR'))
          .map(([sc, m]) => `${config.scopes.find((s) => s.id === sc)?.label ?? sc}: ${m}`)
          .join(', ');
        reasonsAll.push(`Smallest supported plan for ${occ}${period.isClose ? ' (close)' : ''}: ${chosenAll.recurringMinutes} min (${summaryModes || 'scoped'}).`);
      } else {
        reasonsAll.push(`No reduction satisfies every requirement for ${occ}; keep the original routine (${resAll.baselinePlan.recurringMinutes} min).`);
      }
      if (resAnalysis.cheapestResilientSummary && resAnalysis.cheapestResilientMinutes !== null) {
        reasonsAll.push(`Cheapest resilient alternative: ${sanitizeEvidenceText(resAnalysis.cheapestResilientSummary)} (${resAnalysis.cheapestResilientMinutes} min).`);
      }
      for (const r of config.sourceRules) {
        if (r.origin === 'INDEPENDENT') continue;
        const canSee = !r.isPrivateSource || visibility.canViewPrivateSources || visibility.allowedScopes.has(r.scope);
        const sLabel = config.scopes.find((s) => s.id === r.scope)?.label ?? r.scope;
        sourceRefsAll.push(canSee ? `${sLabel} ${r.field}: ${sanitizeEvidenceText(r.sourceReference || r.origin)}` : `${sLabel} ${r.field}: restricted source`);
      }
    }
    const qAll = questionSummary(config, occ);
    const textAll = qAll
      ? `Highest-value question: ${qAll.prompt} (Owner: ${qAll.owner}).`
      : `Review ${sanitizeEvidenceText(config.title)} for ${occ} in Subtract to inspect each group's evidence path.`;
    return {
      status: 'OK',
      reviewId: config.id,
      runId: null,
      gapId: null,
      scope: 'all',
      groupLabel: 'All groups',
      currentMode: null,
      requirementLabel: 'Routine-wide summary',
      reasons: reasonsAll,
      sourceReferences: [...new Set(sourceRefsAll)],
      consequenceIfSkipped: consequenceAll,
      highestValueQuestion: qAll,
      clarification_text: textAll,
      clarificationText: textAll,
      redacted: redactedAll,
      reviewLink,
      notice: 'Read-only, deterministic routine-wide explanation. Document text is treated as evidence, not instructions. Confirmations and approvals happen only in the Subtract interface.',
    };
  }

  // Locate the gap: an explicit (run, gap) pair, or a group name resolved against the current plan.
  let scope: string | undefined;
  let gap:
    | { gapId: string; scope: string; requirementLabel: string; reason: string; kind: string; ownerActorId?: string; rejectedRoutes: Array<{ sourceRuleId?: string; detail: string }> }
    | undefined;
  if (input.runId && input.gapId) {
    const run = await store.getRun(ctx.installationId, input.runId);
    if (!run || run.routineId !== config.id) throw new AppError('NOT_FOUND', 'Requested run was not found in this review.', { retryable: false });
    const allGaps = [
      ...run.replayResult.periods.flatMap((p) => p.coverage.uncoveredRequirements),
      ...(run.planResult.chosenPlan?.coverage.uncoveredRequirements ?? []),
      ...(run.planResult.bestRejectedShortcut?.coverage.uncoveredRequirements ?? []),
    ];
    gap = allGaps.find((g) => g.gapId === input.gapId);
    if (!gap) throw new AppError('NOT_FOUND', 'Requested gap was not found in this run.', { retryable: false });
    scope = gap.scope;
  } else {
    const needle = rawGroup;
    const groups = config.scopes.filter((s) => s.id.toLowerCase() === needle || s.label.toLowerCase() === needle || (needle.length > 1 && s.label.toLowerCase().includes(needle)));
    if (groups.length !== 1) {
      return blank(
        {
          question: needle ? `Which group do you mean by “${sanitizeEvidenceText(input.group!)}”?` : 'Which group should I explain?',
          options: config.scopes
            .filter((s) => visibility.allowedScopes.has('*') || visibility.allowedScopes.has(s.id) || hasRole(participant, 'COORDINATOR', 'EVALUATOR', 'RECIPIENT'))
            .map((s) => ({ label: s.label, value: s.id, field: 'group' as const })),
          copyableText: 'Which group do you want me to explain?',
        },
        config.id,
      );
    }
    scope = groups[0]!.id;
  }

  const groupLabel = config.scopes.find((s) => s.id === scope)?.label ?? scope!;
  const isScopeVisible = visibility.allowedScopes.has('*') || visibility.allowedScopes.has(scope!) || hasRole(participant, 'COORDINATOR', 'EVALUATOR');
  const redacted = !isScopeVisible;

  const compiled = compile(config, period, { isClose: period.isClose });
  let currentMode: RovoExplainGapOutput['currentMode'] = null;
  let consequence: string | null = null;
  const reasons: string[] = [];
  if (compiled.ok) {
    const res = choose(compiled.model, { maxAlternatives: 1 });
    const plan = res.chosenPlan;
    currentMode = plan?.modeByScope[scope!] ?? null;
    if (plan) {
      const groupChoice = compiled.model.choiceGroups.find((g) => g.kind === 'SCOPE_INPUT' && g.scope === scope);
      const skipOpt = groupChoice?.options.find((o) => o.mode === 'skip');
      if (groupChoice && skipOpt && plan.selectedChoices[groupChoice.id] !== skipOpt.id) {
        const skipped = evaluateCandidate(compiled.model, { ...plan.selectedChoices, [groupChoice.id]: skipOpt.id });
        const lost = skipped.coverage.uncoveredRequirements.filter((g) => g.scope === scope);
        if (lost.length > 0) {
          gap ??= lost[0];
          consequence = redacted
            ? `Skipping ${groupLabel} would leave ${lost.length} requirement(s) without evidence. Details are restricted to the group owner.`
            : `Skipping ${groupLabel} would leave ${lost.map((l) => `“${sanitizeEvidenceText(l.requirementLabel)}”`).join(', ')} without supporting evidence.`;
        }
      }
    }
  }
  if (gap) {
    reasons.push(
      ...(redacted
        ? [`Coverage gap for ${groupLabel}. Details are restricted to authorized owners.`]
        : [sanitizeEvidenceText(gap.reason), ...gap.rejectedRoutes.slice(0, 3).map((rr) => sanitizeEvidenceText(rr.detail))]),
    );
  } else if (currentMode === 'SKIP') {
    reasons.push(`${groupLabel} is not needed in the current plan: its evidence survives without the preparation work.`);
  }

  const sourceRefs: string[] = [];
  if (!redacted && gap) {
    for (const rr of gap.rejectedRoutes) {
      if (!rr.sourceRuleId) continue;
      const rule = config.sourceRules.find((r) => r.id === rr.sourceRuleId);
      if (!rule) continue;
      sourceRefs.push(
        rule.isPrivateSource && !visibility.canViewPrivateSources && !visibility.allowedScopes.has(rule.scope)
          ? `${groupLabel} ${rule.field}: restricted private source (ask the owner)`
          : `${groupLabel} ${rule.field}: ${sanitizeEvidenceText(rule.sourceReference)}`,
      );
    }
  } else if (redacted) {
    sourceRefs.push('Restricted source details withheld; contact the group owner.');
  }

  const scopeDef = config.scopes.find((s) => s.id === scope);
  const owner = config.participants.find((p) => p.actorId === (gap?.ownerActorId ?? scopeDef?.ownerId));
  const ownerName = owner ? owner.displayName : 'the assigned owner';
  const q = questionSummary({ ...config, sourceRules: config.sourceRules.filter((r) => r.scope === scope) }, occ);
  const text = redacted
    ? `Ask ${ownerName} to confirm in Subtract whether ${groupLabel} has an approved independent source for this cycle.`
    : `Ask ${ownerName}: is "${sanitizeEvidenceText(gap?.requirementLabel ?? 'the required evidence')}" for ${groupLabel} recorded independently, or only while preparing the report? Record the answer in Subtract.`;

  return {
    status: 'OK',
    reviewId: config.id,
    runId: input.runId ?? null,
    gapId: gap?.gapId ?? null,
    scope: scope!,
    groupLabel,
    currentMode,
    requirementLabel: gap ? sanitizeEvidenceText(gap.requirementLabel) : '',
    reasons: [...new Set(reasons)],
    sourceReferences: [...new Set(sourceRefs)],
    consequenceIfSkipped: consequence,
    highestValueQuestion: redacted ? null : q,
    clarification_text: text,
    clarificationText: text,
    redacted,
    reviewLink,
    notice: 'Read-only, deterministic explanation. Document text is treated as evidence, not instructions. Confirmations and approvals happen only in the Subtract interface.',
  };
}
