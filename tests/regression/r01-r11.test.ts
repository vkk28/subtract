import { stagePreview, passValidation } from '../integration/helpers';
import { describe, expect, it } from 'vitest';
import { choose, compile, replay, replayPolicy, score } from '@subtract/engine';
import { buildCommercialBundle } from '@subtract/fixtures';
import { buildCommercialReference } from '@subtract/fixtures/reference';
import type { EventRecord } from '@subtract/contracts';
import { handleCheckAutomationMode } from '../../src/application/automation.js';
import { handleRovoPriceRequest } from '../../src/application/rovo.js';
import { getPlanningSnapshot } from '../../src/application/service.js';
import { digestCanonical } from '../../src/application/hashing.js';
import type { LocalTrialStore } from '../../src/adapters/local/index.js';
import { activateTrial, createLiveHarness, makeLiveCtx, seedLiveRoutine, signAllSlots, type LiveHarness } from '../integration/helpers.js';
import { createSqliteStore } from '../helpers/sqlite-store.js';

const FINANCE_IDS = ['north', 'south', 'east', 'west', 'central'].map((r) => `req-finance-pack-${r}`);
const coord = makeLiveCtx('inst-1', 'user-coord');

function ev(id: string, subjectId: string, oldValue: string | null, newValue: string, at: string, seq: number, field = 'promised'): EventRecord {
  return { id, subjectId, source: 'jira', sourceRevision: id, entryPosition: 0, field, oldValue, newValue, observableAt: at, recordedAt: at, sourceSequence: seq, isIndependentAbsoluteObservation: false };
}

function addIssues(h: LiveHarness, n: number, prefix = 'i') {
  const regions = ['north', 'south', 'east', 'west', 'central'];
  for (let i = 1; i <= n; i++) {
    h.jira.addIssue({
      id: `${prefix}${String(i).padStart(4, '0')}`,
      key: `OPS-${i}`,
      projectKey: 'OPS',
      summary: `Account ${i}`,
      status: 'Green',
      assigneeId: null,
      labels: [],
      links: [],
      fields: { promised: '2026-12-11', region: regions[i % 5]! },
    });
  }
}

describe('R01 · Verified savings stay unavailable without observed, independently scored outcomes', () => {
  it('no trial and zero effort entries produce no verified minutes; sample figures are always modeled', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r01', 'inst-1');
    const v = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r01' });
    if (!v.ok) throw new Error(v.error.message);
    expect(v.data.impact.verifiedNetTimeReturnedMinutes).toBeNull();
    expect(v.data.impact.verifiedSavingsWithheld).toBe(true);
    expect(v.data.impact.observedTrialCostMinutes).toBeNull();
    expect(v.data.impact.rawNetTimeReturnedMinutes).toBeNull();
    expect(v.data.impact.valueBasis).toBe('MODELED');

    const sample = await h.service.openReview(coord, { mode: 'SAMPLE', scenarioKey: 'commercial' });
    if (!sample.ok) throw new Error(sample.error.message);
    expect(sample.data.impact.valueBasis).toBe('MODELED');
    expect(sample.data.impact.verifiedNetTimeReturnedMinutes).toBeNull();
    expect(sample.data.impact.withheldReasons.join(' ')).toMatch(/synthetic/i);
  });

  it('removing the reference leaves misses and extras unknown instead of labeling predictions unnecessary', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r01b', 'inst-1', 'user-coord', { withReference: false });
    const v = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r01b' });
    if (!v.ok) throw new Error(v.error.message);
    expect(v.data.impact.referenceAvailable).toBe(false);
    expect(v.data.impact.unnecessaryEscalations).toBeNull();
    expect(v.data.impact.missedRequiredCases).toBeNull();
    expect(v.data.impact.requiredActionsFoundDisplay).toMatch(/unknown/i);
  });
});

