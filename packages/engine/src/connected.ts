import type { EventRecord, PeriodWindow, RequirementSchedule, RoutineConfig } from '@subtract/contracts';
import { DateTime } from 'luxon';
import { addDaysLocal, buildPeriodWindow, localDateInZone, requirementAppliesOn } from './calendar';
import { applyRequestChange } from './scenario';
import { evaluateStaticCoverage } from './evidence';
import { choose, compile, evaluateCandidate } from './optimize';
import { price } from './explain';
import type { CandidatePlan, PlanningModel, PriceComparison } from './types';

/* ───────────────────────── Confluence wording (§12) ───────────────────────── */

export interface PassageMatch {
  occurrenceIndex: number;
  start: number;
  before: string;
  match: string;
  after: string;
}

/** Every occurrence of a passage with enough surrounding text to tell them apart (4th or later included). */
export function findPassageMatches(text: string, needle: string, contextChars = 70): PassageMatch[] {
  const n = needle.trim();
  const out: PassageMatch[] = [];
  if (!n) return out;
  let pos = 0;
  for (;;) {
    const idx = text.indexOf(n, pos);
    if (idx === -1) break;
    out.push({
      occurrenceIndex: out.length,
      start: idx,
      before: text.slice(Math.max(0, idx - contextChars), idx).replace(/\s+/g, ' '),
      match: n,
      after: text.slice(idx + n.length, idx + n.length + contextChars).replace(/\s+/g, ' '),
    });
    pos = idx + n.length;
  }
  return out;
}

export interface WordingPreviewRow {
  date: string;
  isClose: boolean;
  baseMinutes: number | null;
  proposedMinutes: number | null;
  deltaMinutes: number | null;
  /** True when this date's cost differs from today (highlight in the UI). */
  changed: boolean;
}

export interface WordingPreview {
  affectedRequirementIds: string[];
  affectedRequirements: string[];
  rows: WordingPreviewRow[];
  changedDates: string[];
  baseTotalMinutes: number | null;
  proposedTotalMinutes: number | null;
  deltaTotalMinutes: number | null;
  /** Work that returns on changed dates, with the controls that require it. */
  returningWork: Array<{ stepId: string; label: string; ownerName: string; minutes: number; dates: string[]; controls: string[] }>;
  preservedObligations: string[];
  zeroDifference: boolean;
  narrowerWording: { text: string; preserves: string[]; schedule: string } | null;
  confidence: 'COMPLETE' | 'PARTIAL';
}

function scheduleLabel(s: RequirementSchedule | undefined, fallbackClose: boolean): string {
  if (!s) return fallbackClose ? 'at month-end' : 'every occurrence';
  switch (s.kind) {
    case 'EVERY_OCCURRENCE':
      return 'every occurrence';
    case 'CLOSE_ONLY':
      return 'at month-end';
    case 'ORDINARY_ONLY':
      return 'on ordinary occurrences';
    case 'BIWEEKLY':
      return 'every other occurrence';
    case 'EXPLICIT_DATES':
      return `on ${s.dates.join(', ')}`;
  }
}

/**
 * Prices a wording change that replaces the schedule of specific, bound requirements. Unrelated close
 * controls and every other obligation stay in force. Never selects requirements by category.
 */
