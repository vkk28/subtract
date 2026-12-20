import { describe, expect, it } from 'vitest';
import { computeBreakEven, computeImpact } from '@subtract/engine';
import type { EffortEntry } from '@subtract/contracts';

const entry = (overrides: Partial<EffortEntry>): EffortEntry => ({
  id: 'e1',
  routineId: 'r1',
  cycleKey: '2026-11',
  sourceKey: 'src-1',
  actorId: 'u1',
  role: 'COORDINATOR',
  phase: 'RECURRING',
  category: 'OBSERVED',
  minutes: 60,
  evidenceQuality: 'SELF_REPORTED',
  note: '',
  recordedAt: '2026-11-27T17:00:00Z',
  ...overrides,
});

describe('Impact verification ledger formulas', () => {
  it('computes net time returned, increment over manual (including negative savings), and deduplicates sourceKey', () => {
    const res = computeImpact({
      originalCostMinutes: 1320,
      bestManualCostMinutes: 565,
      effortEntries: [
        entry({ id: 'b', sourceKey: 'base-1', phase: 'BASELINE_ESTIMATE', minutes: 1320, evidenceQuality: 'VERIFIED_WORKLOG' }),
        entry({ id: '1', sourceKey: 'wl-1', phase: 'SETUP', minutes: 120 }),
        entry({ id: '1-dup', sourceKey: 'wl-1', phase: 'SETUP', minutes: 120 }), // duplicate ignored
        entry({ id: '2', sourceKey: 'wl-2', phase: 'RECURRING', minutes: 490 }),
        entry({ id: '3', sourceKey: 'est-1', phase: 'RECURRING', category: 'ESTIMATED', minutes: 999 }), // kept separate from OBSERVED
      ],
      expectedCases: [{ subjectId: 'S1', action: 'moved' }, { subjectId: 'S2', action: 'blocked' }],
      predictedCases: [
        { subjectId: 'S1', action: 'moved', assigned: true, acknowledged: true, acknowledgedOnTime: true, contacted: true },
        { subjectId: 'S2', action: 'blocked', assigned: true, acknowledged: false, acknowledgedOnTime: false, contacted: false },
      ],
      evidenceComplete: true,
      completedComparableCycles: 1,
    });
    expect(res.allTrialCostMinutes).toBe(610); // 120 + 490 (deduped)
    expect(res.totalsByCategory.ESTIMATED).toBe(999);
    expect(res.totalsByCategory.OBSERVED).toBe(1930);
    expect(res.observedBaselineCostMinutes).toBe(1320);
    expect(res.rawNetTimeReturnedMinutes).toBe(710); // 1320 - 610
    expect(res.rawIncrementOverManualMinutes).toBe(-45); // 565 - 610 (setup erased advantage!)
    expect(res.verifiedSavingsWithheld).toBe(true);
    expect(res.verifiedNetTimeReturnedMinutes).toBeNull();
    expect(res.verifiedIncrementOverManualMinutes).toBeNull();
    expect(res.onTimeAcknowledgmentRate).toBe(0.5);
    expect(res.onTimeAcknowledgmentDisplay).toBe('1/2 (50%)');
    expect(res.requiredActionsFoundDisplay).toBe('2/2');
    expect(res.hasReleaseBlocker).toBe(false);
    expect(res.valueBasis).toBe('OBSERVED');
  });

  it('reports "Not applicable · 0 required" only for a confirmed empty reference and withholds on incomplete evidence or missed cases', () => {
    const zero = computeImpact({
      originalCostMinutes: 330,
      bestManualCostMinutes: 85,
      effortEntries: [],
      expectedCases: [],
      predictedCases: [],
      evidenceComplete: true,
    });
    expect(zero.onTimeAcknowledgmentRate).toBeNull();
    expect(zero.onTimeAcknowledgmentDisplay).toBe('Not applicable · 0 required');
    expect(zero.missedRequiredCases).toEqual([]);

    const incomplete = computeImpact({
      originalCostMinutes: 330,
      bestManualCostMinutes: 85,
      effortEntries: [entry({ evidenceQuality: 'UNCONFIRMED', minutes: 60 })],
      expectedCases: [{ subjectId: 'S1', action: 'moved' }],
      predictedCases: [],
      evidenceComplete: false,
    });
    expect(incomplete.verifiedSavingsWithheld).toBe(true);
    expect(incomplete.verifiedNetTimeReturnedMinutes).toBeNull();
    expect(incomplete.hasReleaseBlocker).toBe(true);
    expect(incomplete.missedRequiredCases).toEqual(['S1::moved']);
    expect(incomplete.resolutionSteps.length).toBe(incomplete.withheldReasons.length);
  });

  it('distinguishes a confirmed zero-minute entry from absent entries', () => {
    const absent = computeImpact({ originalCostMinutes: 330, bestManualCostMinutes: 85, effortEntries: [], expectedCases: [], predictedCases: [], evidenceComplete: true });
    expect(absent.observedTrialCostMinutes).toBeNull();
    expect(absent.rawNetTimeReturnedMinutes).toBeNull();
    const zero = computeImpact({
      originalCostMinutes: 330,
      bestManualCostMinutes: 85,
      effortEntries: [entry({ minutes: 0, sourceKey: 'zero' })],
      expectedCases: [],
      predictedCases: [],
      evidenceComplete: true,
    });
    expect(zero.observedTrialCostMinutes).toBe(0);
  });

  it('computes break-even with one-time costs, overhead, sensitivity and a no-break-even case', () => {
    const labels = ['Nov 6', 'Nov 13', 'Nov 20', 'Nov 27'];
    const manual = [85, 85, 85, 310];
    const targeted = [60, 60, 60, 310];
    const original = [330, 330, 330, 330];
    const ok = computeBreakEven({
      labels,
      targetedPerOccurrence: targeted,
      alternativePerOccurrence: manual,
      originalPerOccurrence: original,
      oneTimeSetupMinutes: 0,
      oneTimeValidationMinutes: 0,
      recurringOverheadMinutes: 0,
      missedCheckProbability: 0,
      recoveryMinutesPerMiss: 0,
    });
    expect(ok.netVsAlternative).toBe(75);
    expect(ok.netVsOriginal).toBe(830);
    expect(ok.breakEvenVsAlternative).toBe(1);

    // 90 minutes of incremental overhead relative to the manual method -> loses by 15.
    const withOverhead = computeBreakEven({
      labels,
      targetedPerOccurrence: targeted,
      alternativePerOccurrence: manual,
      originalPerOccurrence: original,
      oneTimeSetupMinutes: 90,
      oneTimeValidationMinutes: 0,
      recurringOverheadMinutes: 0,
      missedCheckProbability: 0,
      recoveryMinutesPerMiss: 0,
    });
    expect(withOverhead.netVsAlternative).toBe(-15);
    expect(withOverhead.breakEvenVsAlternative).toBeNull();
    expect(withOverhead.note).toMatch(/No break-even/);
  });
});

it('A06 withholds unmatched effort and a modeled manual comparison', () => {
  const impact=computeImpact({originalCostMinutes:300,bestManualCostMinutes:565,
    effortEntries:[entry({phase:'BASELINE_ESTIMATE',minutes:300,cycleKey:'2020',actorId:'a'}),entry({minutes:40,cycleKey:'2030',actorId:'b'})],
    expectedCases:[],predictedCases:[],completedComparableCycles:1,evidenceComplete:true});
  expect(impact.verifiedNetTimeReturnedMinutes).toBeNull();
  expect(impact.verifiedIncrementOverManualMinutes).toBeNull();
});
