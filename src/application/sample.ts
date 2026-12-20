import { ENGINE_VERSION, type RoutineConfig, type SealedReferenceSet } from '@subtract/contracts';
import { choose, compile, digestCanonical } from '@subtract/engine';
import { buildCommercialBundle, buildHrBundle } from '@subtract/fixtures';
import type { RoutineHeadRow, RoutineVersionRow, SnapshotPayload, TrialStore } from './ports';

export const DEFAULT_SAMPLE_NOW_ISO = '2026-12-04T14:30:00Z'; // Friday week 8, after the 14:00 replies; the next cycle to trial is Dec 11
export const DEFAULT_HR_SAMPLE_NOW_ISO = '2026-11-09T10:00:00Z';

export const SAMPLE_COMMERCIAL_ROUTINE_ID = 'sample:routine:commercial-friday';
export const SAMPLE_HR_ROUTINE_ID = 'sample:routine:hr-onboarding';

/**
 * Evaluator-only sample sealed references, kept strictly separate from engine
 * planning/replay and only persisted into the reference_case store for scoring
 * frozen runs. Matches SUBTRACT_IMPLEMENTATION_PLAN.md §7.
 */
function buildSampleReference(scenarioKey: 'commercial' | 'hr', routineId: string): SealedReferenceSet {
  if (scenarioKey === 'hr') {
    return {
      id: 'sample:ref:hr-v1',
      routineId,
      sealedBy: 'sample:hr:evaluator',
      sealedAt: '2026-11-02T09:00:00Z',
      entries: [
        {
          periodKey: '2026-11-09',
          expectedByObligation: { 'unconfirmed-receipt': [] },
          adjudicatedBy: 'sample:hr:evaluator',
          adjudicatedAt: '2026-11-02T09:00:00Z',
        },
      ],
    };
  }
  const rows: Array<[string, string[], string[]]> = [
    ['2026-10-16', ['PROJ-101'], []],
    ['2026-10-23', ['PROJ-102', 'PROJ-105'], []],
    ['2026-10-30', [], []],
    ['2026-11-06', ['PROJ-103', 'PROJ-104'], []],
    ['2026-11-13', ['PROJ-105'], []],
    ['2026-11-20', ['PROJ-101'], []],
    ['2026-11-27', ['PROJ-102'], []],
    ['2026-12-04', ['PROJ-102'], ['PROJ-104']],
  ];
  return {
    id: 'sample:ref:commercial-v1',
    routineId,
    sealedBy: 'sample:actor:evaluator',
    sealedAt: '2026-10-09T12:00:00Z',
    entries: rows.map(([periodKey, blocked, moved]) => ({
      periodKey,
      expectedByObligation: { blocked, moved },
      adjudicatedBy: 'sample:actor:evaluator',
      adjudicatedAt: '2026-10-09T12:00:00Z',
    })),
  };
}

function initialPlanHash(config: RoutineConfig, period: { key: string; localDate: string; previousCutoff: string; cutoff: string; deliveryDeadline: string; isClose: boolean; zone: string }): string {
  const compiled = compile(config, period);
  if (!compiled.ok) return digestCanonical({ configHash: digestCanonical(config), engineVersion: ENGINE_VERSION });
  const res = choose(compiled.model, { maxAlternatives: 1 });
  return res.chosenPlan?.planHash ?? res.baselinePlan.planHash;
}

export async function ensureSampleRoutine(params: {
  store: TrialStore;
  namespace: string;
  scenarioKey: 'commercial' | 'hr';
  nowIso: string;
}): Promise<string> {
  const { store, namespace, scenarioKey, nowIso } = params;
  const routineId = scenarioKey === 'hr' ? SAMPLE_HR_ROUTINE_ID : SAMPLE_COMMERCIAL_ROUTINE_ID;
  const existing = await store.getHead(namespace, routineId);
  if (existing) return routineId;

  const bundle =
    scenarioKey === 'hr'
      ? buildHrBundle({ routineId })
      : buildCommercialBundle({ routineId, includeSampleDiscovery: true });

  const latestPeriod = bundle.periods[bundle.periods.length - 1]!;
  const planHash = initialPlanHash(bundle.config, latestPeriod);
  const configHash = digestCanonical(bundle.config);

  const head: RoutineHeadRow = {
    installationId: namespace,
    routineId,
    environment: 'SAMPLE',
    revision: 1,
    coordinatorId: bundle.config.coordinatorId,
    activeConfigVersion: 1,
    planHash,
    activeCycleId: null,
    state: 'DRAFT',
    controlData: null,
    expiresAt: null,
    nextDueAt: null,
    anchorKind: 'SAMPLE',
    anchorId: bundle.config.anchor?.id ?? routineId,
    retentionDays: bundle.config.retentionDays,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const version: RoutineVersionRow = {
    installationId: namespace,
    routineId,
    versionId: 1,
    configHash,
    schemaVersion: 1,
    config: bundle.config,
    createdBy: bundle.config.coordinatorId,
    createdAt: nowIso,
    reason: 'Initial isolated sample workspace seed',
  };

  await store.createRoutine(head, version);

  const snapshot: SnapshotPayload = {
    snapshotId: `sample:snap:${scenarioKey}:v1`,
    routineId,
    periodKey: latestPeriod.key,
    sourceRevision: 'sample-rev-1',
    accessScope: 'sample-all',
    completeness: 'COMPLETE',
    digest: digestCanonical({
      baseline: bundle.baseline,
      events: bundle.events.map((e) => e.id),
      periods: bundle.periods.map((p) => p.key),
    }),
    baseline: bundle.baseline,
    events: bundle.events,
    responses: bundle.responses,
    periods: bundle.periods,
    periodSpecs: bundle.periodSpecs,
    createdAt: nowIso,
  };
  await store.saveSnapshot(namespace, snapshot);

  for (const r of bundle.responses) {
    await store.saveResponse(namespace, routineId, r);
  }

  await store.saveReferenceSet(namespace, buildSampleReference(scenarioKey, routineId));

  return routineId;
}

export async function resetSampleWorkspace(params: {
  store: TrialStore;
  namespace: string;
  scenarioKey: 'commercial' | 'hr';
  nowIso: string;
}): Promise<string> {
  await params.store.purgeNamespace(params.namespace);
  return ensureSampleRoutine(params);
}