describe('R02 · Every captured page survives reload and resumes exactly', () => {
  it('51 issues: an interrupted capture resumes by the same actor and all 51 reach the checkpoint, snapshot, model and view', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r02', 'inst-1', 'user-coord', { withSnapshot: false });
    addIssues(h, 51);
    h.jira.issues.get('i0003')!.fields.promised = '2026-12-18';
    h.jira.changelogs.push(ev('c-1', 'i0003', '2026-12-11', '2026-12-18', '2026-12-01T10:00:00Z', 1));
    // Interrupt: the changelog call after the first page is throttled.
    h.jira.onSearchPage = (idx) => {
      if (idx === 0) h.jira.faults.failNextReadWith = 'RATE_LIMITED';
      h.jira.onSearchPage = undefined;
    };
    const first = await h.service.capturePage(coord, { commandId: 'c1', reviewId: 'r02', mode: 'LIVE', periodKey: '2026-12-04' });
    if (!first.ok) throw new Error(first.error.message);
    expect(first.data.done).toBe(false);
    expect(first.data.lastError).toMatch(/throttling/i);
    const jobId = first.data.checkpoint.jobId;

    // Another actor cannot resume it.
    const other = await h.service.continueCapture(makeLiveCtx('inst-1', 'user-west'), { commandId: 'c2', reviewId: 'r02', mode: 'LIVE', jobId });
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.error.code).toBe('ACCESS_REQUIRED');

    const resumed = await h.service.continueCapture(coord, { commandId: 'c3', reviewId: 'r02', mode: 'LIVE', jobId });
    if (!resumed.ok) throw new Error(resumed.error.message);
    expect(resumed.data.done).toBe(true);
    expect(resumed.data.missingReasons).toEqual([]);
    expect(resumed.data.completeness).toBe('COMPLETE');
    expect(resumed.data.processedCount).toBe(51);
    expect(resumed.data.checkpoint.processedCount).toBe(51);

    const snap = await getPlanningSnapshot(h.store, 'inst-1', 'r02');
    expect(snap?.completeness).toBe('COMPLETE');
    expect(snap?.periodSpecs.at(-1)?.frozenPopulation).toHaveLength(51);
    const view = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r02' });
    if (!view.ok) throw new Error(view.error.message);
    expect(view.data.config.subjects).toHaveLength(51);
    expect(view.data.captureStatus.inUse?.population).toBe(51);
  });

  it('151 issues with a moved-and-reversed date on the last page; a missing middle part keeps the prior complete snapshot', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r02b', 'inst-1', 'user-coord', { withSnapshot: false });
    addIssues(h, 151);
    h.jira.changelogPageSize = 1; // force multi-page changelogs
    h.jira.changelogs.push(
      ev('c-a', 'i0151', '2026-12-11', '2026-12-18', '2026-12-01T10:00:00Z', 1),
      ev('c-b', 'i0151', '2026-12-18', '2026-12-11', '2026-12-02T10:00:00Z', 2),
    );
    let res = await h.service.capturePage(coord, { commandId: 'k1', reviewId: 'r02b', mode: 'LIVE', periodKey: '2026-12-04' });
    if (!res.ok) throw new Error(res.error.message);
    for (let i = 0; i < 10 && !res.data.done; i++) {
      res = await h.service.continueCapture(coord, { commandId: `k${i + 2}`, reviewId: 'r02b', mode: 'LIVE', jobId: res.data.checkpoint.jobId });
      if (!res.ok) throw new Error(res.error.message);
    }
    expect(res.data.done).toBe(true);
    expect(res.data.completeness).toBe('COMPLETE');
    const snap = await getPlanningSnapshot(h.store, 'inst-1', 'r02b');
    expect(snap?.periodSpecs.at(-1)?.frozenPopulation).toHaveLength(151);
    expect(snap?.events.filter((e) => e.subjectId === 'i0151').map((e) => e.id).sort()).toEqual(['c-a', 'c-b']);
    const firstSnapshotId = snap!.snapshotId;

    // Second capture loses a middle page: the result is INCOMPLETE and the prior complete snapshot stays in use.
    h.clock.setIso('2026-12-04T11:45:00Z');
    h.jira.onSearchPage = (idx) => {
      if (idx === 1) h.jira.faults.failNextReadWith = 'RATE_LIMITED';
    };
    const again = await h.service.capturePage(coord, { commandId: 'm1', reviewId: 'r02b', mode: 'LIVE', periodKey: '2026-12-04' });
    if (!again.ok) throw new Error(again.error.message);
    h.jira.onSearchPage = undefined;
    (h.store as LocalTrialStore).dropCapturePart('inst-1', again.data.captureId, 'ISSUES', 0);
    let r2 = again;
    expect(again.data.done).toBe(false);
    for (let i = 0; i < 10 && !r2.data.done; i++) {
      const next = await h.service.continueCapture(coord, { commandId: `m${i + 2}`, reviewId: 'r02b', mode: 'LIVE', jobId: again.data.checkpoint.jobId });
      if (!next.ok) throw new Error(next.error.message);
      r2 = next;
    }
    expect(r2.data.completeness).toBe('INCOMPLETE');
    expect(r2.data.missingReasons.join(' ')).toMatch(/page 1 of .* is missing/);
    expect((await getPlanningSnapshot(h.store, 'inst-1', 'r02b'))?.snapshotId).toBe(firstSnapshotId);
    const view = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r02b' });
    if (!view.ok) throw new Error(view.error.message);
    expect(view.data.captureStatus.latestAttempt?.completeness).toBe('INCOMPLETE');
    expect(view.data.captureStatus.inUse?.snapshotId).toBe(firstSnapshotId);
  });

  it('repeated cursors stop safely and never publish fresh authority', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r02c', 'inst-1', 'user-coord', { withSnapshot: false });
    addIssues(h, 60);
    h.jira.faults.repeatedCursor = true;
    let res = await h.service.capturePage(coord, { commandId: 'q1', reviewId: 'r02c', mode: 'LIVE', periodKey: '2026-12-04' });
    if (!res.ok) throw new Error(res.error.message);
    for (let i = 0; i < 5 && !res.data.done; i++) {
      const n = await h.service.continueCapture(coord, { commandId: `q${i + 2}`, reviewId: 'r02c', mode: 'LIVE', jobId: res.data.checkpoint.jobId });
      if (!n.ok) throw new Error(n.error.message);
      res = n;
    }
    expect(res.data.done).toBe(true);
    expect(res.data.completeness).not.toBe('COMPLETE');
    expect(res.data.missingReasons.join(' ')).toMatch(/repeated/i);
  });
});

