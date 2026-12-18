import { describe, expect, it } from 'vitest';
import { computeImpact } from '@subtract/engine';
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
    });

    expect(res.allTrialCostMinutes).toBe(610); // 120 + 490 (deduped)
    expect(res.totalsByCategory.ESTIMATED).toBe(999);
    expect(res.totalsByCategory.OBSERVED).toBe(610);
    expect(res.rawNetTimeReturnedMinutes).toBe(710); // 1320 - 610
    expect(res.rawIncrementOverManualMinutes).toBe(-45); // 565 - 610 (setup erased advantage!)
    expect(res.verifiedSavingsWithheld).toBe(false);
    expect(res.verifiedIncrementOverManualMinutes).toBe(-45);
    expect(res.onTimeAcknowledgmentRate).toBe(0.5);
    expect(res.onTimeAcknowledgmentDisplay).toBe('1/2 (50%)');
    expect(res.hasReleaseBlocker).toBe(false);
  });

  it('reports N/A when denominator is zero and withholds verified savings on incomplete evidence or missed cases', () => {
    const zero = computeImpact({
      originalCostMinutes: 330,
      bestManualCostMinutes: 85,
      effortEntries: [],
      expectedCases: [],
      predictedCases: [],
      evidenceComplete: true,
    });
    expect(zero.onTimeAcknowledgmentRate).toBeNull();
    expect(zero.onTimeAcknowledgmentDisplay).toMatch(/not applicable/i);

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
  });
});
