import { buildCommercialBundle } from '@subtract/fixtures';
import { buildCommercialReference } from '@subtract/fixtures/reference';
import type { TrustedContext } from '../../src/application/context.js';
import type { ServiceDependencies } from '../../src/application/ports.js';
import { SubtractService } from '../../src/application/service.js';
import { digestCanonical } from '../../src/application/hashing.js';
import {
  FakeClock,
  FakeConfluenceAdapter,
  FakeGraphAdapter,
  FakeJiraAdapter,
  LocalJobQueue,
  LocalTrialStore,
} from '../../src/adapters/local/index.js';

export interface LiveHarness {
  store: LocalTrialStore;
  sampleStore: LocalTrialStore;
  jira: FakeJiraAdapter;
  confluence: FakeConfluenceAdapter;
  graph: FakeGraphAdapter;
  queue: LocalJobQueue;
  clock: FakeClock;
  deps: ServiceDependencies;
  service: SubtractService;
}

export async function createLiveHarness(opts?: { nowIso?: string; autoMigrate?: boolean }): Promise<LiveHarness> {
  const store = new LocalTrialStore({ autoMigrate: opts?.autoMigrate ?? true });
  const sampleStore = new LocalTrialStore({ autoMigrate: true });
  const jira = new FakeJiraAdapter();
  const confluence = new FakeConfluenceAdapter();
  const graph = new FakeGraphAdapter();
  const queue = new LocalJobQueue();
  const clock = new FakeClock(opts?.nowIso ?? '2026-12-04T11:30:00Z');
  const deps: ServiceDependencies = {
    store,
    sampleStore,
    workSource: jira,
    workWriter: jira,
    pageSource: confluence,
    graphDiscovery: graph,
    queue,
    clock,
  };
  const service = new SubtractService(deps);
  return { store, sampleStore, jira, confluence, graph, queue, clock, deps, service };
}

export function makeLiveCtx(installationId: string, actorId: string | null, isAuthenticated = Boolean(actorId)): TrustedContext {
  return {
    installationId,
    cloudId: `cloud-${installationId}`,
    actorId,
    isAuthenticated,
    environment: 'LIVE',
    siteUrl: 'https://example-dev.atlassian.net',
    isForgeHosted: true,
    capabilities: {
      confluenceConnected: true,
      graphEnabled: true,
      rovoEnabled: true,
      jiraWriteEnabled: true,
    },
  };
}

export async function seedLiveRoutine(
  h: LiveHarness,
  routineId: string,
  installationId: string,
  coordinatorId = 'user-coord',
  opts?: { withSnapshot?: boolean },
) {
  const actorMap: Record<string, string> = {
    'sample:actor:coord-ops': coordinatorId,
    'sample:actor:coord-exec': 'user-exec',
    'sample:actor:lead-north': 'user-north',
    'sample:actor:lead-south': 'user-south',
    'sample:actor:lead-east': 'user-east',
    'sample:actor:lead-west': 'user-west',
    'sample:actor:lead-central': 'user-central',
    'sample:actor:acct-lead': 'user-acct',
    'sample:actor:finance-lead': 'user-finance',
    'sample:actor:ops-backup': 'user-backup',
    'sample:actor:evaluator': 'user-eval',
    'sample:actor:viewer-restricted': 'user-viewer',
  };
  const mapA = (id: string) => actorMap[id] ?? id;

  const bundle = buildCommercialBundle({ routineId });
  const rawJson = JSON.stringify(bundle.config).replace(/sample:actor:[a-z-]+/g, (m) => mapA(m));
  const cfg = JSON.parse(rawJson) as typeof bundle.config;
  cfg.id = routineId;
  cfg.sourceProjectKeys = ['OPS'];
  cfg.sourceProjectIds = ['10000'];
  cfg.targetProjectKey = 'OPS';
  cfg.targetIssueTypeId = '10001';
  cfg.anchor = { kind: 'JIRA_PROJECT', id: 'OPS', key: 'OPS', title: 'Operations Sandbox' };
  cfg.requirements = cfg.requirements.map((r) => ({ ...r, sourceRef: r.sourceRef ? 'page-finance-200' : undefined }));

  const ctx = makeLiveCtx(installationId, coordinatorId);
  const res = await h.service.createRoutine(ctx, { commandId: `create-${routineId}`, mode: 'LIVE', config: cfg });
  if (!res.ok) throw new Error(`seedLiveRoutine failed: ${res.error.code} ${res.error.message}`);

  if (opts?.withSnapshot !== false) {
    const responses = bundle.responses.map((r) => ({
      ...r,
      expectedRespondent: mapA(r.expectedRespondent),
      submittedBy: r.submittedBy ? mapA(r.submittedBy) : null,
      isFixtureDefault: false,
    }));
    await h.store.saveSnapshot(installationId, {
      snapshotId: `snap-${routineId}`,
      routineId,
      periodKey: bundle.periods[bundle.periods.length - 1]!.key,
      sourceRevision: 'rev-1',
      accessScope: coordinatorId,
      completeness: 'COMPLETE',
      digest: digestCanonical(bundle.events.map((e) => e.id)),
      baseline: bundle.baseline,
      events: bundle.events,
      responses,
      periods: bundle.periods,
      periodSpecs: bundle.periodSpecs,
      createdAt: h.clock.now(),
    });
    for (const r of responses) {
      await h.store.saveResponse(installationId, routineId, r);
    }
    const ref = buildCommercialReference({ routineId, sealedBy: 'user-eval' });
    await h.store.saveReferenceSet(installationId, ref);
  }
  return { config: cfg, actorMap };
}
