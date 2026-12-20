import { describe, expect, it } from 'vitest';
import { handleCheckAutomationMode } from '../../src/application/automation.js';
import { runRetentionSweep } from '../../src/application/extensions.js';
import { runOverdueRecoverySweep } from '../../src/application/jobs.js';
import { activateTrial, createLiveHarness, makeLiveCtx, seedLiveRoutine, type LiveHarness } from '../integration/helpers.js';

const coord = makeLiveCtx('inst-1', 'user-coord');
const finance = makeLiveCtx('inst-1', 'user-finance');
const FIN = ['north', 'south', 'east', 'west', 'central'].map((r) => `req-finance-pack-${r}`);
const EVERY = { kind: 'EVERY_OCCURRENCE' as const, dates: [], exceptDates: [] };
const CLOSE = { kind: 'CLOSE_ONLY' as const, dates: [], exceptDates: [] };

async function withBinding(h: LiveHarness, id = 'cf') {
  await seedLiveRoutine(h, id, 'inst-1');
  h.confluence.addPage({ id: 'page-brief', title: 'Operating brief', spaceKey: 'OPS', version: 3, visibleText: 'Send reports every Friday. Finance gets the packs at month-end. Share the digest every Friday.', updatedAt: '2026-10-01T00:00:00Z', disclosureLevel: 'SHARED_SUMMARY' });
  const head = await h.store.getHead('inst-1', id);
  const bound = await h.service.bindConfluenceSelection(coord, { commandId: 'b1', expectedRevision: head!.revision, reviewId: id, mode: 'LIVE', pageId: 'page-brief', selectedText: 'month-end', contextBefore: '', contextAfter: '', occurrenceIndex: 0 });
  if (!bound.ok) throw new Error(bound.error.message);
  return bound.data.binding;
}

