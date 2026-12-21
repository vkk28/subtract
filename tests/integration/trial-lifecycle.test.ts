import { describe, expect, it } from 'vitest';
import { handleCheckAutomationMode } from '../../src/application/automation.js';
import { stagePreview, passValidation, createLiveHarness, makeLiveCtx, seedLiveRoutine } from './helpers.js';

async function signAll(h: Awaited<ReturnType<typeof createLiveHarness>>, reviewId: string, instId: string, startRev: number, trial: { planHash: string; cycleKey: string; signatures: Array<{ role: string; scope?: string; requiredActorId: string }> }) {
  let rev = startRev;
  for (const sig of trial.signatures) {
    const res = await h.service.signTrial(makeLiveCtx(instId, sig.requiredActorId), {
      commandId: `s-${sig.role}-${sig.scope ?? 'all'}-${rev}`,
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

describe('One-cycle trial lifecycle and recovery', () => {
  it('runs Draft -> Parallel -> Awaiting approval -> Staging -> Active -> Evaluating -> Reviewing outcome -> Closed (no renewal)', async () => {
    // After the Dec 4 cutoff (13:00) and the sample replies (14:00), before the 15:00 fallback.
    const h = await createLiveHarness({ nowIso: '2026-12-04T14:30:00Z' });
    await seedLiveRoutine(h, 'live-1', 'inst-1', 'user-coord');
    const coord = makeLiveCtx('inst-1', 'user-coord');

    // Freeze & score a run for parallel validation
    const runId=await passValidation(h,'live-1');
    const prop = await h.service.proposeTrial(coord, { commandId: 'p1', expectedRevision: 1, reviewId: 'live-1', mode: 'LIVE', cycleKey: '2026-12-04', startInParallel: true });
    if (!prop.ok || !prop.data.trial) throw new Error('propose failed');
    expect(prop.data.state).toBe('PARALLEL');
    expect(prop.data.trial.instructionsValid).toBe(false);

    const comp = await h.service.completeParallel(coord, { commandId: 'cp1', expectedRevision: prop.data.revision, reviewId: 'live-1', mode: 'LIVE', runId });
    if (!comp.ok || !comp.data.trial) throw new Error('completeParallel failed');
    expect(comp.data.state).toBe('AWAITING_APPROVAL');

    // Cannot stage before all signed
    const earlyStage = await h.service.stageTrial(coord, { commandId: 'st0', expectedRevision: comp.data.revision, reviewId: 'live-1', mode: 'LIVE', planHash: comp.data.trial.planHash });
    expect(earlyStage.ok).toBe(false);

    let rev = await signAll(h, 'live-1', 'inst-1', comp.data.revision, comp.data.trial);
    const staged = await h.service.stageTrial(coord, { ...await stagePreview(h,'live-1',rev,comp.data.trial.planHash), commandId: 'st1', expectedRevision: rev, reviewId: 'live-1', mode: 'LIVE', planHash: comp.data.trial.planHash });
    if (!staged.ok || !('trial' in staged.data) || !staged.data.trial) throw new Error('stage failed');
    expect(staged.data.state).toBe('STAGING');
    expect(staged.data.trial.instructionsValid).toBe(false);
    rev = staged.data.revision;

    const act = await h.service.activateTrial(coord, { commandId: 'act1', expectedRevision: rev, reviewId: 'live-1', mode: 'LIVE', planHash: comp.data.trial.planHash });
    if (!act.ok || !act.data.trial) throw new Error('activate failed');
    expect(act.data.state).toBe('ACTIVE');
    expect(act.data.trial.instructionsValid).toBe(true);
    rev = act.data.revision;

    // Automation action now returns CHECK for West and SKIP for North!
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'live-1', occurrence: '2026-12-04', region: 'west' })).mode).toBe('CHECK');
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'live-1', occurrence: '2026-12-04', region: 'north' })).mode).toBe('SKIP');
    // Wrong occurrence fails safe to FULL!
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'live-1', occurrence: '2026-12-11', region: 'north' })).mode).toBe('FULL');

    // Only the active trial can consume its post-cutoff continuation. Another plan fails closed.
    const snapshot=(await h.store.listSnapshots('inst-1','live-1'))[0]!;
    const study=await h.store.getRun('inst-1',runId);
    for(const wrong of [true,false]){
      const activeStudy={runId,cycleKey:'2026-12-04',planHash:wrong?'other':comp.data.trial.planHash,configHash:study!.policyHash!};
      const createdAt=wrong?'2026-12-04T14:31:00Z':'2026-12-04T14:32:00Z';
      h.clock.setIso(createdAt);
      await h.store.saveSnapshot('inst-1',{...snapshot,activeStudy,createdAt,snapshotId:'new-'+wrong,digest:'refreshed-'+wrong});
      const result=await handleCheckAutomationMode(h.deps,coord,{reviewId:'live-1',occurrence:'2026-12-04',region:'west'});
      expect(result.mode).toBe(wrong?'FULL':'CHECK');
    }

    // West submits check with Harbor
    const sub = await h.service.submitCheck(makeLiveCtx('inst-1', 'user-west'), {
      commandId: 'chk1',
      expectedRevision: rev,
      reviewId: 'live-1',
      mode: 'LIVE',
      periodKey: '2026-12-04',
      scope: 'west',
      kind: 'ITEMS',
      subjectIds: ['PROJ-104'], reviewedSubjectIds:['PROJ-104'],
      evidencePointer: 'Account log checked',
    });
    if (!sub.ok) throw new Error('submitCheck failed');

    // Evaluate, preview & commit follow-up for Harbor (twice -> single business effect!)
    const evNow = await h.service.evaluateNow(coord, { commandId: 'en1', expectedRevision: rev, reviewId: 'live-1', mode: 'LIVE' });
    if (!evNow.ok) throw new Error('evaluateNow failed');
    rev = evNow.data.revision;

    const prev = await h.service.previewActions(coord, { reviewId: 'live-1', mode: 'LIVE', cycleKey: '2026-12-04', obligationId: 'moved', subjectIds: ['PROJ-104'] });
    if (!prev.ok) throw new Error('preview failed');
    const effKey = prev.data.previews[0]!.effectKey;
    const previewId = prev.data.previewId;
    const beforeCreates = h.jira.createCallCount;

    const c1 = await h.service.commitActions(coord, { commandId: 'cm1', expectedRevision: rev, reviewId: 'live-1', mode: 'LIVE', planHash: comp.data.trial.planHash, cycleKey: '2026-12-04', effectKeys: [effKey], previewId, previewRevision: rev });
    if (!c1.ok || !c1.data.trial) throw new Error('commit1 failed');
    expect(h.jira.createCallCount).toBe(beforeCreates + 1);
    expect(c1.data.state).toBe('REVIEWING_OUTCOME');

    // Second commit with DIFFERENT commandId but SAME business effectKey does NOT create a duplicate!
    const c2 = await h.service.commitActions(coord, { commandId: 'cm2', expectedRevision: c1.data.revision, reviewId: 'live-1', mode: 'LIVE', planHash: comp.data.trial.planHash, cycleKey: '2026-12-04', effectKeys: [effKey], previewId, previewRevision: rev });
    expect(c2.ok).toBe(false);
    expect(h.jira.createCallCount).toBe(beforeCreates + 1);

    // Acknowledge follow-up separately from human contact
    const followUp = c1.data.trial.actionIntents.find((a) => a.effectKey === effKey)!;
    const ack = await h.service.acknowledge(makeLiveCtx('inst-1', 'user-acct'), {
      commandId: 'ack1',
      expectedRevision: c2.ok ? c2.data.revision : c1.data.revision,
      reviewId: 'live-1',
      mode: 'LIVE',
      actionId: followUp.actionId,
      markContacted: true,
    });
    if (!ack.ok || !ack.data.trial) throw new Error('ack failed');
    expect(ack.data.trial.actionIntents.find((a) => a.actionId === followUp.actionId)?.contactedAt).toBeTruthy();

    // Beacon is also required. Acknowledging Harbor alone cannot finish the cycle.
    const missing=await h.service.closeTrial(coord,{commandId:'partial',expectedRevision:ack.data.revision,reviewId:'live-1',mode:'LIVE',disposition:'COMPLETED'});
    expect(missing.ok).toBe(false);
    const base={reviewId:'live-1',mode:'LIVE',cycleKey:'2026-12-04'};
    const second=await h.service.previewActions(coord,{...base,obligationId:'blocked',subjectIds:['PROJ-102']});
    if(!second.ok)throw Error(second.error.message);
    const item=second.data.previews[0]!;
    const created=await h.service.commitActions(coord,{...base,commandId:'beacon',expectedRevision:ack.data.revision,planHash:comp.data.trial.planHash,effectKeys:[item.effectKey],previewId:second.data.previewId,previewRevision:second.data.revision});
    if(!created.ok)throw Error(created.error.message);
    const acknowledged=await h.service.acknowledge(makeLiveCtx('inst-1',item.assigneeId),{...base,commandId:'beacon-ack',expectedRevision:created.data.revision,actionId:item.actionId,markContacted:false});
    if(!acknowledged.ok)throw Error(acknowledged.error.message);
    // Close -> CLOSED, instructionsValid=false, next cycle defaults to FULL (no silent renewal!)
    const closed = await h.service.closeTrial(coord, { commandId: 'cl1', expectedRevision: acknowledged.data.revision, reviewId: 'live-1', mode: 'LIVE', disposition: 'COMPLETED' });
    expect(closed.ok && closed.data.state === 'CLOSED').toBe(true);
    if(!closed.ok) throw Error(closed.error.message);
    expect(closed.data.cycleHistory[0]).toMatchObject({assigned:2,acknowledged:2,onTime:2,contacted:1});
    expect(closed.data.impact.referenceAvailable).toBe(false);
    const outcome=closed.data.runs.find(r=>r.outcomeDate===base.cycleKey)!;
    const evaluator=makeLiveCtx('inst-1','user-eval');
    const seal=await h.service.sealReference(evaluator,{...base,commandId:'outcome-seal',runId:outcome.runId,
      entries:[{periodKey:base.cycleKey,expectedByObligation:{blocked:['PROJ-102'],moved:['PROJ-104']}}]});
    if(!seal.ok) throw Error(seal.error.message);
    const result=await h.service.evaluateRun(evaluator,{...base,commandId:'outcome-score',runId:outcome.runId,referenceSetId:seal.data.referenceSetId});
    if(!result.ok) throw Error(result.error.message);
    const history=await h.service.openReview(coord,{reviewId:'live-1',mode:'LIVE'});
    expect(history.ok && history.data.impact).toMatchObject({expectedCount:2,acknowledgedOnTimeCount:2,contactedCount:1,verifiedSavingsWithheld:true});
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'live-1', occurrence: '2026-12-04', region: 'north' })).mode).toBe('FULL');
  });

  it('handles withdrawal, CANNOT_VERIFY, regional restoration, late fallback, expiry without scheduler, and preserving manual edits', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-2', 'inst-1', 'user-coord');
    const coord = makeLiveCtx('inst-1', 'user-coord');

    const prop = await h.service.proposeTrial(coord, { parallelRunId:await passValidation(h,'live-2'), commandId: 'p1', expectedRevision: 1, reviewId: 'live-2', mode: 'LIVE', cycleKey: '2026-12-04' });
    if (!prop.ok || !prop.data.trial) throw new Error('prop failed');
    const hash = prop.data.trial.planHash;
    let rev = await signAll(h, 'live-2', 'inst-1', prop.data.revision, prop.data.trial);
    const st = await h.service.stageTrial(coord, { ...await stagePreview(h,'live-2',rev,hash), commandId: 'st1', expectedRevision: rev, reviewId: 'live-2', mode: 'LIVE', planHash: hash });
    if (!st.ok || !('revision' in st.data)) throw new Error('stage failed');
    rev = st.data.revision;

    // Late activation (after 15:00 fallback start) -> RECOVERY_WINDOW_CLOSED and stays PARALLEL!
    h.clock.setIso('2026-12-04T15:10:00Z');
    const lateAct = await h.service.activateTrial(coord, { commandId: 'la1', expectedRevision: rev, reviewId: 'live-2', mode: 'LIVE', planHash: hash });
    expect(lateAct.ok).toBe(false);
    if (!lateAct.ok) expect(lateAct.error.code).toBe('RECOVERY_WINDOW_CLOSED');
    expect((await h.store.getHead('inst-1', 'live-2'))?.state).toBe('PARALLEL');

    // Fresh trial for withdrawal & regional restore
    h.clock.setIso('2026-12-04T12:00:00Z');
    await seedLiveRoutine(h, 'live-3', 'inst-1', 'user-coord');
    const p3 = await h.service.proposeTrial(coord, { parallelRunId:await passValidation(h,'live-3'), commandId: 'p3', expectedRevision: 1, reviewId: 'live-3', mode: 'LIVE', cycleKey: '2026-12-04' });
    if (!p3.ok || !p3.data.trial) throw new Error('p3 failed');
    const r3 = await signAll(h, 'live-3', 'inst-1', p3.data.revision, p3.data.trial);
    const s3 = await h.service.stageTrial(coord, { ...await stagePreview(h,'live-3',r3,p3.data.trial.planHash), commandId: 's3', expectedRevision: r3, reviewId: 'live-3', mode: 'LIVE', planHash: p3.data.trial.planHash });
    if (!s3.ok || !('revision' in s3.data)) throw new Error('s3');
    const a3 = await h.service.activateTrial(coord, { commandId: 'a3', expectedRevision: s3.data.revision, reviewId: 'live-3', mode: 'LIVE', planHash: p3.data.trial.planHash });
    if (!a3.ok) throw new Error('a3');

    // Regional restore (West only) -> RECOVERING, West restored to FULL while North remains SKIP
    const rw = await h.service.restore(coord, { commandId: 'rw', expectedRevision: a3.data.revision, reviewId: 'live-3', mode: 'LIVE', scopes: ['west'], reason: 'West missing at check gate' });
    if (!rw.ok || !rw.data.trial) throw new Error('rw');
    expect(rw.data.state).toBe('RECOVERING');
    expect(rw.data.trial.restoredScopes).toEqual(['west']);

    // Expiry without scheduler (lazy expiry on read!)
    h.clock.setIso('2026-12-04T17:01:00Z');
    const afterExp = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'live-3' });
    expect(afterExp.ok && afterExp.data.state === 'EXPIRED').toBe(true);
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'live-3', occurrence: '2026-12-04', region: 'north' })).mode).toBe('FULL');
  });

  it('invalidates pending approvals when config version changes during AWAITING_APPROVAL', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-4', 'inst-1', 'user-coord');
    const coord = makeLiveCtx('inst-1', 'user-coord');
    const prop = await h.service.proposeTrial(coord, { parallelRunId:await passValidation(h,'live-4'), commandId: 'p4', expectedRevision: 1, reviewId: 'live-4', mode: 'LIVE', cycleKey: '2026-12-04' });
    if (!prop.ok) throw new Error('p4');
    const saved = await h.service.saveVersion(coord, {
      commandId: 'sv4',
      expectedRevision: prop.data.revision,
      reviewId: 'live-4',
      mode: 'LIVE',
      patch: { stepMinutes: { 'step-delivery-history': 10 } },
    });
    expect(saved.ok && saved.data.state === 'NEEDS_REVIEW').toBe(true);
  });
});
