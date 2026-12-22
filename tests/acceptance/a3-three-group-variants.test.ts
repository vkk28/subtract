import { describe, expect, it } from 'vitest';
import { buildSandboxBundle, choose, compile, price, replay } from '@subtract/engine';
import type { CustomSandboxRoutine } from '@subtract/contracts';

function baseThreeGroup(overrides?: Partial<CustomSandboxRoutine>): CustomSandboxRoutine {
  return {
    title: 'Three-group routine',
    description: 'Acceptance test',
    zone: 'UTC',
    dayOfWeek: 5,
    cutoff: '13:00',
    delivery: '17:00',
    closeRule: 'LAST_OCCURRENCE_OF_MONTH',
    explicitCloseDates: [],
    periodDates: ['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27'],
    outputLabel: 'Readiness brief',
    outputMinutes: 30,
    historyMinutes: 20,
    snapshotMinutes: 10,
    includeCloseControl: true,
    decisionKind: 'DATE_AND_STATUS',
    statusFieldLabel: 'Blocked',
    dateFieldLabel: 'Date changes',
    groups: [
      { id: 'moss', label: 'Moss', ownerName: 'Amira', packMinutes: 60, checkMinutes: 15, dateOrigin: 'INDEPENDENT', statusOrigin: 'INDEPENDENT', privateDateSource: false },
      { id: 'slate', label: 'Slate', ownerName: 'Devon', packMinutes: 60, checkMinutes: 15, dateOrigin: 'REQUIRES_STEP', statusOrigin: 'INDEPENDENT', privateDateSource: false },
      { id: 'coral', label: 'Coral', ownerName: 'Nadia', packMinutes: 60, checkMinutes: 15, dateOrigin: 'INDEPENDENT', statusOrigin: 'INDEPENDENT', privateDateSource: false },
    ],
    subjects: [
      { id: 'M-1', key: 'OPS-1', label: 'Kestrel', scopeId: 'moss', initialStatus: 'Open', initialDate: '2026-11-13' },
      { id: 'S-1', key: 'OPS-2', label: 'Alder', scopeId: 'slate', initialStatus: 'Open', initialDate: '2026-11-13' },
      { id: 'C-1', key: 'OPS-3', label: 'Bramble', scopeId: 'coral', initialStatus: 'Blocked', initialDate: '2026-11-20' },
    ],
    events: [{ subjectId: 'S-1', field: 'promised', oldValue: '2026-11-13', newValue: '2026-11-20', observableAt: '2026-11-06T12:00:00Z' }],
    replies: [{ periodDate: '2026-11-06', scopeId: 'slate', kind: 'ITEMS', subjectIds: ['S-1'], evidencePointer: 'Slate log' }],
    jiraDateDeliverableGroups: [],
    ...overrides,
  };
}