describe('§12 Confluence flagship', () => {
  it('lists real excerpts, links specific requirements, needs the accountable owner, versions the agreement and recomputes pricing', async () => {
    const h = await createLiveHarness();
    const binding = await withBinding(h);
    const found = await h.service.findPassage(coord, { reviewId: 'cf', mode: 'LIVE', pageId: 'page-brief', selectedText: 'every Friday' });
    expect(found.ok && found.data.matches).toHaveLength(2);
    expect(found.ok && found.data.matches[1]!.before).toContain('digest');

    // A fresh passage is unbound: nothing is selected by category.
    expect(binding.status).toBe('UNBOUND');
    let head = await h.store.getHead('inst-1', 'cf');
    const noTargets = await h.service.proposeBinding(coord, { commandId: 'p0', expectedRevision: head!.revision, reviewId: 'cf', mode: 'LIVE', bindingId: binding.id, schedule: CLOSE });
    expect(noTargets.ok).toBe(false);

    const proposed = await h.service.proposeBinding(coord, { commandId: 'p1', expectedRevision: head!.revision, reviewId: 'cf', mode: 'LIVE', bindingId: binding.id, requirementIds: FIN, schedule: EVERY });
    if (!proposed.ok) throw new Error(proposed.error.message);
    expect(proposed.data.owners).toEqual(['user-finance']);
    expect(proposed.data.binding.status).toBe('PROPOSED');

    // The coordinator cannot impersonate the accountable owner.
    head = await h.store.getHead('inst-1', 'cf');
    const imp = await h.service.confirmBinding(coord, { commandId: 'c0', expectedRevision: head!.revision, reviewId: 'cf', mode: 'LIVE', bindingId: binding.id, decision: 'CONFIRM' });
    expect(imp.ok).toBe(false);
    if (!imp.ok) expect(imp.error.code).toBe('ACCESS_REQUIRED');

    const preview = await h.service.previewWording(coord, { reviewId: 'cf', mode: 'LIVE', bindingId: binding.id, to: EVERY, startDate: '2026-11-06' });
    if (!preview.ok || !preview.data.preview) throw new Error('preview failed');
    expect(preview.data.preview.rows.map((r) => r.deltaMinutes)).toEqual([250, 250, 250, 0]);

    const done = await h.service.confirmBinding(finance, { commandId: 'c1', expectedRevision: head!.revision, reviewId: 'cf', mode: 'LIVE', bindingId: binding.id, decision: 'CONFIRM' });
    if (!done.ok) throw new Error(done.error.message);
    expect(done.data.applied).toBe(true);
    expect(done.data.binding.agreementVersion).toBe(1);
    expect(done.data.binding.history.map((e) => e.action)).toEqual(['SELECTED', 'PROPOSED', 'OWNER_CONFIRMED']);
    const view = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'cf' });
    if (!view.ok) throw new Error(view.error.message);
    expect(view.data.savedCalendarPricing.proposedTotalMinutes).toBe(1240);
  });

  it('a changed or unreadable passage reopens review, invalidates pending approvals, and never silently changes an active cycle', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T14:30:00Z' });
    const binding = await withBinding(h, 'cf2');
    let head = await h.store.getHead('inst-1', 'cf2');
    await h.service.proposeBinding(coord, { commandId: 'p1', expectedRevision: head!.revision, reviewId: 'cf2', mode: 'LIVE', bindingId: binding.id, requirementIds: FIN, schedule: CLOSE });
    head = await h.store.getHead('inst-1', 'cf2');
    await h.service.confirmBinding(finance, { commandId: 'c1', expectedRevision: head!.revision, reviewId: 'cf2', mode: 'LIVE', bindingId: binding.id, decision: 'CONFIRM' });

    // The page is edited: recheck flags it and confirmation is refused until reviewed again.
    h.confluence.addPage({ id: 'page-brief', title: 'Operating brief', spaceKey: 'OPS', version: 4, visibleText: 'Send reports every Friday. Finance gets the packs weekly.', updatedAt: '2026-12-01T00:00:00Z', disclosureLevel: 'SHARED_SUMMARY' });
    const re = await h.service.recheckBindings(coord, { reviewId: 'cf2', mode: 'LIVE' });
    expect(re.ok && re.data.flagged).toEqual([binding.id]);
    const v = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'cf2' });
    if (!v.ok) throw new Error(v.error.message);
    expect(v.data.config.confluenceBindings[0]?.status).toBe('NEEDS_REVIEW');
    expect(v.data.approvalBlockReasons.length).toBeGreaterThan(0);

    // An active cycle is never changed silently by a later confirmation.
    await seedLiveRoutine(h, 'cf3', 'inst-1');
    h.confluence.addPage({ id: 'page-brief-3', title: 'Operating brief 3', spaceKey: 'OPS', version: 3, visibleText: 'Finance gets the packs at month-end.', updatedAt: '2026-10-01T00:00:00Z', disclosureLevel: 'SHARED_SUMMARY' });
    const h3 = await h.store.getHead('inst-1', 'cf3');
    const b3 = await h.service.bindConfluenceSelection(coord, { commandId: 'b3', expectedRevision: h3!.revision, reviewId: 'cf3', mode: 'LIVE', pageId: 'page-brief-3', selectedText: 'month-end', contextBefore: '', contextAfter: '', occurrenceIndex: 0 });
    if (!b3.ok) throw new Error(b3.error.message);
    let head3 = await h.store.getHead('inst-1', 'cf3');
    await h.service.proposeBinding(coord, { commandId: 'p3', expectedRevision: head3!.revision, reviewId: 'cf3', mode: 'LIVE', bindingId: b3.data.binding.id, requirementIds: FIN, schedule: EVERY });
    await activateTrial(h, 'cf3');
    head3 = await h.store.getHead('inst-1', 'cf3');
    const blocked = await h.service.confirmBinding(finance, { commandId: 'c3', expectedRevision: head3!.revision, reviewId: 'cf3', mode: 'LIVE', bindingId: b3.data.binding.id, decision: 'CONFIRM' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe('APPROVAL_BLOCKED');
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'cf3', region: 'north' })).mode).toBe('SKIP');
  });
});