export function previewWordingChange(params: {
  config: RoutineConfig;
  requirementIds: string[];
  to: RequirementSchedule;
  startDate: string;
  count?: number;
  partialDiscovery?: boolean;
  mode?: 'ADD' | 'REPLACE';
}): WordingPreview | { clarification: string } {
  const { config } = params;
  const applied = applyRequestChange(config, { requirementIds: params.requirementIds, schedule: params.to, mode: params.mode ?? 'REPLACE' });
  if (applied.clarification) return { clarification: applied.clarification };
  const pricing: PriceComparison = price({ config, proposedConfig: applied.config, startDate: params.startDate, count: params.count ?? 4 });
  const rows: WordingPreviewRow[] = pricing.periods.map((p) => ({
    date: p.localDate,
    isClose: p.isClose,
    baseMinutes: p.baseMinutes,
    proposedMinutes: p.proposedMinutes,
    deltaMinutes: p.deltaMinutes,
    changed: p.deltaMinutes !== null && p.deltaMinutes !== 0,
  }));
  const changedDates = rows.filter((r) => r.changed).map((r) => r.date);

  // Which work returns on each changed date, and which control requires it.
  const returning = new Map<string, { stepId: string; label: string; ownerName: string; minutes: number; dates: string[]; controls: Set<string> }>();
  for (const row of rows.filter((r) => r.changed)) {
    const period = buildPeriodWindow(row.date, addDaysLocal(row.date, -7), {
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
    const had = new Set(bp.retainedStepIds);
    for (const sid of pp.retainedStepIds) {
      if (had.has(sid)) continue;
      const step = config.steps.find((s) => s.id === sid);
      if (!step) continue;
      const entry = returning.get(sid) ?? {
        stepId: sid,
        label: step.label,
        ownerName: config.participants.find((x) => x.actorId === step.owner)?.displayName ?? step.owner,
        minutes: step.minutes,
        dates: [],
        controls: new Set<string>(),
      };
      entry.dates.push(row.date);
      // Controls: affected requirements whose evidence route needs this step.
      for (const rid of applied.affectedRequirementIds) {
        const req = config.requirements.find((r) => r.id === rid);
        if (!req) continue;
        const needs = config.routes.some((rt) => rt.outputFactKey === req.requiredFactKey && rt.requiredStepIds.includes(sid));
        if (needs) entry.controls.add(req.label);
      }
      returning.set(sid, entry);
    }
  }

  const affectedLabels = applied.affectedRequirementIds.map((id) => config.requirements.find((r) => r.id === id)?.label ?? id);
  const preserved = config.requirements
    .filter((r) => r.active && !applied.affectedRequirementIds.includes(r.id))
    .map((r) => r.label);

  // Narrower wording: keep the new schedule only for what needs it and keep the old one for the full detail.
  const sample = config.requirements.find((r) => applied.affectedRequirementIds.includes(r.id));
  const fromLabel = scheduleLabel(sample?.schedule, Boolean(sample?.closeOnly));
  const toLabel = scheduleLabel(params.to, false);
  let narrower: WordingPreview['narrowerWording'] = null;
  if (sample && fromLabel !== toLabel) {
    const recipient = config.participants.find((p) => p.actorId === sample.recipientActorId)?.displayName ?? 'the recipient';
    const ordinaryOutputs = config.steps.filter((s) => s.kind === 'ORIGINAL_OUTPUT').map((s) => s.label);
    narrower = {
      text: `Send the reviewed exceptions list ${toLabel}. Provide the full detailed packs for ${recipient} ${fromLabel}.`,
      preserves: [
        `Full detailed packs ${fromLabel} (${affectedLabels.length} requirement(s) unchanged)`,
        ...(ordinaryOutputs.length ? [`Current outputs remain available: ${ordinaryOutputs.join(', ')}`] : []),
      ],
      schedule: `Before: full detail ${fromLabel}. After: reviewed list ${toLabel}; full detail ${fromLabel}.`,
    };
  }

  const zero = pricing.deltaTotalMinutes === 0 && changedDates.length === 0;
  return {
    affectedRequirementIds: applied.affectedRequirementIds,
    affectedRequirements: affectedLabels,
    rows,
    changedDates,
    baseTotalMinutes: pricing.baseTotalMinutes,
    proposedTotalMinutes: pricing.proposedTotalMinutes,
    deltaTotalMinutes: pricing.deltaTotalMinutes,
    returningWork: [...returning.values()].map((r) => ({ ...r, controls: [...r.controls].sort() })),
    preservedObligations: preserved,
    zeroDifference: zero,
    narrowerWording: narrower,
    confidence: params.partialDiscovery ? 'PARTIAL' : 'COMPLETE',
  };
}

/* ───────────────────────── Shared work (§13) ───────────────────────── */

export interface RetirementReport {
  stepId: string;
  label: string;
  /** Requirements that depend on this step today (what would be missed if it simply stopped). */
  consumers: string[];
  /** True when a supported plan exists without this step. */
  feasible: boolean;
  savingsMinutes: number;
  /** The smallest coordinated set of changes from today's work that releases the step. */
  coordinatedChanges: string[];
  /** The next control that still blocks retirement when it cannot be released. */
  nextBlocker: { label: string; controls: string[] } | null;
  baselineMinutes: number;
  proposedMinutes: number | null;
}

function modelFor(config: RoutineConfig, period: PeriodWindow, overrides?: { stepAvailable?: Record<string, boolean> }): PlanningModel | null {
  const c = compile(config, period, { stepAvailableOverrides: overrides?.stepAvailable });
  return c.ok ? c.model : null;
}

/**
 * "Who still needs this?" for one preparation step: which controls require it, what the smallest
 * coordinated change is that releases it, how much that saves, and which control blocks it otherwise.
 */
export function retirementReport(config: RoutineConfig, period: PeriodWindow, stepId: string): RetirementReport | null {
  const step = config.steps.find((s) => s.id === stepId);
  if (!step) return null;
  const withStep = modelFor(config, period);
  const without = modelFor(config, period, { stepAvailable: { [stepId]: false } });
  if (!withStep || !without) return null;
  const base = evaluateCandidate(withStep, withStep.baselineChoices, true);

  const consumersOf = (retained: ReadonlySet<string>): string[] => {
    const cov = evaluateStaticCoverage({
      retainedStepIds: new Set([...retained].filter((id) => id !== stepId)),
      steps: withStep.steps,
      routes: withStep.routes,
      sourceRuleMap: withStep.sourceRuleMap,
      requirements: withStep.requirements,
      isClose: withStep.isClose,
      assumeAllIndependent: false,
      allowUnconfirmedRoutes: false,
      localDate: period.localDate,
    });
    return [...new Set(cov.uncoveredRequirements.map((g) => g.requirementLabel))].sort();
  };
  const consumers = consumersOf(new Set(base.retainedStepIds));
  const res = choose(without, { maxAlternatives: 1 });
  const plan: CandidatePlan | null = res.chosenPlan;
  if (!plan) {
    return { stepId, label: step.label, consumers, feasible: false, savingsMinutes: 0, coordinatedChanges: [], nextBlocker: consumers.length ? { label: step.label, controls: consumers } : null, baselineMinutes: base.recurringMinutes, proposedMinutes: null };
  }
  const changes: string[] = [];
  for (const g of withStep.choiceGroups) {
    const was = g.options.find((o) => o.id === withStep.baselineChoices[g.id]);
    const now = g.options.find((o) => o.id === plan.selectedChoices[g.id]);
    if (was && now && was.id !== now.id) changes.push(`${g.label}: ${was.label} → ${now.label}`);
  }
  // Does the best plan still retain other current work that something depends on? Name the next blocker.
  const stillCurrent = plan.retainedStepIds
    .map((id) => config.steps.find((s) => s.id === id))
    .filter((s): s is NonNullable<typeof s> => Boolean(s?.isCurrent && s.id !== stepId));
  let nextBlocker: RetirementReport['nextBlocker'] = null;
  for (const s of stillCurrent) {
    const cov = evaluateStaticCoverage({
      retainedStepIds: new Set(plan.retainedStepIds.filter((id) => id !== s.id)),
      steps: withStep.steps,
      routes: withStep.routes,
      sourceRuleMap: withStep.sourceRuleMap,
      requirements: withStep.requirements,
      isClose: withStep.isClose,
      assumeAllIndependent: false,
      allowUnconfirmedRoutes: false,
      localDate: period.localDate,
    });
    if (cov.uncoveredRequirements.length > 0) {
      nextBlocker = { label: s.label, controls: [...new Set(cov.uncoveredRequirements.map((g) => g.requirementLabel))].sort() };
      break;
    }
  }
  return {
    stepId,
    label: step.label,
    consumers,
    feasible: true,
    savingsMinutes: base.recurringMinutes - plan.recurringMinutes,
    coordinatedChanges: changes,
    nextBlocker,
    baselineMinutes: base.recurringMinutes,
    proposedMinutes: plan.recurringMinutes,
  };
}

export interface SharedLink {
  taskKey: string;
  occurrences: Array<{ routineId: string; stepId: string }>;
}

/**
 * Cost of the union of several routines' plans where each confirmed shared task occurrence is charged
 * once. `incrementalSavings` = what the union saves over charging every routine separately.
 */
export function unionCost(
  routines: ReadonlyArray<{ config: RoutineConfig; plan: CandidatePlan }>,
  links: ReadonlyArray<SharedLink>,
): { separateMinutes: number; unionMinutes: number; incrementalSavings: number; chargedOnce: string[] } {
  const stepMinutes = (r: { config: RoutineConfig }, sid: string) => r.config.steps.find((s) => s.id === sid)?.minutes ?? 0;
  const separate = routines.reduce((sum, r) => sum + r.plan.recurringMinutes, 0);
  let union = separate;
  const chargedOnce: string[] = [];
  for (const link of links) {
    const used = link.occurrences
      .map((o) => ({ o, r: routines.find((x) => x.config.id === o.routineId) }))
      .filter((x): x is { o: { routineId: string; stepId: string }; r: (typeof routines)[number] } => Boolean(x.r) && x.r!.plan.retainedStepIds.includes(x.o.stepId));
    if (used.length > 1) {
      const costs = used.map((u) => stepMinutes(u.r, u.o.stepId));
      union -= costs.reduce((a, b) => a + b, 0) - Math.max(...costs);
      chargedOnce.push(link.taskKey);
    }
  }
  return { separateMinutes: separate, unionMinutes: union, incrementalSavings: separate - union, chargedOnce };
}

/* ───────────────────────── Change detection (§14) ───────────────────────── */

export type ChangeKind =
  | 'WORDING_CHANGED'
  | 'NEW_RECIPIENT'
  | 'GROUP_MEMBERSHIP_CHANGED'
  | 'MISSING_EVIDENCE'
  | 'EDITS_CLUSTERED_AROUND_PREPARATION'
  | 'PERMISSION_LOSS'
  | 'CLOSE_APPROACHING';

export interface DetectedChange {
  kind: ChangeKind;
  /** Stable digest basis: the same change yields the same key (used for reminder dedupe). */
  changeKey: string;
  scope?: string;
  reason: string;
  supporting: string[];
  affectedCycle: string | null;
  consequence: string;
  smallestQuestion: string;
  /** Actors who can resolve it (accountable owners). */
  ownerActorIds: string[];
  urgency: 'URGENT' | 'ROUTINE';
  /** A pattern only suggests a dependency; an accountable person confirms it. */
  suggestsDependency: boolean;
}

export interface DetectionInput {
  approved: RoutineConfig;
  current: RoutineConfig;
  events: ReadonlyArray<EventRecord>;
  periods: ReadonlyArray<PeriodWindow>;
  /** Current published version of each bound page, by page ID (undefined = unreadable). */
  pageVersions?: Record<string, number | undefined>;
  /** Actors whose source access was lost. */
  accessLostActorIds?: ReadonlyArray<string>;
  nowIso: string;
  /** Hours before cutoff that count as "preparation time" for clustering. */
  preparationWindowHours?: number;
  missingEvidenceScopes?: ReadonlyArray<string>;
}

export function detectChanges(input: DetectionInput): DetectedChange[] {
  const { approved, current } = input;
  const out: DetectedChange[] = [];
  const label = (scope: string) => current.scopes.find((s) => s.id === scope)?.label ?? scope;
  const ownerOf = (scope: string) => [current.scopes.find((s) => s.id === scope)?.ownerId ?? current.coordinatorId];
  const nextOccurrence = [...input.periods].sort((a, b) => Date.parse(b.cutoff) - Date.parse(a.cutoff))[0]?.localDate ?? null;

  // Changed wording: a bound page moved to a new version, or became unreadable.
  for (const b of current.confluenceBindings) {
    if (b.status === 'DISMISSED' || b.status === 'UNBOUND') continue;
    const live = input.pageVersions?.[b.pageId];
    if (Object.prototype.hasOwnProperty.call(input.pageVersions ?? {}, b.pageId) && (live === undefined || live !== b.pageVersion)) {
      out.push({
        kind: 'WORDING_CHANGED',
        changeKey: `wording:${b.id}:${live ?? 'unreadable'}`,
        reason: live === undefined ? `The page “${b.pageTitle}” can no longer be read.` : `“${b.pageTitle}” moved from version ${b.pageVersion} to ${live}.`,
        supporting: [`Linked passage: “${b.selectedText}”`],
        affectedCycle: nextOccurrence,
        consequence: 'The agreed schedule for the linked requirements may have changed.',
        smallestQuestion: 'Does the passage still say the same thing?',
        ownerActorIds: [b.ownerActorId ?? b.boundBy],
        urgency: 'ROUTINE',
        suggestsDependency: false,
      });
    }
  }

  // New recipients or requirements.
  const approvedReq = new Set(approved.requirements.map((r) => r.id));
  for (const r of current.requirements.filter((x) => x.active && !approvedReq.has(x.id))) {
    out.push({
      kind: 'NEW_RECIPIENT',
      changeKey: `req:${r.id}`,
      scope: r.scope,
      reason: `A new requirement appeared: “${r.label}”.`,
      supporting: [`Recipient: ${current.participants.find((p) => p.actorId === r.recipientActorId)?.displayName ?? r.audience}`],
      affectedCycle: nextOccurrence,
      consequence: 'A skipped group may no longer cover this recipient.',
      smallestQuestion: `Does ${r.audience} still get what it needs without ${label(r.scope)}'s check?`,
      ownerActorIds: r.recipientActorId ? [r.recipientActorId] : [current.coordinatorId],
      urgency: 'ROUTINE',
      suggestsDependency: false,
    });
  }

  // Group membership changes (cases moving between groups, or items added/removed).
  const prevScopeBy = new Map(approved.subjects.map((s) => [s.id, s.scope]));
  const moved = current.subjects.filter((s) => prevScopeBy.has(s.id) && prevScopeBy.get(s.id) !== s.scope);
  const added = current.subjects.filter((s) => !prevScopeBy.has(s.id));
  for (const [kind, list] of [['moved', moved], ['added', added]] as const) {
    if (list.length === 0) continue;
    const scopes = [...new Set(list.map((s) => s.scope))];
    out.push({
      kind: 'GROUP_MEMBERSHIP_CHANGED',
      changeKey: `members:${kind}:${list.map((s) => s.id).sort().join(',')}`,
      reason: `${list.length} case(s) ${kind === 'moved' ? 'changed group' : 'joined the review'}.`,
      supporting: scopes.map((sc) => `${label(sc)}: ${list.filter((s) => s.scope === sc).length}`),
      affectedCycle: nextOccurrence,
      consequence: 'A group that is skipped may now own cases nobody checks.',
      smallestQuestion: 'Should these cases be covered by their new group’s check?',
      ownerActorIds: [...new Set(scopes.flatMap(ownerOf))],
      urgency: 'ROUTINE',
      suggestsDependency: false,
    });
  }

  for (const sc of input.missingEvidenceScopes ?? []) {
    out.push({
      kind: 'MISSING_EVIDENCE',
      changeKey: `evidence:${sc}:${nextOccurrence}`,
      scope: sc,
      reason: `${label(sc)} has not provided the evidence its check needs.`,
      supporting: [],
      affectedCycle: nextOccurrence,
      consequence: 'Without it the group goes back to the original work.',
      smallestQuestion: `Can ${label(sc)} confirm its list before the gate?`,
      ownerActorIds: ownerOf(sc),
      urgency: 'URGENT',
      suggestsDependency: false,
    });
  }

  // Edits clustered around preparation: suggests the date is recorded only while preparing the report.
  const windowH = input.preparationWindowHours ?? 3;
  for (const rule of current.sourceRules) {
    if (rule.origin !== 'INDEPENDENT') continue;
    const subjectScope = new Map(current.subjects.map((s) => [s.id, s.scope]));
    const ev = input.events.filter((e) => e.field === rule.field && subjectScope.get(e.subjectId) === rule.scope);
    if (ev.length < 3) continue;
    let near = 0;
    for (const e of ev) {
      const p = input.periods.find((per) => Date.parse(e.observableAt) > Date.parse(per.previousCutoff) && Date.parse(e.observableAt) <= Date.parse(per.cutoff));
      if (!p) continue;
      const hours = (Date.parse(p.cutoff) - Date.parse(e.observableAt)) / 3_600_000;
      if (hours >= 0 && hours <= windowH) near++;
    }
    if (near / ev.length >= 0.7) {
      out.push({
        kind: 'EDITS_CLUSTERED_AROUND_PREPARATION',
        changeKey: `cluster:${rule.id}:${ev.length}`,
        scope: rule.scope,
        reason: `${near} of ${ev.length} ${label(rule.scope)} date edits happened within ${windowH} h before the cutoff.`,
        supporting: [`Field: ${rule.field}`],
        affectedCycle: nextOccurrence,
        consequence: 'If the date is only recorded while preparing the report, skipping that preparation would hide changes.',
        smallestQuestion: `Is ${rule.field} for ${label(rule.scope)} updated independently of the report, or only while preparing it?`,
        ownerActorIds: [rule.owner],
        urgency: 'ROUTINE',
        suggestsDependency: true,
      });
    }
  }

  for (const actor of input.accessLostActorIds ?? []) {
    out.push({
      kind: 'PERMISSION_LOSS',
      changeKey: `access:${actor}`,
      reason: 'Someone in this review lost access to its source.',
      supporting: [],
      affectedCycle: nextOccurrence,
      consequence: 'Their group returns to the original work until access is restored.',
      smallestQuestion: 'Who can restore access or take over?',
      ownerActorIds: [current.coordinatorId],
      urgency: 'URGENT',
      suggestsDependency: false,
    });
  }

  // Approaching close control: next occurrence is a close date and the plan has not been validated for it.
  if (nextOccurrence) {
    const next = DateTime.fromISO(addDaysLocal(nextOccurrence, 7), { zone: 'UTC' }).toISODate()!;
    const closeApplies = current.requirements.some((r) => r.active && requirementAppliesOn(r, next, true));
    const nextIsClose = buildPeriodWindow(next, addDaysLocal(next, -7), { zone: current.zone, cutoff: current.cutoff, delivery: current.delivery, closeRule: current.closeRule, explicitCloseDates: current.explicitCloseDates }).isClose;
    const daysAway = Math.round((Date.parse(`${next}T00:00:00Z`) - Date.parse(input.nowIso)) / 86_400_000);
    if (nextIsClose && closeApplies && daysAway <= 7) {
      out.push({
        kind: 'CLOSE_APPROACHING',
        changeKey: `close:${next}`,
        affectedCycle: next,
        reason: `${next} is a month-end occurrence with full-detail controls.`,
        supporting: [],
        consequence: 'Ordinary-week reductions do not apply at close.',
        smallestQuestion: 'Is the close plan validated and its work staffed?',
        ownerActorIds: [current.coordinatorId],
        urgency: 'ROUTINE',
        suggestsDependency: false,
      });
    }
  }
  void localDateInZone;
  return out;
}

/** True during the routine's local working hours (routine reminders respect local time; urgent ones never wait). */
export function isWithinLocalWorkingHours(nowIso: string, zone: string, start = '08:00', end = '18:00'): boolean {
  const t = DateTime.fromISO(nowIso, { zone: 'UTC' }).setZone(zone);
  if (!t.isValid) return true;
  const mins = t.hour * 60 + t.minute;
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  return mins >= sh! * 60 + sm! && mins < eh! * 60 + em!;
}

/* ───────────────────────── Recurring-work discovery (§6) ───────────────────────── */

export interface WorkItemObservation {
  id: string;
  key: string;
  summary: string;
  createdAt: string;
  assigneeId?: string | null;
  labels?: string[];
}

export interface RecurringCandidate {
  /** Stable ID derived from the normalized title. */
  id: string;
  /** Normalized, date-free label (raw text of individual items is not retained). */
  label: string;
  cadence: 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY' | 'IRREGULAR';
  medianGapDays: number;
  occurrences: Array<{ key: string; createdAt: string }>;
  assigneeIds: string[];
  /** Plain explanation of why this was suggested. */
  reason: string;
}

const MONTHS = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|jun(e)?|jul(y)?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/g;

export function normalizeRecurringTitle(summary: string): string {
  return summary
    .toLowerCase()
    .replace(/\b\d{1,4}([-/.]\d{1,2}){1,2}\b/g, ' ')
    .replace(MONTHS, ' ')
    .replace(/\b(q[1-4]|w\d{1,2}|week\s*\d{1,2}|wk\s*\d{1,2})\b/g, ' ')
    .replace(/[0-9]+/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Explainable clustering of repeated creation: same normalized title at least three times, with the
 * cadence taken from the median gap between creations. Suggestions create no commitments; a sparse or
 * partial scan is never evidence that no recurring work exists.
 */
export function clusterRecurringWork(items: ReadonlyArray<WorkItemObservation>, minOccurrences = 3): RecurringCandidate[] {
  const groups = new Map<string, WorkItemObservation[]>();
  for (const it of items) {
    const key = normalizeRecurringTitle(it.summary);
    if (key.length < 4) continue;
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  const out: RecurringCandidate[] = [];
  for (const [label, list] of groups) {
    if (list.length < minOccurrences) continue;
    const sorted = [...list].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const gaps: number[] = [];
    for (let i = 1; i < sorted.length; i++) gaps.push((Date.parse(sorted[i]!.createdAt) - Date.parse(sorted[i - 1]!.createdAt)) / 86_400_000);
    const ordered = [...gaps].sort((a, b) => a - b);
    const median = ordered[Math.floor(ordered.length / 2)] ?? 0;
    const cadence: RecurringCandidate['cadence'] = median >= 5 && median <= 9 ? 'WEEKLY' : median >= 12 && median <= 16 ? 'BIWEEKLY' : median >= 26 && median <= 33 ? 'MONTHLY' : 'IRREGULAR';
    const assignees = [...new Set(sorted.map((s) => s.assigneeId).filter((x): x is string => Boolean(x)))].sort();
    const dates = sorted.slice(-4).map((s) => s.createdAt.slice(0, 10));
    out.push({
      id: `cand-${digestShort(label)}`,
      label,
      cadence,
      medianGapDays: Math.round(median * 10) / 10,
      occurrences: sorted.map((s) => ({ key: s.key, createdAt: s.createdAt })),
      assigneeIds: assignees,
      reason: `${sorted.length} issues with the same title pattern were created ${cadence === 'IRREGULAR' ? 'irregularly' : `about every ${Math.round(median)} days`} (latest: ${dates.join(', ')}).`,
    });
  }
  return out.sort((a, b) => b.occurrences.length - a.occurrences.length || a.label.localeCompare(b.label));
}

function digestShort(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/* ───────────────────────── Replace the last check at its source (§13) ───────────────────────── */
export interface ReplacementCostAssumptions {
  /** Expected number of recorded date changes per occurrence. */
  expectedChangesPerOccurrence: number;
  /** Minutes to record one change in Jira at the point of commitment. */
  minutesPerRecordedChange: number;
  /** Minutes per occurrence spent correcting or re-entering records that were missed. */
  correctionMinutesPerOccurrence: number;
  /** Minutes per occurrence a producer spends confirming a quiet week (no changes recorded). */
  quietWeekMinutes: number;
  /** Fraction of occurrences with no change, 0..1. */
  quietWeekShare: number;
}

export interface ReplacementProposal {
  scopeId: string;
  checkStepId: string;
  checkLabel: string;
  checkMinutes: number;
  sourceRuleId: string;
  field: string;
  /** Smallest evidence change that makes the check unnecessary. */
  evidenceChange: string;
  incrementalMinutesPerOccurrence: number;
  netMinutesPerOccurrence: number;
  /** Positive when the replacement is cheaper than the check. */
  cheaperThanCheck: boolean;
  /** True when recording at the point of commitment also keeps Jira current. */
  alsoKeepsJiraCurrent: boolean;
  explanation: string;
  qualification: string[];
}

/** For one group's remaining check, explain the smallest evidence change that would remove it and what it costs. */
export function proposeSourceReplacement(
  config: RoutineConfig,
  scopeId: string,
  costs: ReplacementCostAssumptions,
): ReplacementProposal | null {
  const scope = config.scopes.find((s) => s.id === scopeId);
  if (!scope) return null;
  const rule = config.sourceRules.find((r) => r.scope === scopeId && r.origin === 'REQUIRES_STEP');
  if (!rule) return null; // nothing depends on preparation: no check exists to replace
  const check = config.steps.find((s) => s.scope === scopeId && s.kind === 'CHECK' && s.available);
  if (!check) return null;
  const changes = Math.max(0, costs.expectedChangesPerOccurrence);
  const quiet = Math.min(1, Math.max(0, costs.quietWeekShare));
  const incremental = Math.round(changes * costs.minutesPerRecordedChange + costs.correctionMinutesPerOccurrence + quiet * costs.quietWeekMinutes);
  const net = check.minutes - incremental;
  const keepsCurrent = config.requirements.some((r) => /jira|record|current/i.test(`${r.label} ${r.use}`));
  return {
    scopeId,
    checkStepId: check.id,
    checkLabel: check.label,
    checkMinutes: check.minutes,
    sourceRuleId: rule.id,
    field: rule.field,
    evidenceChange: `Record each change to ${rule.field} in Jira at the moment it is promised to the customer, not while preparing the report.`,
    incrementalMinutesPerOccurrence: incremental,
    netMinutesPerOccurrence: net,
    cheaperThanCheck: net > 0,
    alsoKeepsJiraCurrent: keepsCurrent,
    explanation:
      net > 0
        ? `Recording at commitment costs about ${incremental} min per occurrence including corrections and quiet weeks, against ${check.minutes} min for the check. It saves about ${net} min per occurrence once it qualifies.`
        : net === 0
          ? `Recording at commitment costs about as much as the ${check.minutes}-minute check, so it is a tie. Keep the check unless the practice has another benefit.`
          : `Recording at commitment would cost about ${incremental} min per occurrence, more than the ${check.minutes}-minute check. Keep the check.`,
    qualification: [
      'Collect at least 3 occurrences while the original work continues, each with the change recorded at commitment, before preparation started.',
      'Then run one separately approved, monitored cycle without preparation and confirm the change still arrives with fallback in place.',
      'The accountable owner confirms the new origin. A historical correlation alone never qualifies it.',
    ],
  };
}

export type ReplacementStatus = 'COLLECTING' | 'READY_FOR_MONITORED_CYCLE' | 'QUALIFIED' | 'REOPENED';
export interface ReplacementObservation {
  evidence?: { snapshotDigest:string; eventIds:string[]; runId:string; cycleRevision?:number };
  periodKey: string;
  recordedAt: string;
  origin: 'AT_COMMITMENT' | 'DURING_PREPARATION' | 'MISSING';
  /** True when the change was recorded before preparation for that occurrence began. */
  beforePreparation: boolean;
  /** True when preparation ran for the occurrence (parallel phase). False in the monitored cycle. */
  preparationRan: boolean;
}
export interface ReplacementEvaluation {
  status: ReplacementStatus;
  independentPeriods: number;
  monitoredConfirmed: boolean;
  reasons: string[];
}
const REQUIRED_INDEPENDENT_PERIODS = 3;

/** Qualifies a replacement only from observed timing and origin. Later contrary evidence reopens it. */
export function evaluateReplacement(observations: ReadonlyArray<ReplacementObservation>): ReplacementEvaluation {
  const sorted = [...observations].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const qualifies = (o: ReplacementObservation) => o.origin === 'AT_COMMITMENT' && o.beforePreparation;
  const reasons: string[] = [];
  let periods = new Set<string>();
  let monitored = false;
  let qualifiedOnce = false;
  let reopened = false;
  for (const o of sorted) {
    if (!qualifies(o)) {
      if (qualifiedOnce) {
        reopened = true;
        reasons.push(`${o.periodKey}: ${o.origin === 'MISSING' ? 'the expected record did not arrive' : 'the change was recorded during preparation or after it'}. The dependency is open again.`);
        periods = new Set();
        monitored = false;
        qualifiedOnce = false;
      } else {
        reasons.push(`${o.periodKey}: not counted because the change was not recorded at commitment before preparation.`);
      }
      continue;
    }
    if (reopened) reopened = false;
    if (o.preparationRan) periods.add(o.periodKey);
    else monitored = true;
    if (periods.size >= REQUIRED_INDEPENDENT_PERIODS && monitored) qualifiedOnce = true;
  }
  const status: ReplacementStatus = reopened ? 'REOPENED' : qualifiedOnce ? 'QUALIFIED' : periods.size >= REQUIRED_INDEPENDENT_PERIODS ? 'READY_FOR_MONITORED_CYCLE' : 'COLLECTING';
  if (status === 'COLLECTING') reasons.push(`${periods.size} of ${REQUIRED_INDEPENDENT_PERIODS} occurrences with the change recorded at commitment.`);
  if (status === 'READY_FOR_MONITORED_CYCLE') reasons.push('Enough parallel occurrences. A monitored cycle without preparation is still needed.');
  if (status === 'QUALIFIED') reasons.push('Timing and origin verified in parallel and in a monitored cycle.');
  return { status, independentPeriods: periods.size, monitoredConfirmed: monitored, reasons };
}
