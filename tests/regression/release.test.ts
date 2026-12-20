import { expect, it } from 'vitest';
import { buildCommercialReference } from '@subtract/fixtures/reference';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from '../integration/helpers';

const actor = (name: string) => makeLiveCtx('inst-1', 'user-' + name);
const base = { reviewId: 'release', mode: 'LIVE', expectedRevision: 1, commandId: 'release-1' };
async function fixture() {
  const h = await createLiveHarness({ nowIso: '2026-12-04T14:30:00Z' });
  await seedLiveRoutine(h, base.reviewId, 'inst-1', 'user-coord', { withReference: false });
  return h;
}
it('A01 a complete capture without independent validation stays parallel and FULL', async () => {
  const h = await fixture();
  const r = await h.service.proposeTrial(actor('coord'), { ...base, cycleKey: '2026-12-11' });
  expect(r.ok && r.data.state).toBe('PARALLEL');
  expect(r.ok && r.data.trial?.parallelPassed).toBe(false);
  expect(r.ok && r.data.instructions.north).toMatchObject({ mode: 'FULL', verified: false });
});
it('A02 hides predictions in the entire evaluator response and rejects orphan seals', async () => {
  const h = await fixture();
  const r = await h.service.openReview(actor('eval'),base);
  expect(r.ok).toBe(true);
  expect(JSON.stringify(r).includes('predictedByObligation')).toBe(false);
  expect((await h.service.sealReference(actor('eval'), {...base,runId:'orphan',entries:buildCommercialReference().entries})).ok).toBe(false);
});
it('A03 rejects close downgrades and contradictory cycle dates', async () => {
  const h = await fixture();
  for (const extra of [{isClose:false},{startDate:'2026-12-11'}]) {
    expect((await h.service.proposeTrial(actor('coord'), { ...base, cycleKey: '2026-12-25', ...extra })).ok).toBe(false);
  }
  const r = await h.service.proposeTrial(actor('coord'), { ...base, cycleKey: '2026-12-25' });
  expect(r.ok && r.data.trial?.planMinutes).toBe(310);
});
it('A04 uses the scheduled Friday from Wednesday, even before the first snapshot', async () => {
  const h = await createLiveHarness({ nowIso:'2026-12-02T18:00:00Z' });
  await seedLiveRoutine(h,'release','inst-1','user-coord',{withSnapshot:false});
  const v=await h.service.openReview(actor('coord'),base);
  expect(v.ok && v.data.periods[0]?.localDate).toBe('2026-12-04');
});
it('A05 rejects completion of an unexecuted parallel cycle',async()=>{
  const h=await fixture();
  const r=await h.service.proposeTrial(actor('coord'),{...base,cycleKey:'2026-12-11',startInParallel:true});
  if(!r.ok) throw Error(r.error.message);
  expect((await h.service.closeTrial(actor('coord'),{...base,commandId:'close',expectedRevision:r.data.revision,disposition:'COMPLETED'})).ok).toBe(false);
});
it('A07 charges one shared slide once and blocks partial confirmation',async()=>{
  const h=await fixture();
  await seedLiveRoutine(h,'other','inst-1');
  const stepId='step-orig-slide';
  const p=await h.service.proposeSharedLink(actor('coord'),{...base,stepId,withRoutineId:'other',withStepId:stepId});
  if(!p.ok) throw Error(p.error.message);
  for(const reviewId of ['release','other']){
    const c=await h.service.confirmSharedLink(actor('exec'),{...base,reviewId,stepId,taskKey:p.data.taskKey,decision:'CONFIRM'});
    if(!c.ok) throw Error(c.error.message);
    const r=await h.service.getRetirementReport(actor('coord'),{...base,stepId});
    if(!r.ok) throw Error(r.error.message);
    expect(r.data.canRetireEverywhere).toBe(reviewId==='other');
    if(reviewId==='other')expect(r.data.totalSavingsMinutes).toBe(525);
  }
});
it('A08 removes unassigned records from serialized producer responses',async()=>{
  const h=await fixture();
  const v=await h.service.openReview(actor('west'),base);
  if(!v.ok) throw Error(v.error.message);
  expect(v.data.config.subjects.every(s=>s.scope==='west')).toBe(true);
  expect(JSON.stringify(v).includes('PROJ-101')).toBe(false);
});

it('A02 freezes the actual close strategy, rejects incomplete seals, cross-review reuse and rescoring',async()=>{
  const h=await fixture();
  const r=await h.service.rehearse(actor('coord'),{...base,freezeRun:true});
  if(!r.ok||!r.data.frozenRunId)throw Error('No freeze');
  const runId=r.data.frozenRunId;
  expect(r.data.runs[0]?.runId).toBe(runId);
  const stored=await h.store.getRun('inst-1',runId);
  const periods=stored!.replayResult.periods;
  expect(periods.find(p=>p.periodKey==='2026-10-30')?.planKey).not.toBe(periods[0]?.planKey);
  const entries=buildCommercialReference().entries.slice(0,7);
  const seal=(rows:typeof entries)=>h.service.sealReference(actor('eval'),{...base,runId,entries:rows});
  expect((await seal(entries.slice(1))).ok).toBe(false);
  expect((await seal([...entries,entries[0]!])).ok).toBe(false);
  expect((await seal(entries)).ok).toBe(true);
  expect((await seal(entries)).ok).toBe(false);
  const score=()=>h.service.evaluateRun(actor('eval'),{...base,runId});
  expect((await score()).ok).toBe(true);
  expect((await score()).ok).toBe(false);
  await seedLiveRoutine(h,'foreign','inst-1');
  expect((await h.service.proposeTrial(actor('coord'),{...base,reviewId:'foreign',cycleKey:'2026-12-11',parallelRunId:runId})).ok).toBe(false);
});