describe('§9 independent validation workflow', () => {
  it('only a distinct evaluator can qualify a run; leaving parallel needs no restore and keeps evidence; predictions stay hidden from the evaluator', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T14:30:00Z' });
    await seedLiveRoutine(h, 'v1', 'inst-1', 'user-coord', { withReference: false });
    const frozen = await h.service.rehearse(coord, { reviewId: 'v1', mode: 'LIVE', freezeRun: true });
    if (!frozen.ok || !frozen.data.frozenRunId) throw new Error('freeze');
    const runId = frozen.data.frozenRunId;
    const evalCtx = makeLiveCtx('inst-1', 'user-eval');
    const hidden = await h.service.readRun(evalCtx, { reviewId: 'v1', mode: 'LIVE', runId });
    expect(hidden.ok && hidden.data.replayResult.periods).toEqual([]);

    // Neither sealing nor scoring is available to the coordinator.
    const { buildCommercialReference } = await import('@subtract/fixtures/reference');
    const entries = buildCommercialReference({ routineId: 'v1', sealedBy: 'user-coord' }).entries;
    expect((await h.service.sealReference(coord, { commandId: 'seal1', reviewId: 'v1', mode: 'LIVE', runId, entries:entries.slice(0,7) })).ok).toBe(false);
    const solo = await h.service.evaluateRun(coord, { commandId: 'ev1', reviewId: 'v1', mode: 'LIVE', runId });
    expect(solo.ok).toBe(false);
    const head = await h.store.getHead('inst-1', 'v1');
    const refused = await h.service.proposeTrial(coord, { commandId: 'p1', expectedRevision: head!.revision, reviewId: 'v1', mode: 'LIVE', cycleKey: '2026-12-04', parallelRunId: runId });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe('APPROVAL_BLOCKED');

    // A distinct evaluator seals and scores: now it qualifies.
    const sealed = await h.service.sealReference(evalCtx, { commandId: 'seal2', runId, reviewId: 'v1', mode: 'LIVE', entries: buildCommercialReference({ routineId: 'v1', sealedBy: 'user-eval' }).entries.slice(0,7) });
    if (!sealed.ok) throw new Error(sealed.error.message);
    const ok = await h.service.evaluateRun(evalCtx, { commandId: 'ev2', reviewId: 'v1', mode: 'LIVE', runId, referenceSetId: sealed.data.referenceSetId });
    expect(ok.ok && ok.data.independent).toBe(true);
    const prop = await h.service.proposeTrial(coord, { commandId: 'p2', expectedRevision: head!.revision, reviewId: 'v1', mode: 'LIVE', cycleKey: '2026-12-04', startInParallel: true });
    if (!prop.ok) throw new Error(prop.error.message);
    // Exit validation directly: no restore/re-propose cycle needed; runs and the reference stay.
    const exit = await h.service.exitParallel(coord, { commandId: 'x1', expectedRevision: prop.data.revision, reviewId: 'v1', mode: 'LIVE', reason: 'Wait for a fresh period' });
    expect(exit.ok && exit.data.state).toBe('DRAFT');
    expect((await h.store.listRuns('inst-1', 'v1')).length).toBeGreaterThan(0);
    expect(await h.store.getLatestReferenceSet('inst-1', 'v1')).not.toBeNull();
  });

  it('records the agreed test and the manual alternative before the recommendation; held-out periods cannot overlap', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'v2', 'inst-1');
    let head = await h.store.getHead('inst-1', 'v2');
    const bad = await h.service.saveValidationPlan(coord, { commandId: 'vp0', expectedRevision: head!.revision, reviewId: 'v2', mode: 'LIVE', plan: { expectedPeriodKeys: ['2026-11-27'], heldOutPeriodKeys: ['2026-11-27'], actionTypes: [], recipients: [], evidenceRequirements: '' } });
    expect(bad.ok).toBe(false);
    head = await h.store.getHead('inst-1', 'v2');
    const good = await h.service.saveValidationPlan(coord, { commandId: 'vp1', expectedRevision: head!.revision, reviewId: 'v2', mode: 'LIVE', plan: { expectedPeriodKeys: ['2026-11-06', '2026-11-13'], heldOutPeriodKeys: ['2026-11-27'], actionTypes: ['moved'], recipients: ['user-acct'], evidenceRequirements: 'Account log', manualAlternative: { label: 'Checks everywhere', minutesPerOccurrence: [85, 85, 85, 310], recordedBy: 'x', recordedAt: '2026-10-01T00:00:00Z' } } });
    if (!good.ok) throw new Error(good.error.message);
    expect(good.data.plan.manualAlternative?.recordedBy).toBe('user-coord');
    const be = await h.service.getBreakEven(coord, { reviewId: 'v2', mode: 'LIVE', startDate: '2026-11-06', count: 4 });
    if (!be.ok) throw new Error(be.error.message);
    expect(be.data.breakEven.points.at(-1)?.alternativeCumulative).toBe(565);
    expect(be.data.breakEven.netVsAlternative).toBe(75);
    expect(be.data.breakEven.basis).toBe('FORECAST');
  });
});

