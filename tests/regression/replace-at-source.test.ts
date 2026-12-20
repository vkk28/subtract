import { describe, expect, it } from 'vitest';
import { evaluateReplacement, type ReplacementObservation } from '@subtract/engine';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from '../integration/helpers';

const coord = makeLiveCtx('inst-1', 'user-coord');
const COSTS = { expectedChangesPerOccurrence: 1, minutesPerRecordedChange: 3, correctionMinutesPerOccurrence: 2, quietWeekMinutes: 1, quietWeekShare: 0.25 };
const obs = (periodKey: string, at: string, o: Partial<ReplacementObservation> = {}): ReplacementObservation => ({ periodKey, recordedAt: at, origin: 'AT_COMMITMENT', beforePreparation: true, preparationRan: true, ...o });

describe('§13 evaluateReplacement', () => {
  it('needs three parallel occurrences and a monitored cycle; a historical-looking edit made during preparation never counts', () => {
    expect(evaluateReplacement([]).status).toBe('COLLECTING');
    const three = [obs('p1', '2026-11-06T10:00:00Z'), obs('p2', '2026-11-13T10:00:00Z'), obs('p3', '2026-11-20T10:00:00Z')];
    expect(evaluateReplacement(three).status).toBe('READY_FOR_MONITORED_CYCLE');
    const withPrep = [...three.slice(0, 2), obs('p3', '2026-11-20T10:00:00Z', { origin: 'DURING_PREPARATION', beforePreparation: false })];
    expect(evaluateReplacement(withPrep).status).toBe('COLLECTING');
    const q = evaluateReplacement([...three, obs('p4', '2026-11-27T10:00:00Z', { preparationRan: false })]);
    expect(q.status).toBe('QUALIFIED');
    expect(q.monitoredConfirmed).toBe(true);
  });
  it('reopens when a later period shows the source stopped arriving, and counting restarts', () => {
    const base = [obs('p1', '2026-11-06T10:00:00Z'), obs('p2', '2026-11-13T10:00:00Z'), obs('p3', '2026-11-20T10:00:00Z'), obs('p4', '2026-11-27T10:00:00Z', { preparationRan: false })];
    const r = evaluateReplacement([...base, obs('p5', '2026-12-04T10:00:00Z', { origin: 'MISSING', beforePreparation: false, preparationRan: false })]);
    expect(r.status).toBe('REOPENED');
    expect(r.reasons.join(' ')).toMatch(/open again/);
  });
});

describe('§13 replace the last check at its source (service)', () => {
  it('compares incremental cost and rejects invented, unobserved and premature dates', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'rep', 'inst-1', 'user-coord');
    const cfgRes = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'rep' });
    if (!cfgRes.ok) throw new Error(cfgRes.error.message);
    const view = cfgRes.data;
    const rule = view.config.sourceRules.find((r) => r.origin === 'REQUIRES_STEP');
    if (!rule) throw new Error('fixture has no preparation-dependent source');
    const scope = rule.scope;
    const ownerId = view.config.scopes.find((s) => s.id === scope)!.ownerId ?? 'user-coord';
    const owner = makeLiveCtx('inst-1', ownerId);

    // Proposal: cost against the check, with the net and the qualification steps.
    const p = await h.service.proposeReplacement(coord, { reviewId: 'rep', mode: 'LIVE', scope, costs: COSTS });
    if (!p.ok || !p.data.proposal) throw new Error('no proposal');
    expect(p.data.proposal.incrementalMinutesPerOccurrence).toBe(Math.round(3 + 2 + 0.25 * 1));
    expect(p.data.proposal.netMinutesPerOccurrence).toBe(p.data.proposal.checkMinutes - p.data.proposal.incrementalMinutesPerOccurrence);
    expect(p.data.proposal.qualification.length).toBe(3);
    const expensive = await h.service.proposeReplacement(coord, { reviewId: 'rep', mode: 'LIVE', scope, costs: { ...COSTS, correctionMinutesPerOccurrence: 60 } });
    if (!expensive.ok || !expensive.data.proposal) throw new Error('no proposal');
    expect(expensive.data.proposal.cheaperThanCheck).toBe(false);
    expect(expensive.data.proposal.explanation).toMatch(/Keep the check/);

    const rev = async () => (await h.store.getHead('inst-1', 'rep'))!.revision;
    const start = await h.service.startReplacement(coord, { commandId: 's1', expectedRevision: await rev(), reviewId: 'rep', mode: 'LIVE', scope });
    if (!start.ok) throw new Error(start.error.message);

    const withRev = async <T,>(fn: (r: number) => Promise<T>) => fn(await rev());
    for (const [i,k] of ['p1','2026-11-06','2099-01-02'].entries()) {
      const r=await withRev(n=>h.service.recordReplacementObservation(owner,{commandId:'o'+i,expectedRevision:n,reviewId:'rep',mode:'LIVE',scope,periodKey:k,origin:'AT_COMMITMENT',beforePreparation:true,preparationRan:true}));
      expect(r.ok).toBe(false);
    }
    const applied=await withRev(n=>h.service.recordReplacementObservation(owner,{commandId:'confirm',expectedRevision:n,reviewId:'rep',mode:'LIVE',scope,periodKey:'2026-11-06',origin:'AT_COMMITMENT',beforePreparation:true,preparationRan:false,confirmIfQualified:true}));
    expect(applied.ok).toBe(false);
    const list=await h.service.listReplacements(coord,{reviewId:'rep',mode:'LIVE'});
    expect(list.ok && list.data.replacements[0]!.observations).toEqual([]);
    // Replacement evidence never appears as shared work.
    const shared = await h.service.listSharedTasks(coord, { mode: 'LIVE' });
    expect(shared.ok && shared.data.tasks).toHaveLength(0);
  });
});

it('withdraws a legacy replacement without traceable evidence and alerts its owner once',async()=>{
  const h=await createLiveHarness();
  await seedLiveRoutine(h,'legacy','inst-1');
  const head=(await h.store.getHead('inst-1','legacy'))!;
  const cfg=(await h.store.getVersion('inst-1','legacy',head.activeConfigVersion))!.config;
  const rule=cfg.sourceRules.find(r=>r.origin==='INDEPENDENT' && cfg.scopes.some(s=>s.id===r.scope && s.ownerId))!;
  const owner=cfg.scopes.find(s=>s.id===rule.scope)!.ownerId!;
  const at='2026-11-27T17:00:00Z';
  await h.store.saveSharedTask('inst-1',{taskKey:'replace:legacy:'+rule.scope,routineId:'legacy',stepId:rule.id,
    status:'CONFIRMED',confirmedBy:owner,ownerActorId:owner,label:'Legacy source',updatedAt:at,kind:'REPLACEMENT',
    replacement:{scopeId:rule.scope,sourceRuleId:rule.id,previousOrigin:'REQUIRES_STEP',startedBy:owner,startedAt:at,
      observations:[],status:'QUALIFIED',appliedAt:at}});
  await h.service.sweepReplacements('inst-1');
  await h.service.sweepReplacements('inst-1');
  const next=(await h.store.getHead('inst-1','legacy'))!;
  const version=(await h.store.getVersion('inst-1','legacy',next.activeConfigVersion))!;
  expect(version.config.sourceRules.find(r=>r.id===rule.id)).toMatchObject({origin:'REQUIRES_STEP',confirmed:false});
  expect((await h.store.listNotifications('inst-1',owner)).filter(n=>n.kind==='SOURCE_MISSING')).toHaveLength(1);
});
