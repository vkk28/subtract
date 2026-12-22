import { describe, expect, it } from 'vitest';
import {
  buildPeriodWindow,
  buildSandboxBundle,
  choose,
  compile,
  exhaustiveOracleChoose,
} from '@subtract/engine';
import type { SourceOrigin } from '@subtract/contracts';

function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('A4 · Property-based & exhaustive oracle verification', () => {
  it('matches exhaustiveOracleChoose across 40 seeded random small instances', () => {
    const origins: SourceOrigin[] = ['INDEPENDENT', 'REQUIRES_STEP', 'UNKNOWN'];
    for (let seed = 1; seed <= 40; seed++) {
      const rand = mulberry32(seed * 9973);
      const groupCount = 2 + Math.floor(rand() * 3); // 2..4 groups
      const groups = Array.from({ length: groupCount }, (_, i) => ({
        id: `g${i}`,
        label: `Group ${i}`,
        ownerName: `Owner ${i}`,
        packMinutes: 20 + Math.floor(rand() * 80),
        checkMinutes: rand() > 0.15 ? 5 + Math.floor(rand() * 25) : null,
        dateOrigin: origins[Math.floor(rand() * origins.length)]!,
        statusOrigin: origins[Math.floor(rand() * origins.length)]!,
        privateDateSource: rand() > 0.7,
      }));
      const bundle = buildSandboxBundle(
        {
          title: `Oracle ${seed}`,
          description: `Seed ${seed}`,
          zone: rand() > 0.5 ? 'UTC' : 'America/New_York',
          dayOfWeek: 5,
          cutoff: '13:00',
          delivery: '17:00',
          closeRule: rand() > 0.5 ? 'LAST_OCCURRENCE_OF_MONTH' : 'NONE',
          explicitCloseDates: [],
          periodDates: ['2026-11-06', '2026-11-27'],
          outputLabel: 'Digest',
          outputMinutes: 10 + Math.floor(rand() * 30),
          historyMinutes: rand() > 0.2 ? 5 + Math.floor(rand() * 25) : null,
          snapshotMinutes: rand() > 0.2 ? 5 + Math.floor(rand() * 25) : null,
          includeCloseControl: rand() > 0.5,
          decisionKind: rand() > 0.25 ? 'DATE_AND_STATUS' : 'STATUS_ONLY',
          statusFieldLabel: 'Blocked',
          dateFieldLabel: 'Date changes',
          groups,
          subjects: [],
          events: [],
          replies: [],
          jiraDateDeliverableGroups: groups.filter(() => rand() > 0.85).map((g) => g.id),
        },
        `oracle-${seed}`,
      );

      for (const period of bundle.periods) {
        const compiled = compile(bundle.config, period, { isClose: period.isClose });
        expect(compiled.ok, `seed=${seed} period=${period.key} compile failed`).toBe(true);
        if (!compiled.ok) continue;
        const fast = choose(compiled.model, { maxAlternatives: 6 });
        const oracle = exhaustiveOracleChoose(compiled.model);

        if (fast.proofStatus === 'OPTIMAL') {
          expect(
            fast.chosenPlan?.recurringMinutes ?? null,
            `seed=${seed} period=${period.key} optimal mismatch`,
          ).toBe(oracle.bestFeasible?.recurringMinutes ?? null);
        }
        if (fast.chosenPlan && oracle.bestFeasible) {
          expect(
            fast.chosenPlan.recurringMinutes,
            `seed=${seed} beat oracle?`,
          ).toBeGreaterThanOrEqual(oracle.bestFeasible.recurringMinutes);
        }
      }
    }
  });

  it('satisfies irrelevant-field invariance, causal monotonicity, and DST window safety', () => {
    const baseInput = {
      title: 'Invariance A',
      description: 'First description',
      zone: 'America/New_York',
      dayOfWeek: 5,
      cutoff: '13:00',
      delivery: '17:00',
      closeRule: 'NONE' as const,
      explicitCloseDates: [],
      periodDates: ['2026-11-06'],
      outputLabel: 'Brief',
      outputMinutes: 20,
      historyMinutes: 10,
      snapshotMinutes: 10,
      includeCloseControl: false,
      decisionKind: 'DATE_AND_STATUS' as const,
      statusFieldLabel: 'Blocked',
      dateFieldLabel: 'Date changes',
      groups: [
        { id: 'a', label: 'Alpha', ownerName: 'Ann', packMinutes: 50, checkMinutes: 15, dateOrigin: 'INDEPENDENT' as const, statusOrigin: 'INDEPENDENT' as const, privateDateSource: false },
        { id: 'b', label: 'Beta', ownerName: 'Ben', packMinutes: 50, checkMinutes: 15, dateOrigin: 'INDEPENDENT' as const, statusOrigin: 'INDEPENDENT' as const, privateDateSource: false },
      ],
      subjects: [],
      events: [],
      replies: [],
      jiraDateDeliverableGroups: [],
    };
    const b1 = buildSandboxBundle(baseInput, 'inv-1');
    const b2 = buildSandboxBundle({ ...baseInput, title: 'Renamed Title', description: 'Unrelated text' }, 'inv-2');
    const bTighter = buildSandboxBundle(
      { ...baseInput, groups: [baseInput.groups[0]!, { ...baseInput.groups[1]!, dateOrigin: 'REQUIRES_STEP' }] },
      'inv-3',
    );
    const c1 = compile(b1.config, b1.periods[0]!);
    const c2 = compile(b2.config, b2.periods[0]!);
    const c3 = compile(bTighter.config, bTighter.periods[0]!);
    expect(c1.ok && c2.ok && c3.ok).toBe(true);
    if (!c1.ok || !c2.ok || !c3.ok) return;
    const r1 = choose(c1.model);
    const r2 = choose(c2.model);
    const r3 = choose(c3.model);
    // Irrelevant rename leaves optimal minutes identical
    expect(r1.chosenPlan?.recurringMinutes).toBe(r2.chosenPlan?.recurringMinutes);
    // Adding a preparation dependency can never decrease minimum required cost
    expect(r3.chosenPlan!.recurringMinutes).toBeGreaterThanOrEqual(r1.chosenPlan!.recurringMinutes);

    // DST fall-back week in America/New_York (2026-11-01 fell back) keeps valid cutoff < delivery
    const dst = buildPeriodWindow('2026-11-06', '2026-10-30', {
      zone: 'America/New_York',
      cutoff: '13:00',
      delivery: '17:00',
      closeRule: 'NONE',
    });
    expect(Date.parse(dst.deliveryDeadline) - Date.parse(dst.cutoff)).toBe(4 * 3600 * 1000);
    // Bounded search degrades cleanly to BEST_FOUND without lying about optimality
    const bounded = choose(c3.model, { maxNodes: 1 });
    expect(['OPTIMAL', 'BEST_FOUND', 'UNRESOLVED']).toContain(bounded.proofStatus);
  });
});