describe('§13 shared work across routines', () => {
  it('needs both owners to confirm identity, hides restricted routines, and charges a shared task once', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'sa', 'inst-1', 'user-coord');
    await seedLiveRoutine(h, 'sb', 'inst-1', 'user-coord2');
    const other = makeLiveCtx('inst-1', 'user-coord2');
    // user-coord also participates in sb (as coordinator) so it can see both routines; user-coord2 owns sb's task.
    const headB = await h.store.getHead('inst-1', 'sb');
    const verB = await h.store.getVersion('inst-1', 'sb', headB!.activeConfigVersion);
    const cfgB = { ...verB!.config, version: 2, participants: [...verB!.config.participants, { actorId: 'user-coord', displayName: 'Coord', roles: ['COORDINATOR' as const], scopes: [], disclosureLevel: 'SHARED_SUMMARY' as const, available: true, isBackupFor: [] }] };
    await h.store.insertVersion({ installationId: 'inst-1', routineId: 'sb', versionId: 2, configHash: 'x', schemaVersion: 1, config: cfgB, createdBy: 'test', createdAt: h.clock.now(), reason: 'test' });
    await h.store.casUpdateHead({ installationId: 'inst-1', routineId: 'sb', expectedRevision: headB!.revision, nextState: headB!.state, nextPlanHash: headB!.planHash, nextActiveCycleId: null, nextActiveConfigVersion: 2, nextControlData: null, nextExpiresAt: null, nextDueAt: null, updatedAt: h.clock.now() });
    const sug = await h.service.proposeSharedLink(coord, { commandId: 'sl1', reviewId: 'sa', mode: 'LIVE', stepId: 'step-delivery-history', withRoutineId: 'sb', withStepId: 'step-delivery-history' });
    if (!sug.ok) throw new Error(sug.error.message);
    const key = sug.data.taskKey;
    const first = await h.service.confirmSharedLink(coord, { commandId: 'sc1', reviewId: 'sa', mode: 'LIVE', taskKey: key, stepId: 'step-delivery-history', decision: 'CONFIRM' });
    expect(first.ok && first.data.confirmedByAll).toBe(false);
    const stranger = await h.service.confirmSharedLink(makeLiveCtx('inst-1', 'user-west'), { commandId: 'sc0', reviewId: 'sa', mode: 'LIVE', taskKey: key, stepId: 'step-delivery-history', decision: 'CONFIRM' });
    expect(stranger.ok).toBe(false);
    const second = await h.service.confirmSharedLink(other, { commandId: 'sc2', reviewId: 'sb', mode: 'LIVE', taskKey: key, stepId: 'step-delivery-history', decision: 'CONFIRM' });
    expect(second.ok && second.data.confirmedByAll).toBe(true);

    const rep = await h.service.getRetirementReport(coord, { reviewId: 'sa', mode: 'LIVE', stepId: 'step-delivery-history' });
    if (!rep.ok) throw new Error(rep.error.message);
    expect(rep.data.sharedWith).toHaveLength(1);

    // An outsider sees restricted placeholders only.
    const view = await h.service.listSharedTasks(makeLiveCtx('inst-1', 'user-outsider'), { mode: 'LIVE' });
    expect(view.ok && view.data.tasks.every((t) => t.restricted)).toBe(true);
    expect(JSON.stringify(view.ok ? view.data : {})).not.toContain('Shared Jira history');
  });
});

