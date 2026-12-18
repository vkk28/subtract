import type { SealedReferenceSet } from '@subtract/contracts';

/**
 * Evaluator-only sealed reference for the HR transfer case.
 * Both hires actually received equipment, so 0 hires should be unconfirmed when proof is preserved.
 */
export function buildHrReference(routineId = 'sample:routine:hr-onboarding'): SealedReferenceSet {
  return {
    id: 'ref:hr:sealed-v1',
    routineId,
    sealedBy: 'sample:hr:evaluator',
    sealedAt: '2026-11-02T09:00:00Z',
    entries: [
      {
        periodKey: '2026-11-09',
        expectedByObligation: {
          'unconfirmed-receipt': [],
        },
        adjudicatedBy: 'sample:hr:evaluator',
        adjudicatedAt: '2026-11-02T09:00:00Z',
      },
    ],
  };
}
