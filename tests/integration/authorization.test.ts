import { describe, expect, it } from 'vitest';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from './helpers.js';

describe('Authorization, multi-tenant isolation, redaction, and spoofing defense', () => {
  it('ignores spoofed sampleActorId in LIVE mode and rejects sample IDs against LIVE commands', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-1', 'inst-a', 'user-coord');

    // Sample ID in LIVE command -> SAMPLE_ID_FORBIDDEN
    const bad = await h.service.openReview(makeLiveCtx('inst-a', 'user-coord'), {
      mode: 'LIVE',
      reviewId: 'sample:routine:commercial-friday',
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe('SAMPLE_ID_FORBIDDEN');

    // North lead attempting to spoof coordinator via sampleActorId cannot save version!
    const spoof = await h.service.saveVersion(makeLiveCtx('inst-a', 'user-north'), {
      commandId: 'c-spoof',
      expectedRevision: 1,
      reviewId: 'live-1',
      mode: 'LIVE',
      patch: { title: 'Hacked title' },
      sampleActorId: 'user-coord',
    });
    expect(spoof.ok).toBe(false);
    if (!spoof.ok) expect(spoof.error.code).toBe('ACCESS_REQUIRED');
  });

  it('isolates two separate installations completely', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-secret', 'inst-a', 'user-coord');

    const cross = await h.service.openReview(makeLiveCtx('inst-b', 'user-coord'), {
      mode: 'LIVE',
      reviewId: 'live-secret',
    });
    expect(cross.ok).toBe(false);
    if (!cross.ok) expect(cross.error.code).toBe('NOT_FOUND');

    const listB = await h.service.listRoutines(makeLiveCtx('inst-b', 'user-coord'), { mode: 'LIVE' });
    expect(listB.ok).toBe(true);
    if (listB.ok) expect(listB.data.routines).toHaveLength(0);
  });

  it('lists live routines only to participants (titles are not public within an installation)', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-secret', 'inst-a', 'user-coord');

    const coord = await h.service.listRoutines(makeLiveCtx('inst-a', 'user-coord'), { mode: 'LIVE' });
    expect(coord.ok && coord.data.routines.map((r) => r.reviewId)).toEqual(['live-secret']);

    const outsider = await h.service.listRoutines(makeLiveCtx('inst-a', 'user-outsider'), { mode: 'LIVE' });
    expect(outsider.ok).toBe(true);
    if (outsider.ok) expect(outsider.data.routines).toHaveLength(0);
  });

  it('blocks access immediately when Jira anchor permission is revoked after capture', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-1', 'inst-a', 'user-coord');

    const okBefore = await h.service.openReview(makeLiveCtx('inst-a', 'user-west'), { mode: 'LIVE', reviewId: 'live-1' });
    expect(okBefore.ok).toBe(true);

    h.jira.faults.revokedActors?.add('user-west');
    const deniedAfter = await h.service.openReview(makeLiveCtx('inst-a', 'user-west'), { mode: 'LIVE', reviewId: 'live-1' });
    expect(deniedAfter.ok).toBe(false);
    if (!deniedAfter.ok) {
      expect(deniedAfter.error.code).toBe('ACCESS_REQUIRED');
      expect(deniedAfter.error.message).not.toContain('Harbor');
    }
  });

  it('rejects cross-region replies, cross-scope subject IDs, and unauthorized origin confirmations', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-1', 'inst-a', 'user-coord');

    // North lead trying to submit West's check -> ACCESS_REQUIRED
    const crossResp = await h.service.submitCheck(makeLiveCtx('inst-a', 'user-north'), {
      commandId: 'c1',
      expectedRevision: 1,
      reviewId: 'live-1',
      mode: 'LIVE',
      periodKey: '2026-12-04',
      scope: 'west',
      kind: 'NONE',
      subjectIds: [],
    });
    expect(crossResp.ok).toBe(false);
    if (!crossResp.ok) expect(crossResp.error.code).toBe('ACCESS_REQUIRED');

    // West lead referencing North's subject (PROJ-101) -> ACCESS_REQUIRED
    const crossSubj = await h.service.submitCheck(makeLiveCtx('inst-a', 'user-west'), {
      commandId: 'c2',
      expectedRevision: 1,
      reviewId: 'live-1',
      mode: 'LIVE',
      periodKey: '2026-12-04',
      scope: 'west',
      kind: 'ITEMS',
      subjectIds: ['PROJ-101'],
    });
    expect(crossSubj.ok).toBe(false);
    if (!crossSubj.ok) expect(crossSubj.error.code).toBe('ACCESS_REQUIRED');

    // North lead trying to confirm West's source origin -> ACCESS_REQUIRED
    const crossOrig = await h.service.confirmOrigin(makeLiveCtx('inst-a', 'user-north'), {
      commandId: 'c3',
      expectedRevision: 1,
      reviewId: 'live-1',
      mode: 'LIVE',
      sourceRuleId: 'rule-promised-west',
      origin: 'INDEPENDENT',
    });
    expect(crossOrig.ok).toBe(false);
    if (!crossOrig.ok) expect(crossOrig.error.code).toBe('ACCESS_REQUIRED');
  });

  it('projects assignment-scoped views so North never receives West private source refs or responses', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-1', 'inst-a', 'user-coord');

    const northView = await h.service.openReview(makeLiveCtx('inst-a', 'user-north'), { mode: 'LIVE', reviewId: 'live-1' });
    expect(northView.ok).toBe(true);
    if (northView.ok) {
      const westRule = northView.data.config.sourceRules.find((r) => r.id === 'rule-promised-west');
      expect(westRule?.sourceReference).toMatch(/restricted/i);
      expect(westRule?.sourceReference).not.toContain('account log');
      expect(northView.data.responses.some((r) => r.scope === 'west')).toBe(false);
    }
  });
});