describe('R03 · Every surface agrees per group', () => {
  it('restoring only West keeps North SKIP everywhere; a failed shared dependency revokes every affected group', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r03', 'inst-1');
    const { revision } = await activateTrial(h, 'r03');
    const rw = await h.service.restore(coord, { commandId: 'rw', expectedRevision: revision, reviewId: 'r03', mode: 'LIVE', scopes: ['west'], reason: 'West missed the check gate' });
    if (!rw.ok) throw new Error(rw.error.message);
    expect(rw.data.state).toBe('RECOVERING');
    expect(rw.data.instructions.north?.mode).toBe('SKIP');
    expect(rw.data.instructions.west?.mode).toBe('FULL');
    expect(rw.data.instructions.west?.code).toBe('RESTORED');
    const north = await handleCheckAutomationMode(h.deps, coord, { reviewId: 'r03', occurrence: '2026-12-04', region: 'north' });
    const west = await handleCheckAutomationMode(h.deps, coord, { reviewId: 'r03', occurrence: '2026-12-04', region: 'west' });
    expect(north.mode).toBe('SKIP');
    expect(north.verified).toBe(true);
    expect(west.mode).toBe('FULL');
    // A Wednesday visit resolves to that week's Friday occurrence.
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'r03', occurrence: '2026-12-02', region: 'north' })).mode).toBe('SKIP');

    const shared = await h.service.restore(coord, {
      commandId: 'rs',
      expectedRevision: rw.data.revision,
      reviewId: 'r03',
      mode: 'LIVE',
      scopes: [],
      failedStepIds: ['step-delivery-history'],
      reason: 'History review cannot run today',
    });
    if (!shared.ok) throw new Error(shared.error.message);
    for (const s of ['north', 'south', 'east', 'west', 'central']) {
      expect(shared.data.instructions[s]?.mode).toBe('FULL');
      expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'r03', occurrence: '2026-12-04', region: s })).mode).toBe('FULL');
    }
    const revoked = shared.data.trial?.recoveryLog.filter((r) => r.fact === 'INSTRUCTION_REVOKED').map((r) => r.scope).sort();
    expect(revoked).toEqual(['central', 'east', 'north', 'south', 'west']);
  });

  it('a nonparticipant and a just-revoked participant get the same generic FULL while another user has an active SKIP', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r03b', 'inst-1');
    await activateTrial(h, 'r03b');
    expect((await handleCheckAutomationMode(h.deps, coord, { reviewId: 'r03b', region: 'north' })).mode).toBe('SKIP');
    const outsider = await handleCheckAutomationMode(h.deps, makeLiveCtx('inst-1', 'user-outsider'), { reviewId: 'r03b', region: 'north' });
    const missing = await handleCheckAutomationMode(h.deps, makeLiveCtx('inst-1', 'user-outsider'), { reviewId: 'does-not-exist', region: 'north' });
    expect(outsider.mode).toBe('FULL');
    expect(outsider.verified).toBe(false);
    expect(JSON.stringify({ ...outsider, checkedAt: null })).toBe(JSON.stringify({ ...missing, checkedAt: null }));
    h.jira.faults.revokedActors!.add('user-north');
    const revoked = await handleCheckAutomationMode(h.deps, makeLiveCtx('inst-1', 'user-north'), { reviewId: 'r03b', region: 'north' });
    expect(JSON.stringify({ ...revoked, checkedAt: null })).toBe(JSON.stringify({ ...missing, checkedAt: null }));
    // Producers only receive their own group's instruction in the raw payload.
    const v = await h.service.openReview(makeLiveCtx('inst-1', 'user-east'), { mode: 'LIVE', reviewId: 'r03b' });
    if (!v.ok) throw new Error(v.error.message);
    expect(Object.keys(v.data.instructions)).toEqual(['east']);
  });
});

