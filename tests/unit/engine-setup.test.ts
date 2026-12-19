import { describe, expect, it } from 'vitest';
import { buildPeriodWindow, buildRoutineFromSetup, choose, compile, price, prioritizeQuestions } from '@subtract/engine';
import type { RoutineSetup, SourceOrigin } from '@subtract/contracts';

/**
 * Fresh-site acceptance scenario (§6), modeled through the same builder the setup form uses:
 * Amber, Indigo and Jade each have their own producer; three 60-minute packs feed two 15-minute outputs.
 */
export function freshSiteSetup(opts: {
  jadeOrigin?: SourceOrigin;
  allDependent?: boolean;
  labels?: [string, string, string];
  ids?: [string, string, string];
  reverse?: boolean;
  history?: number;
  check?: number;
  snapshot?: number;
} = {}): RoutineSetup {
  const labels = opts.labels ?? ['Amber', 'Indigo', 'Jade'];
  const ids = opts.ids ?? ['amber', 'indigo', 'jade'];
  const groups = ids.map((id, i) => ({
    id,
    label: labels[i]!,
    ownerId: `acct-${id}`,
    fieldValues: [labels[i]!],
    packMinutes: 60,
    checkMinutes: opts.check ?? 15,
    statusOrigin: 'INDEPENDENT' as const,
    dateOrigin: opts.allDependent ? ('REQUIRES_STEP' as const) : i === 2 ? (opts.jadeOrigin ?? ('REQUIRES_STEP' as const)) : ('INDEPENDENT' as const),
    originConfirmedBy: `acct-${id}`,
    privateDateSource: false,
    dateSourceReference: '',
    checkAvailable: true,
    packAvailable: true,
  }));
  return {
    id: 'fresh-routine',
    title: 'Quarterly partner update',
    description: '',
    coordinatorId: 'acct-coord',
    evaluatorIds: ['acct-eval'],
    backupId: 'acct-backup',
    people: [
      { actorId: 'acct-coord', displayName: 'Robin', roles: ['COORDINATOR'], available: true, backupFor: [] },
      { actorId: 'acct-lead', displayName: 'Sam', roles: ['RECIPIENT'], available: true, backupFor: [] },
      { actorId: 'acct-ops', displayName: 'Alex', roles: ['RECIPIENT'], available: true, backupFor: [] },
      { actorId: 'acct-fin', displayName: 'Jordan', roles: ['FINANCE'], available: true, backupFor: [] },
      { actorId: 'acct-eval', displayName: 'Casey', roles: ['EVALUATOR'], available: true, backupFor: [] },
      { actorId: 'acct-backup', displayName: 'Taylor', roles: ['BACKUP'], available: true, backupFor: ['acct-coord'] },
      ...ids.map((id, i) => ({ actorId: `acct-${id}`, displayName: `${labels[i]} owner`, roles: ['PRODUCER' as const], available: true, backupFor: [] })),
    ],
    sourceProjectKeys: ['FRESH'],
    fieldMap: { statusFieldId: 'status', blockedStatusIds: ['Blocked'], trackedDateFieldId: 'duedate', trackedDateFieldName: 'Due date', scopeFieldId: 'components', firstAssignmentCounts: false, clearingCounts: true, confirmed: true },
    statusLabel: 'Blocked items',
    dateLabel: 'Date changes',
    zone: 'UTC',
    dayOfWeek: 5,
    cutoff: '13:00',
    delivery: '17:00',
    closeRule: 'LAST_OCCURRENCE_OF_MONTH',
    explicitCloseDates: [],
    groups: opts.reverse ? [...groups].reverse() : groups,
    outputs: [
      { id: 'brief', label: 'Leadership brief', ownerId: 'acct-coord', minutes: 15, audience: 'leadership', recipientActorId: 'acct-lead', decisions: ['status', 'date'] },
      { id: 'digest', label: 'Operations digest', ownerId: 'acct-coord', minutes: 15, audience: 'operations', recipientActorId: 'acct-ops', decisions: ['status', 'date'] },
    ],
    alternatives: {
      history: { minutes: opts.history ?? 20, ownerId: 'acct-coord', available: true },
      snapshot: { minutes: opts.snapshot ?? 10, ownerId: 'acct-coord', available: true },
    },
    close: { recipientActorId: 'acct-fin', label: 'Full packs for month-end close', groups: '*' },
    jiraDateDeliverableGroups: [],
    retentionDays: 90,
  };
}

const ordinary = buildPeriodWindow('2026-11-06', '2026-10-30', { zone: 'UTC', cutoff: '13:00', delivery: '17:00' });
const close = buildPeriodWindow('2026-11-27', '2026-11-20', { zone: 'UTC', cutoff: '13:00', delivery: '17:00' });

