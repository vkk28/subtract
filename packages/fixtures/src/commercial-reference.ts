import type { SealedReferenceSet } from '@subtract/contracts';

/**
 * Evaluator-only sealed reference from SUBTRACT_IMPLEMENTATION_PLAN.md §7.
 * NEVER import this module inside packages/engine or optimization/replay paths.
 */
export const COMMERCIAL_REFERENCE_RAW: ReadonlyArray<
  readonly [string, ReadonlyArray<string>, ReadonlyArray<string>]
> = [
  ['2026-10-16', ['PROJ-101'], []],
  ['2026-10-23', ['PROJ-102', 'PROJ-105'], []],
  ['2026-10-30', [], []],
  ['2026-11-06', ['PROJ-103', 'PROJ-104'], []],
  ['2026-11-13', ['PROJ-105'], []],
  ['2026-11-20', ['PROJ-101'], []],
  ['2026-11-27', ['PROJ-102'], []],
  ['2026-12-04', ['PROJ-102'], ['PROJ-104']],
];

export function buildCommercialReference(opts?: {
  routineId?: string;
  idMap?: Record<string, string>;
  sealedBy?: string;
  sealedAt?: string;
  overrideRaw?: ReadonlyArray<readonly [string, ReadonlyArray<string>, ReadonlyArray<string>]>;
}): SealedReferenceSet {
  const mapId = (id: string) => opts?.idMap?.[id] ?? id;
  const rows = opts?.overrideRaw ?? COMMERCIAL_REFERENCE_RAW;
  return {
    id: 'ref:commercial:sealed-v1',
    routineId: opts?.routineId ?? 'sample:routine:commercial-friday',
    sealedBy: opts?.sealedBy ?? 'sample:actor:evaluator',
    sealedAt: opts?.sealedAt ?? '2026-10-09T12:00:00Z',
    entries: rows.map(([friday, blocked, moved]) => ({
      periodKey: friday,
      expectedByObligation: {
        blocked: blocked.map(mapId),
        moved: moved.map(mapId),
      },
      adjudicatedBy: opts?.sealedBy ?? 'sample:actor:evaluator',
      adjudicatedAt: opts?.sealedAt ?? '2026-10-09T12:00:00Z',
    })),
  };
}