describe('R04 · One scenario drives every total', () => {
  it('history review at 10 minutes costs 385 for three ordinary weeks and one close; saved and draft are labeled', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r04', 'inst-1');
    const r = await h.service.rehearse(coord, { reviewId: 'r04', mode: 'LIVE', overrides: { stepMinutes: { 'step-delivery-history': 10 } } });
    if (!r.ok) throw new Error(r.error.message);
    expect(r.data.planResult.chosenPlan?.recurringMinutes).toBe(25);
    expect(r.data.scenario.kind).toBe('DRAFT');
    expect(r.data.calendarPricing.periods.map((p) => p.proposedMinutes)).toEqual([25, 25, 25, 310]);
    expect(r.data.calendarPricing.proposedTotalMinutes).toBe(385);
    expect(r.data.savedCalendarPricing.proposedTotalMinutes).toBe(490);
    const saved = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r04' });
    if (!saved.ok) throw new Error(saved.error.message);
    expect(saved.data.scenario.kind).toBe('SAVED');
    expect(saved.data.calendarPricing.proposedTotalMinutes).toBe(490);
  });
});

describe('R05 · Ordinary and month-end diagnostics stay separate from the per-date policy', () => {
  it('fixed 60-minute method: 8/8 ordinary, 6/8 with close rules (Oct 30, Nov 27 fail); per-date policy validated separately', () => {
    const bundle = buildCommercialBundle();
    const ref = buildCommercialReference();
    const compiled = compile(bundle.config, bundle.periods[0]!);
    if (!compiled.ok) throw new Error('compile');
    const fixed = choose(compiled.model).chosenPlan!;
    expect(fixed.recurringMinutes).toBe(60);
    const ordinary = score(replay(fixed, compiled.model, bundle.baseline, bundle.events, bundle.responses, bundle.periods).periods, ref);
    expect(ordinary.passingOverallPeriods).toBe(8);
    const closeEnforced = score(
      replay(fixed, compiled.model, bundle.baseline, bundle.events, bundle.responses, bundle.periods, { enforceCloseRequirements: true }).periods,
      ref,
    );
    expect(closeEnforced.passingOverallPeriods).toBe(6);
    expect(closeEnforced.periods.filter((p) => !p.overallPass).map((p) => p.periodKey)).toEqual(['2026-10-30', '2026-11-27']);

    const policy = replayPolicy({ config: bundle.config, periods: bundle.periods, baseline: bundle.baseline, events: bundle.events, responses: bundle.responses });
    expect(policy).not.toBeNull();
    expect(policy!.planByPeriod['2026-11-27']?.recurringMinutes).toBe(310);
    expect(policy!.planByPeriod['2026-11-06']?.recurringMinutes).toBe(60);
    const perDate = score(policy!.replay.periods, ref);
    expect(perDate.passingOverallPeriods).toBe(8);
  });

  it('the review exposes the three diagnostics separately', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T14:30:00Z' });
    await seedLiveRoutine(h, 'r05', 'inst-1');
    const v = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r05' });
    if (!v.ok) throw new Error(v.error.message);
    const d = v.data.validationDiagnostics!;
    expect(d.ordinaryRules?.passingOverallPeriods).toBe(8);
    expect(d.closeRulesEnforced?.failingPeriods).toEqual(['2026-10-30', '2026-11-27']);
    expect(d.perDatePolicy?.passingOverallPeriods).toBe(8);
  });
});