function solve(setup: RoutineSetup, period = ordinary) {
  const compiled = compile(buildRoutineFromSetup(setup), period);
  if (!compiled.ok) throw new Error(compiled.errors.map((e) => e.message).join('; '));
  return choose(compiled.model);
}

describe('Fresh-site acceptance scenario (§6) through the setup builder', () => {
  it('original 210; ordinary 35 (Amber and Indigo skipped, Jade checked); close 190; three ordinary + close 295', () => {
    const res = solve(freshSiteSetup());
    expect(res.baselinePlan.recurringMinutes).toBe(210);
    expect(res.proofStatus).toBe('OPTIMAL');
    expect(res.chosenPlan?.recurringMinutes).toBe(35);
    expect(res.chosenPlan?.modeByScope).toEqual({ amber: 'SKIP', indigo: 'SKIP', jade: 'CHECK' });
    expect(res.chosenPlan?.deliveryMethod).toBe('history');

    const closeRes = solve(freshSiteSetup(), close);
    expect(closeRes.chosenPlan?.recurringMinutes).toBe(190);
    expect(closeRes.chosenPlan?.deliveryMethod).toBe('snapshot');
    expect(Object.values(closeRes.chosenPlan!.modeByScope)).toEqual(['FULL', 'FULL', 'FULL']);

    const cal = price({ config: buildRoutineFromSetup(freshSiteSetup()), startDate: '2026-11-06', count: 4 });
    expect(cal.periods.map((p) => p.proposedMinutes)).toEqual([35, 35, 35, 190]);
    expect(cal.proposedTotalMinutes).toBe(295);
  });

  it("Jade's owner-confirmed independent origin gives 20; all dates depending on preparation gives 55 (three checks + snapshot)", () => {
    expect(solve(freshSiteSetup({ jadeOrigin: 'INDEPENDENT' })).chosenPlan?.recurringMinutes).toBe(20);
    const dep = solve(freshSiteSetup({ allDependent: true }));
    expect(dep.chosenPlan?.recurringMinutes).toBe(55);
    expect(dep.chosenPlan?.deliveryMethod).toBe('snapshot');
  });

  it('different labels, order and IDs give the same results', () => {
    const res = solve(freshSiteSetup({ labels: ['Coral', 'Slate', 'Olive'], ids: ['g-17', 'g-03', 'g-88'], reverse: true }));
    expect(res.baselinePlan.recurringMinutes).toBe(210);
    expect(res.chosenPlan?.recurringMinutes).toBe(35);
    expect(res.chosenPlan?.modeByScope['g-88']).toBe('CHECK');
    expect(res.chosenPlan?.modeByScope['g-17']).toBe('SKIP');
  });

  it('recommends keeping the original routine when it is genuinely cheapest', () => {
    const res = solve(freshSiteSetup({ history: 400, check: 200, snapshot: 300 }));
    expect(res.chosenPlan?.recurringMinutes).toBe(210);
    expect(res.chosenPlan?.planKey).toBe(res.baselinePlan.planKey);
    expect(res.savingsVsBaseline).toBe(0);
  });

  it('baseline is strictly current work: no candidate step is counted in the original', () => {
    const cfg = buildRoutineFromSetup(freshSiteSetup());
    const compiled = compile(cfg, ordinary);
    if (!compiled.ok) throw new Error('compile');
    const baseSteps = choose(compiled.model).baselinePlan.retainedStepIds;
    for (const id of baseSteps) expect(cfg.steps.find((s) => s.id === id)?.isCurrent).toBe(true);
  });

  it('an unknown origin is the highest-value question; a genuine cost tie is explained, not hidden', () => {
    const cfg = buildRoutineFromSetup(freshSiteSetup({ jadeOrigin: 'UNKNOWN' }));
    const qs = prioritizeQuestions(cfg, ordinary);
    const jade = qs.find((q) => q.targetId === 'rule-date-jade')!;
    expect(jade.changesRequiredAction).toBe(true);
    expect(jade.branches.map((b) => b.minutes).sort()).toEqual([20, 35]);
    expect(qs[0]!.targetId).toBe('rule-date-jade');

    // With the check priced at 0 the two answers cost the same: the tie is explained and stays mandatory.
    const tie = prioritizeQuestions(buildRoutineFromSetup(freshSiteSetup({ jadeOrigin: 'UNKNOWN', check: 0 })), ordinary).find((q) => q.targetId === 'rule-date-jade')!;
    expect(tie.effortDeltaMinutes).toBe(0);
    expect(tie.mandatory).toBe(true);
    expect(tie.explanation).toMatch(/same/i);
  });
});
