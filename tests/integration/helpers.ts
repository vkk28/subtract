import { buildCommercialBundle } from '@subtract/fixtures';
import { buildCommercialReference } from '@subtract/fixtures/reference';
import type { TrustedContext } from '../../src/application/context.js';
import type { ServiceDependencies, TrialStore } from '../../src/application/ports.js';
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
  store: TrialStore;
  sampleStore: LocalTrialStore;
  jira: FakeJiraAdapter;
  confluence: FakeConfluenceAdapter;
  graph: FakeGraphAdapter;
  queue: LocalJobQueue;
  clock: FakeClock;
  deps: ServiceDependencies;
  service: SubtractService;
}

export async function createLiveHarness(opts?: { nowIso?: string; autoMigrate?: boolean; store?: TrialStore }): Promise<LiveHarness> {
  const store: TrialStore = opts?.store ?? new LocalTrialStore({ autoMigrate: opts?.autoMigrate ?? true });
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
  opts?: { withSnapshot?: boolean; withReference?: boolean },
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
  cfg.validationPlan={
    expectedPeriodKeys:bundle.periods.slice(0,6).map(p=>p.key), heldOutPeriodKeys:['2026-11-27'],
    recordedBy:coordinatorId, recordedAt:'2026-10-01T00:00:00Z',actionTypes:['blocked','moved'],
    recipients:['user-acct'],evidenceRequirements:'Confirm status and promised date',
    manualAlternative:{label:'Regional checks',minutesPerOccurrence:[85,85,85,310],recordedBy:coordinatorId,recordedAt:'2026-10-01T00:00:00Z'}
  };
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
    if (opts?.withReference !== false) {
      const ref = buildCommercialReference({ routineId, sealedBy: 'user-eval' });
      await h.store.saveReferenceSet(installationId, ref);
    }
  }
  return { config: cfg, actorMap };
}

/** Signs every required slot of a proposed trial as its required actor; returns the final revision. */
export async function signAllSlots(
  h: LiveHarness,
  reviewId: string,
  installationId: string,
  startRev: number,
  trial: { planHash: string; cycleKey: string; signatures: Array<{ role: string; scope?: string; requiredActorId: string }> },
): Promise<number> {
  let rev = startRev;
  for (const sig of trial.signatures) {
    const res = await h.service.signTrial(makeLiveCtx(installationId, sig.requiredActorId), {
      commandId: `sig-${sig.role}-${sig.scope ?? 'all'}-${rev}`,
      expectedRevision: rev,
      reviewId,
      mode: 'LIVE',
      role: sig.role,
      scope: sig.scope,
      planHash: trial.planHash,
      cycleKey: trial.cycleKey,
    });
    if (!res.ok) throw new Error(`sign failed: ${res.error.code} ${res.error.message}`);
    rev = res.data.revision;
  }
  return rev;
}

/** Proposes, signs and (optionally) stages + activates a one-cycle trial for 2026-12-04. */
export async function activateTrial(h: LiveHarness, reviewId: string, installationId = 'inst-1', coordinatorId = 'user-coord') {
  const coord = makeLiveCtx(installationId, coordinatorId);
  const prop = await h.service.proposeTrial(coord, { parallelRunId:await passValidation(h,reviewId,installationId,coordinatorId), commandId: `p-${reviewId}`, expectedRevision: (await h.store.getHead(installationId, reviewId))!.revision, reviewId, mode: 'LIVE', cycleKey: '2026-12-04' });
  if (!prop.ok || !prop.data.trial) throw new Error(`propose failed: ${prop.ok ? 'no trial' : prop.error.message}`);
  const planHash = prop.data.trial.planHash;
  const rev = await signAllSlots(h, reviewId, installationId, prop.data.revision, prop.data.trial);
  const st = await h.service.stageTrial(coord, { ...await stagePreview(h,reviewId,rev,planHash,installationId,coordinatorId), commandId: `st-${reviewId}`, expectedRevision: rev, reviewId, mode: 'LIVE', planHash });
  if (!st.ok || !('revision' in st.data)) throw new Error(`stage failed: ${st.ok ? '' : st.error.message}`);
  const act = await h.service.activateTrial(coord, { commandId: `act-${reviewId}`, expectedRevision: st.data.revision, reviewId, mode: 'LIVE', planHash });
  if (!act.ok) throw new Error(`activate failed: ${act.error.message}`);
  return { planHash, revision: act.data.revision, view: act.data };
}

export async function passValidation(h:LiveHarness,reviewId:string,installationId='inst-1',coordinatorId='user-coord'){
  const base={reviewId,mode:'LIVE'};
  const frozen=await h.service.rehearse(makeLiveCtx(installationId,coordinatorId),{...base,freezeRun:true});
  if(!frozen.ok || !frozen.data.frozenRunId) throw Error(frozen.ok?'Missing run':frozen.error.message);
  const runId=frozen.data.frozenRunId;
  const evaluator=makeLiveCtx(installationId,'user-eval');
  const entries=buildCommercialReference({routineId:reviewId,sealedBy:'user-eval'}).entries.slice(0,7);
  const seal=await h.service.sealReference(evaluator,{...base,commandId:'seal-'+reviewId,runId,entries});
  if(!seal.ok) throw Error(seal.error.message);
  const score=await h.service.evaluateRun(evaluator,{...base,commandId:'score-'+reviewId,runId,referenceSetId:seal.data.referenceSetId});
  if(!score.ok || !score.data.comparison.allOverallPass) throw Error(score.ok?JSON.stringify(score.data.comparison.periods.filter(p=>!p.overallPass)):score.error.message);
  return runId;
}
export async function stagePreview(h:LiveHarness,reviewId:string,expectedRevision:number,planHash:string,installationId='inst-1',coordinatorId='user-coord'){
  const result=await h.service.stageTrial(makeLiveCtx(installationId,coordinatorId),{commandId:'preview-'+reviewId,mode:'LIVE',reviewId,expectedRevision,planHash,previewOnly:true});
  if(!result.ok || !('preview' in result.data)) throw Error(result.ok?'No preview':result.error.message);
  return {previewId:result.data.previewId,reviewedEffectKeys:result.data.preview.map(p=>p.effectKey)};
}