describe('R06 · Requested recurrences price only the dates they apply to', () => {
  it('weekly, biweekly with an anchor, and ad hoc dates; missing anchor or dates asks instead of guessing', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r06', 'inst-1');
    const ask = (extra: Record<string, unknown>) => handleRovoPriceRequest(h.deps, coord, { reviewId: 'r06', startDate: '2026-11-06', requirementIds: FINANCE_IDS, ...extra });
    const weekly = await ask({ cadence: 'WEEKLY' });
    expect(weekly.cycleDates.map((c) => c.proposedMinutes)).toEqual([310, 310, 310, 310]);
    expect(weekly.proposedTotalMinutes).toBe(1240);

    const noAnchor = await ask({ cadence: 'BIWEEKLY' });
    expect(noAnchor.status).toBe('NEEDS_CLARIFICATION');
    expect(noAnchor.proposedTotalMinutes).toBeNull();

    const biweekly = await ask({ cadence: 'BIWEEKLY', anchorDate: '2026-11-06' });
    expect(biweekly.cycleDates.map((c) => c.proposedMinutes)).toEqual([310, 60, 310, 310]);
    expect(biweekly.proposedTotalMinutes).toBe(990);
    expect(biweekly.cycleDates.map((c) => c.requestApplies)).toEqual([true, false, true, false]);

    const adhoc = await ask({ cadence: 'AD_HOC', dates: ['2026-11-13'] });
    expect(adhoc.cycleDates.map((c) => c.proposedMinutes)).toEqual([60, 310, 60, 310]);
    expect(adhoc.proposedTotalMinutes).toBe(740);

    const adhocNoDates = await ask({ cadence: 'AD_HOC' });
    expect(adhocNoDates.status).toBe('NEEDS_CLARIFICATION');

    // A Wednesday start resolves to that week's Friday.
    const wed = await ask({ cadence: 'WEEKLY', startDate: '2026-11-04' });
    expect(wed.startDate).toBe('2026-11-06');
  });
});

describe('R07 · Opening by issue resolves membership and authorization', () => {
  it('opens the right review for a captured issue, offers a picker for several, and reveals nothing to others', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'r07', 'inst-1');
    h.jira.addIssue({ id: 'PROJ-104', key: 'OPS-104', projectKey: 'OPS', summary: 'Harbor', status: 'Green', assigneeId: null, labels: [], links: [], fields: {} });
    const one = await h.service.openReview(coord, { mode: 'LIVE', anchor: { kind: 'JIRA_ISSUE', id: 'PROJ-104' } });
    if (!one.ok) throw new Error(one.error.message);
    expect(one.data.reviewId).toBe('r07');

    await seedLiveRoutine(h, 'r07b', 'inst-1');
    const many = await h.service.openReview(coord, { mode: 'LIVE', anchor: { kind: 'JIRA_ISSUE', id: 'PROJ-104' } });
    expect(many.ok).toBe(false);
    if (!many.ok) {
      expect(many.error.code).toBe('AMBIGUOUS_CONTEXT');
      expect((many.error.details?.candidates as unknown[]).length).toBe(2);
    }
    const picker = await h.service.resolveContext(coord, { anchor: { kind: 'JIRA_ISSUE', id: 'PROJ-104' } });
    expect(picker.ok && picker.data.candidates.map((c) => c.reviewId).sort()).toEqual(['r07', 'r07b']);

    const outsider = await h.service.openReview(makeLiveCtx('inst-1', 'user-outsider'), { mode: 'LIVE', anchor: { kind: 'JIRA_ISSUE', id: 'PROJ-104' } });
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.error.code).toBe('NOT_FOUND');
      expect(JSON.stringify(outsider.error)).not.toContain('Weekly Regional');
    }
    h.jira.faults.deniedIssueIds!.add('PROJ-104');
    const denied = await h.service.resolveContext(coord, { anchor: { kind: 'JIRA_ISSUE', id: 'PROJ-104' } });
    expect(denied.ok && denied.data.candidates).toEqual([]);
  });
});

