import { describe, expect, it } from 'vitest';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from './helpers.js';

describe('Connected context: Confluence selection, Teamwork Graph discovery, owner-only confirmation, and live capture', () => {
  it('binds Confluence phrase with repeated-text disambiguation and version fingerprint', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-c1', 'inst-1', 'user-coord');
    const coord = makeLiveCtx('inst-1', 'user-coord');

    h.confluence.addPage({
      id: 'brief-1',
      title: 'Operating Brief',
      spaceKey: 'OPS',
      version: 3,
      visibleText: 'Submit packs every Friday at 13:00. Share digest every Friday at 17:00.',
      updatedAt: '2026-10-08T10:00:00Z',
      disclosureLevel: 'SHARED_SUMMARY',
    });

    // Out-of-range occurrence index fails with CONFLICT
    const badOcc = await h.service.bindConfluenceSelection(coord, {
      commandId: 'cb1',
      expectedRevision: 1,
      reviewId: 'live-c1',
      mode: 'LIVE',
      pageId: 'brief-1',
      selectedText: 'every Friday',
      occurrenceIndex: 5,
      cadence: 'WEEKLY',
    });
    expect(badOcc.ok).toBe(false);
    if (!badOcc.ok) expect(badOcc.error.code).toBe('CONFLICT');

    // Valid occurrence 0 succeeds
    const ok = await h.service.bindConfluenceSelection(coord, {
      commandId: 'cb2',
      expectedRevision: 1,
      reviewId: 'live-c1',
      mode: 'LIVE',
      pageId: 'brief-1',
      selectedText: 'every Friday',
      occurrenceIndex: 0,
      cadence: 'WEEKLY',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.occurrenceCount).toBe(2);
      expect(ok.data.binding.pageVersion).toBe(3);
    }
  });

  it('surfaces Graph-discovered Finance checklist as SUGGESTED; ONLY its owner can alter the binding requirement', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-c2', 'inst-1', 'user-coord');
    const coord = makeLiveCtx('inst-1', 'user-coord');

    h.graph.linkedPages.set('brief-1', [
      {
        id: 'disc-fin-1',
        sourceSystem: 'TEAMWORK_GRAPH',
        queryName: 'confluencePageLinkedConfluencePages',
        fromAri: 'ari:cloud:confluence:cloud-inst-1:page/brief-1',
        toAri: 'ari:cloud:confluence:cloud-inst-1:page/page-finance-200',
        toType: 'CONFLUENCE_PAGE',
        toTitle: 'Finance Close Checklist',
        relationship: 'links_to',
        status: 'SUGGESTED',
        disclosureLevel: 'SHARED_SUMMARY',
      },
    ]);
    h.graph.pageOwners.set('page-finance-200', [{ actorId: 'user-finance', displayName: 'Claire' }]);

    const disc = await h.service.discoverUses(coord, { reviewId: 'live-c2', mode: 'LIVE', briefPageId: 'brief-1' });
    expect(disc.ok).toBe(true);
    if (!disc.ok) return;
    expect(disc.data.links[0]?.status).toBe('SUGGESTED');
    expect(disc.data.links[0]?.ownerActorId).toBe('user-finance');

    // Unconfirmed link blocks proposing trial!
    const head1 = await h.store.getHead('inst-1', 'live-c2');
    const blocked = await h.service.proposeTrial(coord, { commandId: 'p-blk', expectedRevision: head1!.revision, reviewId: 'live-c2', mode: 'LIVE', cycleKey: '2026-12-04' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe('APPROVAL_BLOCKED');

    // Coordinator (NOT the checklist owner) cannot dismiss or alter the requirement!
    const coordTry = await h.service.confirmUse(coord, {
      commandId: 'cu1',
      expectedRevision: head1!.revision,
      reviewId: 'live-c2',
      mode: 'LIVE',
      discoveryLinkId: 'disc-fin-1',
      decision: 'DISMISS',
    });
    expect(coordTry.ok).toBe(false);
    if (!coordTry.ok) expect(coordTry.error.code).toBe('ACCESS_REQUIRED');

    // Finance owner confirms WEEKLY -> 4-Friday pricing jumps from 490 to 1240!
    const finWeekly = await h.service.confirmUse(makeLiveCtx('inst-1', 'user-finance'), {
      commandId: 'cu2',
      expectedRevision: head1!.revision,
      reviewId: 'live-c2',
      mode: 'LIVE',
      discoveryLinkId: 'disc-fin-1',
      decision: 'BINDING_WEEKLY',
    });
    expect(finWeekly.ok).toBe(true);
    if (finWeekly.ok) {
      expect(finWeekly.data.calendarPricing.proposedTotalMinutes).toBe(1240);
      expect(finWeekly.data.config.discoveryLinks[0]?.status).toBe('CONFIRMED_BINDING');
    }
  });

  it('captures live Jira issues & changelogs, detects reversal, and marks missing/denied items incomplete', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-cap', 'inst-1', 'user-coord', { withSnapshot: false });
    const coord = makeLiveCtx('inst-1', 'user-coord');

    h.jira.addIssue({
      id: '2001',
      key: 'OPS-1',
      projectKey: 'OPS',
      summary: 'Harbor Live',
      status: 'Green',
      assigneeId: null,
      labels: [],
      links: [],
      fields: { promised: '2026-12-11', region: 'north' },
    });
    h.jira.changelogs.push(
      { id: 'c1', subjectId: '2001', source: 'jira', sourceRevision: '1', entryPosition: 0, field: 'promised', oldValue: '2026-12-11', newValue: '2026-12-18', observableAt: '2026-12-01T10:00:00Z', recordedAt: '2026-12-01T10:00:00Z', sourceSequence: 1, isIndependentAbsoluteObservation: false },
      { id: 'c2', subjectId: '2001', source: 'jira', sourceRevision: '2', entryPosition: 0, field: 'promised', oldValue: '2026-12-18', newValue: '2026-12-11', observableAt: '2026-12-02T10:00:00Z', recordedAt: '2026-12-02T10:00:00Z', sourceSequence: 2, isIndependentAbsoluteObservation: false },
    );

    const cap = await h.service.capturePage(coord, { commandId: 'cap1', reviewId: 'live-cap', mode: 'LIVE', periodKey: '2026-12-04' });
    expect(cap.ok).toBe(true);
    if (cap.ok) {
      expect(cap.data.completeness).toBe('COMPLETE');
      expect(cap.data.eventCount).toBe(2);
    }

    // Reversal still appears in moved set on history-based replay (baseline 'both' relies on manual replies)!
    const view = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'live-cap' });
    expect(view.ok).toBe(true);
    if (view.ok) {
      expect(view.data.chosenReplay?.periods[0]?.predictedByObligation.moved).toEqual(['2001']);
    }

    // Denied issue marks PARTIAL_ACCESS and blocks approval
    h.jira.addIssue({ id: '2002', key: 'OPS-2', projectKey: 'OPS', summary: 'Secret', status: 'Green', assigneeId: null, labels: [], links: [], fields: { region: 'north' }, restricted: true });
    const cap2 = await h.service.capturePage(coord, { commandId: 'cap2', reviewId: 'live-cap', mode: 'LIVE', periodKey: '2026-12-04' });
    expect(cap2.ok && cap2.data.completeness === 'PARTIAL_ACCESS').toBe(true);
  });
});