describe('§14 follow-up and My work', () => {
  it('I still use this pauses only the affected group, is routed to owners, and clears when resolved', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T14:30:00Z' });
    await seedLiveRoutine(h, 'fu', 'inst-1');
    await activateTrial(h, 'fu');
    const acct = makeLiveCtx('inst-1', 'user-acct');
    const rep = await h.service.reportStillUse(acct, { commandId: 'su1', reviewId: 'fu', mode: 'LIVE', scope: 'north', decision: 'Weekly North escalations', affectedWork: 'North pack', deadline: 'Friday 14:00', message: 'I still read North’s pack to decide escalations.' });
    if (!rep.ok) throw new Error(rep.error.message);
    expect(rep.data.state).toBe('RECOVERING');
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'fu', region: 'north' })).mode).toBe('FULL');
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'fu', region: 'south' })).mode).toBe('SKIP');

    const work = await h.service.getMyWork(coord, { mode: 'LIVE' });
    expect(work.ok && work.data.items.some((i) => i.kind === 'CONCERN' && i.urgency === 'URGENT')).toBe(true);
    const northOwner = await h.service.getMyWork(makeLiveCtx('inst-1', 'user-north'), { mode: 'LIVE' });
    expect(northOwner.ok && northOwner.data.items.some((i) => i.kind === 'CHANGE' || i.kind === 'CONCERN' || i.kind === 'RESUME')).toBe(true);

    const view = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'fu' });
    if (!view.ok) throw new Error(view.error.message);
    expect(view.data.approvalBlockReasons.join(' ')).toMatch(/still use this/);
    const id = view.data.config.concerns[0]!.id;
    const head = await h.store.getHead('inst-1', 'fu');
    void head;
    const res = await h.service.resolveConcern(coord, { commandId: 'rc1', reviewId: 'fu', mode: 'LIVE', concernId: id, resolution: 'North pack stays' });
    expect(res.ok).toBe(true);
    const after = await h.service.getMyWork(coord, { mode: 'LIVE' });
    expect(after.ok && after.data.items.some((i) => i.kind === 'CONCERN')).toBe(false);
  });

  it('My work is personalized, hides revoked sources, and change reminders dedupe on repeated or delayed delivery', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T11:30:00Z' });
    await seedLiveRoutine(h, 'mw', 'inst-1');
    await activateTrial(h, 'mw');
    const west = makeLiveCtx('inst-1', 'user-west');
    const w1 = await h.service.getMyWork(west, { mode: 'LIVE' });
    if (!w1.ok) throw new Error(w1.error.message);
    expect(w1.data.items.some((i) => i.kind === 'CHECK' && i.scope === 'west')).toBe(true);
    expect(w1.data.items.every((i) => i.scope === undefined || i.scope === 'west' || i.kind === 'QUESTION')).toBe(true);

    // The same detection delivered twice creates no duplicate reminders.
    h.confluence.addPage({ id: 'pg', title: 'Brief', spaceKey: 'OPS', version: 1, visibleText: 'x', updatedAt: '2026-10-01T00:00:00Z', disclosureLevel: 'SHARED_SUMMARY' });
    h.jira.faults.revokedActors!.add('user-north');
    const d1 = await h.service.detectChanges(coord, { reviewId: 'mw', mode: 'LIVE' });
    const d2 = await h.service.detectChanges(coord, { reviewId: 'mw', mode: 'LIVE' });
    if (!d1.ok || !d2.ok) throw new Error('detect');
    expect(d1.data.remindersCreated).toBeGreaterThan(0);
    expect(d2.data.remindersCreated).toBe(0);
    expect(d1.data.changes.some((c) => c.kind === 'PERMISSION_LOSS')).toBe(true);

    // A participant whose source access was revoked sees nothing from that routine.
    const north = await h.service.getMyWork(makeLiveCtx('inst-1', 'user-north'), { mode: 'LIVE' });
    expect(north.ok && north.data.items).toEqual([]);
  });

  it('a group that misses its check gate reverts alone while independent groups keep their approval', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T11:30:00Z' });
    await seedLiveRoutine(h, 'gate', 'inst-1');
    await activateTrial(h, 'gate');
    // West later reports it cannot verify; the latest whole-group answer supersedes the earlier confirmation.
    await h.store.saveResponse('inst-1', 'gate', { id: 'resp-late-west', periodKey: '2026-12-04', scope: 'west', expectedRespondent: 'user-west', submittedBy: 'user-west', kind: 'CANNOT_VERIFY', subjectIds: [], coveredThrough: '2026-12-04T14:10:00Z', submittedAt: '2026-12-04T14:10:00Z', sourceEvidenceAt: null, evidencePointer: '', isFixtureDefault: false, confirmation: 'GROUP_CONFIRMED', reviewedSubjectIds: [] });
    h.clock.setIso('2026-12-04T14:45:00Z');
    const sweep = await runOverdueRecoverySweep(h.deps);
    expect(sweep.flagged).toBe(1);
    expect((await runOverdueRecoverySweep(h.deps)).flagged).toBe(0);
    const alerts=await h.store.listNotifications('inst-1','user-west');
    expect(alerts.filter(n=>n.kind==='CHECK_MISSING')).toHaveLength(1);
    // Only West (the CHECK group) reverts; North still has its verified SKIP… until expiry.
    h.clock.setIso('2026-12-04T15:06:00Z');
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'gate', region: 'west' })).mode).toBe('FULL');
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'gate', region: 'north' })).mode).toBe('SKIP');
  });
});