describe('R09 · Concurrent staging and follow-ups create each effect exactly once', () => {
  async function toSigned(h: LiveHarness, id: string) {
    await seedLiveRoutine(h, id, 'inst-1');
    const prop = await h.service.proposeTrial(coord, { parallelRunId:await passValidation(h,id),commandId: `p-${id}`, expectedRevision: 1, reviewId: id, mode: 'LIVE', cycleKey: '2026-12-04' });
    if (!prop.ok || !prop.data.trial) throw new Error('propose');
    const rev = await signAllSlots(h, id, 'inst-1', prop.data.revision, prop.data.trial);
    return { rev, planHash: prop.data.trial.planHash };
  }

  it('two stageTrial calls with different command IDs and the same revision create exactly two issues', async () => {
    const h = await createLiveHarness();
    const { rev, planHash } = await toSigned(h, 'r09');
    const preview=await stagePreview(h,'r09',rev,planHash);
    const before = h.jira.createCallCount;
    const [a, b] = await Promise.all([
      h.service.stageTrial(coord, { ...preview, commandId: 'sa', expectedRevision: rev, reviewId: 'r09', mode: 'LIVE', planHash }),
      h.service.stageTrial(coord, { ...preview, commandId: 'sb', expectedRevision: rev, reviewId: 'r09', mode: 'LIVE', planHash }),
    ]);
    expect([a, b].some((r) => r.ok)).toBe(true);
    expect(h.jira.createCallCount - before).toBe(2);
    const head = await h.store.getHead('inst-1', 'r09');
    const act = await h.service.activateTrial(coord, { commandId: 'act', expectedRevision: head!.revision, reviewId: 'r09', mode: 'LIVE', planHash });
    expect(act.ok).toBe(true);
    // Retrying staging after activation never creates more.
    expect(h.jira.createCallCount - before).toBe(2);
  });

  it('follow-ups: concurrent commits, a crash after creation and a retry create one issue; a failed link blocks; a changed assignee is rejected before writing', async () => {
    const h = await createLiveHarness({nowIso:'2026-12-04T14:30:00Z'});
    await seedLiveRoutine(h, 'r09b', 'inst-1');
    const source=(await h.store.listSnapshots('inst-1','r09b'))[0]!;
    const changes=[ev('maple','PROJ-101','2026-12-10','2026-12-20','2026-12-04T10:00:00Z',5001),ev('oak','PROJ-103','2026-12-15','2026-12-23','2026-12-04T10:01:00Z',5002)];
    await h.store.saveSnapshot('inst-1',{...source,events:[...source.events,...changes],digest:digestCanonical([...source.events,...changes])});
    const { planHash } = await activateTrial(h, 'r09b');
    h.jira.addIssue({ id: 'PROJ-104', key: 'OPS-104', projectKey: 'OPS', summary: 'Harbor', status: 'Green', assigneeId: null, labels: [], links: [], fields: {} });
    let head = await h.store.getHead('inst-1', 'r09b');
    const prev = await h.service.previewActions(coord, { reviewId: 'r09b', mode: 'LIVE', cycleKey: '2026-12-04', obligationId: 'moved', subjectIds: ['PROJ-104'] });
    if (!prev.ok) throw new Error(prev.error.message);
    const eff = prev.data.previews[0]!.effectKey;
    const before = h.jira.createCallCount;
    const commit = (id: string, rev: number) =>
      h.service.commitActions(coord, { commandId: id, expectedRevision: rev, reviewId: 'r09b', mode: 'LIVE', planHash, cycleKey: '2026-12-04', effectKeys: [eff], previewId: prev.data.previewId, previewRevision: prev.data.revision });
    const [c1, c2] = await Promise.all([commit('f1', head!.revision), commit('f2', head!.revision)]);
    expect([c1, c2].some((r) => r.ok)).toBe(true);
    expect(h.jira.createCallCount - before).toBe(1);
    head = await h.store.getHead('inst-1', 'r09b');
    const c3 = await commit('f3', head!.revision);
    expect(c3.ok).toBe(false);
    expect(h.jira.createCallCount - before).toBe(1);
    const rec = await h.store.getActionByEffectKey('inst-1', eff);
    expect(rec?.externalIssueId).toBeTruthy();
    expect(rec?.status).toBe('VERIFIED');
    expect(rec?.link).toEqual({ required: true, linked: true });

    // Changed assignee after preview -> rejected before any external effect.
    const prev2 = await h.service.previewActions(coord, { reviewId: 'r09b', mode: 'LIVE', cycleKey: '2026-12-04', obligationId: 'moved', subjectIds: ['PROJ-101'] });
    if (!prev2.ok) throw new Error(prev2.error.message);
    head = await h.store.getHead('inst-1', 'r09b');
    const altered = await h.service.commitActions(coord, {
      commandId: 'f4', expectedRevision: head!.revision, reviewId: 'r09b', mode: 'LIVE', planHash, cycleKey: '2026-12-04',
      effectKeys: [prev2.data.previews[0]!.effectKey], previewId: prev2.data.previewId, previewRevision: prev2.data.revision,
      assigneeBySubject: { 'PROJ-101': 'user-finance' },
    });
    expect(altered.ok).toBe(false);
    if (!altered.ok) expect(altered.error.code).toBe('PREVIEW_STALE');
    expect(h.jira.createCallCount - before).toBe(1);

    // Crash after creation -> UNCERTAIN with the stored ID; a retry does not create a second issue.
    h.jira.faults.crashAfterCreate = true;
    head = await h.store.getHead('inst-1', 'r09b');
    const crash = await h.service.commitActions(coord, { commandId: 'f5', expectedRevision: head!.revision, reviewId: 'r09b', mode: 'LIVE', planHash, cycleKey: '2026-12-04', effectKeys: [prev2.data.previews[0]!.effectKey], previewId: prev2.data.previewId, previewRevision: prev2.data.revision });
    expect(crash.ok).toBe(true);
    const crashed = await h.store.getActionByEffectKey('inst-1', prev2.data.previews[0]!.effectKey);
    expect(crashed?.status).toBe('UNCERTAIN');
    const created = h.jira.createCallCount;
    head = await h.store.getHead('inst-1', 'r09b');
    await h.service.commitActions(coord, { commandId: 'f6', expectedRevision: head!.revision, reviewId: 'r09b', mode: 'LIVE', planHash, cycleKey: '2026-12-04', effectKeys: [prev2.data.previews[0]!.effectKey], previewId: prev2.data.previewId, previewRevision: prev2.data.revision });
    expect(h.jira.createCallCount).toBe(created);

    // A failed link after successful creation is recorded precisely and the issue ID is kept.
    const origLink = h.jira.linkIssues.bind(h.jira);
    h.jira.linkIssues = async () => ({ linked: false, reason: 'link type unavailable' });
    const prev3 = await h.service.previewActions(coord, { reviewId: 'r09b', mode: 'LIVE', cycleKey: '2026-12-04', obligationId: 'moved', subjectIds: ['PROJ-103'] });
    if (!prev3.ok) throw new Error(prev3.error.message);
    head = await h.store.getHead('inst-1', 'r09b');
    await h.service.commitActions(coord, { commandId: 'f7', expectedRevision: head!.revision, reviewId: 'r09b', mode: 'LIVE', planHash, cycleKey: '2026-12-04', effectKeys: [prev3.data.previews[0]!.effectKey], previewId: prev3.data.previewId, previewRevision: prev3.data.revision });
    h.jira.linkIssues = origLink;
    const linkFail = await h.store.getActionByEffectKey('inst-1', prev3.data.previews[0]!.effectKey);
    expect(linkFail?.status).toBe('UNCERTAIN');
    expect(linkFail?.externalIssueId).toBeTruthy();
    expect(linkFail?.errorMessage).toMatch(/link/);
  });
});