describe('A3 · Three-group variants and generalized routines', () => {
  it('computes 210 / 35 / 190 / 295 / 20 / 55 accurately', () => {
    const b = buildSandboxBundle(baseThreeGroup(), 'a3-base');
    const c = compile(b.config, b.periods[0]!);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    const r = choose(c.model);
    expect(r.baselinePlan.recurringMinutes).toBe(210);
    expect(r.chosenPlan?.recurringMinutes).toBe(35);

    const cal = price({ config: b.config, startDate: '2026-11-06', count: 4 });
    expect(cal.periods[3]!.proposedMinutes).toBe(190);
    expect(cal.proposedTotalMinutes).toBe(295);

    // All independent -> 20 min ordinary
    const indep = buildSandboxBundle(
      baseThreeGroup({
        groups: baseThreeGroup().groups.map((g) => ({ ...g, dateOrigin: 'INDEPENDENT' })),
      }),
      'a3-indep',
    );
    const ci = compile(indep.config, indep.periods[0]!);
    expect(ci.ok && choose(ci.model).chosenPlan?.recurringMinutes).toBe(20);

    // All dependent -> 55 min ordinary
    const allDep = buildSandboxBundle(
      baseThreeGroup({
        groups: baseThreeGroup().groups.map((g) => ({ ...g, dateOrigin: 'REQUIRES_STEP' })),
      }),
      'a3-dep',
    );
    const cd = compile(allDep.config, allDep.periods[0]!);
    expect(cd.ok && choose(cd.model).chosenPlan?.recurringMinutes).toBe(55);
  });

  it('handles renamed/reordered groups, non-date decision, 5th group, reversed change, quiet week, and no-reduction', () => {
    // Renamed, reordered, different dates
    const renamed = buildSandboxBundle(
      baseThreeGroup({
        periodDates: ['2026-10-02', '2026-10-09', '2026-10-16', '2026-10-23'],
        groups: [
          { id: 'zeta', label: 'Zeta', ownerName: 'Z', packMinutes: 60, checkMinutes: 15, dateOrigin: 'REQUIRES_STEP', statusOrigin: 'INDEPENDENT', privateDateSource: false },
          { id: 'alpha', label: 'Alpha', ownerName: 'A', packMinutes: 60, checkMinutes: 15, dateOrigin: 'INDEPENDENT', statusOrigin: 'INDEPENDENT', privateDateSource: false },
          { id: 'mid', label: 'Mid', ownerName: 'M', packMinutes: 60, checkMinutes: 15, dateOrigin: 'INDEPENDENT', statusOrigin: 'INDEPENDENT', privateDateSource: false },
        ],
        subjects: [],
        events: [],
        replies: [],
      }),
      'a3-renamed',
    );
    const cr = compile(renamed.config, renamed.periods[0]!);
    expect(cr.ok && choose(cr.model).chosenPlan?.recurringMinutes).toBe(35);

    // Non-date decision (STATUS_ONLY)
    const nonDate = buildSandboxBundle(
      baseThreeGroup({ decisionKind: 'STATUS_ONLY' }),
      'a3-status-only',
    );
    expect(nonDate.config.obligations.every((o) => o.kind !== 'CHANGED_IN_WINDOW')).toBe(true);
    const cn = compile(nonDate.config, nonDate.periods[0]!);
    // STATUS_ONLY can use the cheaper 10-min snapshot instead of 20-min changelog history
    expect(cn.ok && choose(cn.model).chosenPlan?.recurringMinutes).toBe(10);

    // 5th group present in config & model
    const five = buildSandboxBundle(
      baseThreeGroup({
        groups: ['g1', 'g2', 'g3', 'g4', 'g5'].map((id, i) => ({
          id,
          label: `Group ${i + 1}`,
          ownerName: `Owner ${i + 1}`,
          packMinutes: 40,
          checkMinutes: 10,
          dateOrigin: i === 4 ? 'REQUIRES_STEP' : 'INDEPENDENT',
          statusOrigin: 'INDEPENDENT',
          privateDateSource: false,
        })),
        subjects: [],
        events: [],
        replies: [],
      }),
      'a3-5',
    );
    expect(five.config.scopes).toHaveLength(5);
    const c5 = compile(five.config, five.periods[0]!);
    expect(c5.ok && choose(c5.model).chosenPlan?.modeByScope['g5']).toBe('CHECK');

    // Reversed change within same window nets back to original value (no false positive on quiet/reversed)
    const rev = buildSandboxBundle(
      baseThreeGroup({
        events: [
          { subjectId: 'S-1', field: 'promised', oldValue: '2026-11-13', newValue: '2026-11-20', observableAt: '2026-11-06T10:00:00Z' },
          { subjectId: 'S-1', field: 'promised', oldValue: '2026-11-20', newValue: '2026-11-13', observableAt: '2026-11-06T11:00:00Z' },
        ],
        replies: [{ periodDate: '2026-11-06', scopeId: 'slate', kind: 'NONE', subjectIds: [], evidencePointer: 'Verified net unchanged' }],
      }),
      'a3-rev',
    );
    const cv = compile(rev.config, rev.periods[0]!);
    expect(cv.ok).toBe(true);
    if (cv.ok) {
      const rp = replay(choose(cv.model).chosenPlan!, cv.model, rev.baseline, rev.events, rev.responses, [rev.periods[0]!]);
      expect(rp.periods[0]!.finalState['S-1']!.fields['promised']?.value).toBe('2026-11-13');
    }

    // Quiet week with no events
    const quiet = buildSandboxBundle(baseThreeGroup({ events: [], replies: [{ periodDate: '2026-11-06', scopeId: 'slate', kind: 'NONE', subjectIds: [], evidencePointer: 'Quiet' }] }), 'a3-quiet');
    const cq = compile(quiet.config, quiet.periods[0]!);
    expect(cq.ok).toBe(true);
    if (cq.ok) {
      const movedId = quiet.config.obligations.find((o) => o.kind === 'CHANGED_IN_WINDOW')!.id;
      const rp = replay(choose(cq.model).chosenPlan!, cq.model, quiet.baseline, [], quiet.responses, [quiet.periods[0]!]);
      expect(rp.periods[0]!.predictedByObligation[movedId] ?? []).toEqual([]);
    }

    // True no-reduction: Jira date deliverable on both groups forces FULL work (no savings)
    const noRed = buildSandboxBundle(
      baseThreeGroup({
        historyMinutes: null,
        snapshotMinutes: null,
        groups: [
          { id: 'a', label: 'A', ownerName: 'A', packMinutes: 15, checkMinutes: 20, dateOrigin: 'REQUIRES_STEP', statusOrigin: 'INDEPENDENT', privateDateSource: false },
          { id: 'b', label: 'B', ownerName: 'B', packMinutes: 15, checkMinutes: 20, dateOrigin: 'REQUIRES_STEP', statusOrigin: 'INDEPENDENT', privateDateSource: false },
        ],
        subjects: [],
        events: [],
        replies: [],
        jiraDateDeliverableGroups: ['a', 'b'],
      }),
      'a3-nored',
    );
    const cnr = compile(noRed.config, noRed.periods[0]!);
    expect(cnr.ok).toBe(true);
    if (cnr.ok) {
      const res = choose(cnr.model);
      expect(res.chosenPlan?.recurringMinutes).toBe(res.baselinePlan.recurringMinutes);
    }
  });
});