describe('§4 retention, archive and purge', () => {
  it('blocks purge while a cycle is in force; the sweep purges only past retention, leaves a tombstone and stays isolated', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T11:30:00Z' });
    await seedLiveRoutine(h, 'rt', 'inst-1');
    await seedLiveRoutine(h, 'other', 'inst-2');
    await activateTrial(h, 'rt');
    const title = 'Weekly Regional Campaign Update';
    const blocked = await h.service.purgeReview(coord, { commandId: 'pg0', reviewId: 'rt', mode: 'LIVE', confirmTitle: title });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe('RETENTION_BLOCKED');
    const arch0 = await h.service.archiveReview(coord, { commandId: 'ar0', reviewId: 'rt', mode: 'LIVE' });
    expect(arch0.ok).toBe(false);

    // Restore, let the cycle expire, then archive and preview the purge.
    h.clock.setIso('2026-12-04T17:30:00Z');
    expect((await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'rt' })).ok).toBe(true);
    const arch = await h.service.archiveReview(coord, { commandId: 'ar1', reviewId: 'rt', mode: 'LIVE', reason: 'Quarter done' });
    expect(arch.ok).toBe(true);
    const list = await h.service.getMyWork(coord, { mode: 'LIVE' });
    expect(list.ok && list.data.items.every((i) => i.routineId !== 'rt')).toBe(true);
    const prev = await h.service.previewPurge(coord, { reviewId: 'rt', mode: 'LIVE' });
    if (!prev.ok) throw new Error(prev.error.message);
    expect(prev.data.exactTitle).toBe(title);
    expect(prev.data.willDelete.cycles).toBeGreaterThan(0);
    expect(prev.data.preserved.jiraIssuesAndConfluencePages).toMatch(/Untouched/);

    // Before retention elapses nothing is purged; after, only this installation is touched.
    expect((await runRetentionSweep(h.deps, 'inst-1')).purged).toEqual([]);
    h.clock.setIso('2027-04-01T00:00:00Z');
    const swept = await runRetentionSweep(h.deps, 'inst-1');
    expect(swept.purged).toEqual(['rt']);
    expect((await runRetentionSweep(h.deps, 'inst-1')).purged).toEqual([]); // retry is a no-op
    expect(await h.store.getHead('inst-1', 'rt')).toBeNull();
    expect(await h.store.getHead('inst-2', 'other')).not.toBeNull();
    // A tombstone stops delayed work from resurrecting it.
    expect(await h.store.hasTombstone('inst-1', 'rt')).toBe(true);
    const again = await h.service.createRoutine(coord, { commandId: 'again', mode: 'LIVE', config: { ...(await import('@subtract/fixtures')).buildCommercialBundle({ routineId: 'rt' }).config, anchor: { kind: 'JIRA_PROJECT', id: 'OPS' }, coordinatorId: 'user-coord', participants: [{ actorId: 'user-coord', displayName: 'C', roles: ['COORDINATOR'], scopes: [], disclosureLevel: 'SHARED_SUMMARY', available: true, isBackupFor: [] }] } });
    expect(again.ok).toBe(false);
  });
});