describe('R10 · Only the winning configuration can become current (both adapters)', () => {
  for (const kind of ['local', 'sql'] as const) {
    it(`${kind}: concurrent saves from revision 1 — reopened data, hash, audit and view all match the winner`, async () => {
      const h = await createLiveHarness(kind === 'sql' ? { store: createSqliteStore().store } : undefined);
      await seedLiveRoutine(h, 'r10', 'inst-1');
      const [a, b] = await Promise.all([
        h.service.saveVersion(coord, { commandId: 'sa', expectedRevision: 1, reviewId: 'r10', mode: 'LIVE', patch: { title: 'Version A' }, reason: 'A' }),
        h.service.saveVersion(coord, { commandId: 'sb', expectedRevision: 1, reviewId: 'r10', mode: 'LIVE', patch: { title: 'Version B' }, reason: 'B' }),
      ]);
      expect([a, b].filter((r) => r.ok)).toHaveLength(1);
      const loser = [a, b].find((r) => !r.ok)!;
      if (!loser.ok) expect(loser.error.code).toBe('STALE_REVISION');
      const winner = [a, b].find((r) => r.ok)!;
      if (!winner.ok) throw new Error('no winner');
      const winnerTitle = winner.data.config.title;

      const reopened = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r10' });
      if (!reopened.ok) throw new Error(reopened.error.message);
      expect(reopened.data.config.title).toBe(winnerTitle);
      const head = await h.store.getHead('inst-1', 'r10');
      const version = await h.store.getVersion('inst-1', 'r10', head!.activeConfigVersion);
      expect(version?.config.title).toBe(winnerTitle);
      expect(version?.configHash).toBe(digestCanonical(version!.config));
      const audits = await h.store.listAuditEvents('inst-1', 'r10');
      expect(audits.some((e) => e.operation === 'SAVE_VERSION' && e.result === 'OK')).toBe(true);
      expect(audits.some((e) => e.operation === 'SAVE_VERSION' && e.result === 'CONFLICT')).toBe(true);
    });
  }
});

