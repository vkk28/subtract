import type { TrialControlData, PeriodWindow, RoutineConfig, SealedReferenceSet } from '@subtract/contracts';
import { addDaysLocal, applicableRequirementKey, buildPeriodWindow, localDateInZone, resolveOccurrenceDate } from '@subtract/engine';
import { digestCanonical } from './hashing';
import type { WorkSource, RunRecord, SnapshotPayload, TrialStore } from './ports';
import { AppError } from './errors';

export function scheduledWindow(config: RoutineConfig, date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || resolveOccurrenceDate(date,config.dayOfWeek)!==date) {
    throw new AppError('VALIDATION_ERROR','Select a scheduled occurrence.',{retryable:false});
  }
  return buildPeriodWindow(date,addDaysLocal(date,-7),config);
}

export function upcoming(config: RoutineConfig, now: string) {
  const date=resolveOccurrenceDate(localDateInZone(now,config.zone),config.dayOfWeek);
  const period=scheduledWindow(config,date);
  return Date.parse(now)>=Date.parse(period.cutoff) ? scheduledWindow(config,addDaysLocal(date,7)) : period;
}
export function sameSet(actual:string[], expected:string[]) {
  return actual.length===expected.length && new Set(actual).size===actual.length && [...actual].sort().every((v,i)=>v===[...expected].sort()[i]);
}
export const sealId = (runId:string) => 'seal-'+runId;
export function expectedDates(config:RoutineConfig){
  const p=config.validationPlan;
  return p ? [...p.expectedPeriodKeys,...p.heldOutPeriodKeys] : [];
}

export function validateAnswers(config:RoutineConfig, run:RunRecord, entries:SealedReferenceSet['entries']) {
  const obligations=config.obligations.filter(o=>o.includeInListComparison).map(o=>o.id);
  const keys=run.replayResult.periods.map(p=>p.periodKey);
  const invalid=entries.some(e=>{
    const population=new Set(run.population?.[e.periodKey] ?? []);
    return !sameSet(Object.keys(e.expectedByObligation),obligations) ||
      Object.values(e.expectedByObligation).some(ids=>new Set(ids).size!==ids.length || ids.some(id=>!population.has(id)));
  });
  if(!obligations.length || !keys.length || !sameSet(entries.map(e=>e.periodKey),keys) || invalid)
    throw new AppError('VALIDATION_ERROR','Give one explicit answer for each frozen period and obligation, using only its cases.',{retryable:false});
}

export function currentEvidence(snapshot:SnapshotPayload|undefined, now:string){
  if(!snapshot || snapshot.completeness!=='COMPLETE' || snapshot.periodSpecs.some(p=>p.completeness!=='COMPLETE'||!p.populationConfirmed)) return false;
  const age=Date.parse(now)-Date.parse(snapshot.createdAt);
  return age>=0 && age<=8*86400000;
}

export async function eligibleRun(store:TrialStore, tenant:string, config:RoutineConfig, runId:string|undefined, target:PeriodWindow, planKey:string, now:string, engineVersion:string, activePlanHash?:string) {
  if (!runId || runId.startsWith("outcome-") || !config.fieldMap.confirmed || config.discoveryLinks.some(l=>l.status==='SUGGESTED') ||
    config.confluenceBindings.some(b=>b.status==='NEEDS_REVIEW') || config.concerns.some(c=>c.status==='OPEN')) return false;
  const run=await store.getRun(tenant,runId);
  if(!run || !run.frozen || run.hypothetical || !run.independent || !run.comparison?.allOverallPass ||
    run.routineId!==config.id || run.installationId!==tenant || run.routineVersion!==config.version ||
    run.policyHash!==digestCanonical(config) || run.engineVersion!==engineVersion || run.referenceSetId!==sealId(runId)) return false;
  const shared = (await store.listSharedTasks(tenant)).filter(r=>r.routineId===config.id && (r.kind??'SHARED')==='SHARED');
  // Per-review authorization cannot atomically retire a shared input in another review.
  if(shared.some(r=>config.steps.some(s=>s.id===r.stepId && s.isCurrent) &&
    (run.planResult.chosenPlan?.planKey!==planKey || !run.planResult.chosenPlan.retainedStepIds.includes(r.stepId)))) return false;
  const snapshots=await store.listSnapshots(tenant,config.id);
  const snapshot=snapshots[0];
  if(!snapshot || !currentEvidence(snapshot,now)) return false;
  if(snapshot.digest!==run.snapshotDigest){
    const continuation=snapshot.activeStudy;
    if(!activePlanHash || !continuation || continuation.planHash!==activePlanHash ||
      continuation.runId!==runId || continuation.configHash!==run.policyHash || continuation.cycleKey!==target.key ||
      !currentEvidence(snapshots.find(s=>s.digest===run.snapshotDigest),now)) return false;
  }
  const ref=await store.getReferenceSet(tenant,sealId(runId));
  if(!ref || ref.routineId!==config.id || ref.sealedBy!==run.evaluatedBy || ref.sealedBy===run.createdBy) return false;
  const expected=applicableRequirementKey(config,target);
  return run.replayResult.periods.every(p=>p.localDate<target.localDate) &&
    run.replayResult.periods.some(p=>p.isClose===target.isClose && p.planKey===planKey &&
      p.evidenceComplete && p.coverageSatisfied && applicableRequirementKey(config,p)===expected &&
      Date.parse(target.cutoff)-Date.parse(scheduledWindow(config,p.localDate).cutoff)<=35*86400000);
}