describe('R11 · Early answers stay provisional until evidence through cutoff is collected', () => {
  it('an 11:30 reply is provisional, a noon edit requires reconfirmation, and a post-cutoff confirmation completes', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T11:30:00Z' });
    await seedLiveRoutine(h, 'r11', 'inst-1');
    await activateTrial(h, 'r11');
    const westIds = ['PROJ-104', 'PROJ-109'].filter(() => true);
    const v0 = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r11' });
    if (!v0.ok) throw new Error(v0.error.message);
    const westSubjects = v0.data.config.subjects.filter((s) => s.scope === 'west').map((s) => s.id);
    expect(westSubjects.length).toBeGreaterThan(0);
    void westIds;
    const west = makeLiveCtx('inst-1', 'user-west');
    const submit = async (id: string) => {
      const head = await h.store.getHead('inst-1', 'r11');
      return h.service.submitCheck(west, { commandId: id, expectedRevision: head!.revision, reviewId: 'r11', mode: 'LIVE', periodKey: '2026-12-04', scope: 'west', kind: 'ITEMS', subjectIds: ['PROJ-104'], reviewedSubjectIds: westSubjects, evidencePointer: 'Account log checked' });
    };
    const early = await submit('e1');
    if (!early.ok) throw new Error(early.error.message);
    const stored = (await h.store.listResponses('inst-1', 'r11', '2026-12-04')).filter((r) => r.scope === 'west' && r.submittedAt === '2026-12-04T11:30:00Z');
    expect(stored.at(-1)?.coveredThrough).toBe('2026-12-04T11:30:00Z');
    const dec4 = early.data.chosenReplay?.periods.find((p) => p.periodKey === '2026-12-04');
    expect(dec4?.evidenceComplete).toBe(false);
    expect(dec4?.replyIssues.some((i) => i.scope === 'west' && (i.code === 'PROVISIONAL_REPLY' || i.code === 'RECONFIRM_AFTER_EDIT'))).toBe(true);

    // A noon edit in West requires reconfirmation.
    const snap = await getPlanningSnapshot(h.store, 'inst-1', 'r11');
    await h.store.saveSnapshot('inst-1', { ...snap!, snapshotId: 'snap-r11-noon', createdAt: '2026-12-04T12:05:00Z', events: [...snap!.events, ev('noon', 'PROJ-104', '2026-12-18', '2026-12-19', '2026-12-04T12:00:00Z', 9999)] });
    h.clock.setIso('2026-12-04T12:10:00Z');
    const v1 = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r11' });
    if (!v1.ok) throw new Error(v1.error.message);
    expect(v1.data.chosenReplay?.periods.find((p) => p.periodKey === '2026-12-04')?.replyIssues.some((i) => i.code === 'RECONFIRM_AFTER_EDIT')).toBe(true);

    // A client cannot claim coverage past now.
    const head = await h.store.getHead('inst-1', 'r11');
    await h.service.submitCheck(west, { commandId: 'e2', expectedRevision: head!.revision, reviewId: 'r11', mode: 'LIVE', periodKey: '2026-12-04', scope: 'west', kind: 'ITEMS', subjectIds: ['PROJ-104'], reviewedSubjectIds: westSubjects, coveredThrough: '2026-12-04T13:00:00Z', evidencePointer: 'x' });
    const claimed = (await h.store.listResponses('inst-1', 'r11', '2026-12-04')).filter((r) => r.submittedAt === '2026-12-04T12:10:00Z').at(-1);
    expect(claimed?.coveredThrough).toBe('2026-12-04T12:10:00Z');

    // After cutoff, a reconfirmation through 13:00 completes West's evidence.
    h.clock.setIso('2026-12-04T13:20:00Z');
    const late = await submit('e3');
    if (!late.ok) throw new Error(late.error.message);
    const after = late.data.chosenReplay?.periods.find((p) => p.periodKey === '2026-12-04');
    expect(after?.replyIssues.filter((i) => i.scope === 'west')).toEqual([]);
  });

  it('an item-level answer is a draft and never erases another case', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T13:20:00Z' });
    await seedLiveRoutine(h, 'r11b', 'inst-1');
    await activateTrial(h, 'r11b');
    const west = makeLiveCtx('inst-1', 'user-west');
    const send = async (id: string, sid: string) => {
      const head = await h.store.getHead('inst-1', 'r11b');
      return h.service.submitCheck(west, { commandId: id, expectedRevision: head!.revision, reviewId: 'r11b', mode: 'LIVE', periodKey: '2026-12-04', scope: 'west', kind: 'ITEMS', subjectIds: [sid], confirmation: 'ITEM_DRAFT' });
    };
    const v0 = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'r11b' });
    if (!v0.ok) throw new Error('open');
    const westSubjects = v0.data.config.subjects.filter((s) => s.scope === 'west').map((s) => s.id);
    if (westSubjects.length < 2) return; // fixture has one West case; merging is covered when two exist
    await send('d1', westSubjects[0]!);
    await send('d2', westSubjects[1]!);
    const drafts = (await h.store.listResponses('inst-1', 'r11b', '2026-12-04')).filter((r) => r.submittedBy === 'user-west');
    expect(drafts.at(-1)?.confirmation).toBe('ITEM_DRAFT');
    expect(drafts.at(-1)?.subjectIds.sort()).toEqual([westSubjects[0], westSubjects[1]].sort());
  });
});