/** Scoped revocations may preserve the original agreement for unaffected groups. */
export async function authorityCurrent(store:TrialStore,tenant:string,config:RoutineConfig,trial:TrialControlData,now:string,engineVersion:string) {
  const signed=(await store.getVersion(tenant,config.id,trial.routineVersion))?.config;
  if(!signed) return false;
  const sourceRules=config.sourceRules.map(rule=>{
    const original=signed.sourceRules.find(s=>s.id===rule.id && s.scope===rule.scope);
    const revoked=trial.recoveryLog.some(r=>r.scope===rule.scope && r.fact==='INSTRUCTION_REVOKED' && r.reason==='Replacement source reopened');
    if(!original || !revoked || !trial.instructionsRevokedScopes.includes(rule.scope)) return rule;
    return {...rule,origin:original.origin,confirmed:original.confirmed,confirmedAt:original.confirmedAt,confirmedBy:original.confirmedBy};
  });
  if(digestCanonical({...config,sourceRules,version:signed.version,concerns:signed.concerns})!==digestCanonical(signed)) return false;
  if(config.concerns.some(c=>c.status==='OPEN' && (!c.scope || !trial.instructionsRevokedScopes.includes(c.scope)))) return false;
  // Cross-routine stale authority check: if a confirmed shared step is marked failed or dismissed
  // in another routine's active state, prevent stale reliance in this routine.
  const allShared = (await store.listSharedTasks(tenant)).filter(r => (r.kind ?? 'SHARED') === 'SHARED');
  const myShared = allShared.filter(r => r.routineId === config.id && r.status === 'CONFIRMED');
  for (const mine of myShared) {
    const peers = allShared.filter(r => r.taskKey === mine.taskKey && r.routineId !== config.id);
    for (const peer of peers) {
      if (peer.status === 'DISMISSED') return false;
      const peerHead = await store.getHead(tenant, peer.routineId);
      if (peerHead?.controlData?.failedStepIds.includes(peer.stepId)) return false;
    }
  }
  return eligibleRun(store,tenant,signed,trial.parallelRunId,trial.periodWindow,trial.planKey,now,engineVersion,trial.planHash);
}

export async function visiblePopulation(source:WorkSource, config:RoutineConfig, actorId:string) {
  const ids=config.subjects.filter(s=>s.metadata.projectKey).map(s=>s.id);
  for(let i=0;i<ids.length;i+=100){
    const batch=ids.slice(i,i+100);
    const missing=new Set(batch);
    const seen=new Set<string>();
    let next:string|null=null;
    do {
      const page=await source.searchIssuesPage({actorId,projectKeys:config.sourceProjectKeys,explicitIssueIds:batch,fields:[],nextPageToken:next,maxResults:100});
      for(const issue of page.issues) if(!issue.restricted && config.sourceProjectKeys.includes(issue.projectKey)) missing.delete(issue.id);
      next=page.nextPageToken;
      if(next && seen.has(next)) return false;
      if(next) seen.add(next);
    } while(next && missing.size);
    if(missing.size) return false;
  }
  return true;
}
