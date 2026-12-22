import { describe, expect, it } from 'vitest';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from '../integration/helpers.js';

describe('A5 · Scale retrieval & exhaustive role non-leakage security matrix', () => {
  it('retrieves the last case and structured trace cleanly at 151×26 and enforces role non-leakage everywhere', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'sec-r1', 'inst-1', 'user-coord', { withSnapshot: false });
    const coord = makeLiveCtx('inst-1', 'user-coord');
    const regions = ['north', 'south', 'east', 'west', 'central'];
    for (let i = 1; i <= 151; i++) {
      h.jira.addIssue({
        id: `s${i}`,
        key: `SEC-${i}`,
        projectKey: 'OPS',
        summary: `Case ${i}`,
        status: 'Green',
        assigneeId: null,
        labels: [],
        links: [],
        fields: { promised: '2026-12-11', region: regions[i % 5]! },
      });
    }
    let cap = await h.service.capturePage(coord, { commandId: 'sc0', reviewId: 'sec-r1', mode: 'LIVE', historyWeeks: 26, periodKey: '2026-12-04' });
    if (!cap.ok) throw new Error(cap.error.message);
    for (let i = 0; i < 10 && !cap.data.done; i++) {
      cap = await h.service.continueCapture(coord, { commandId: `sc${i + 1}`, reviewId: 'sec-r1', mode: 'LIVE', jobId: cap.data.checkpoint.jobId });
      if (!cap.ok) throw new Error(cap.error.message);
    }
    expect(cap.data.completeness).toBe('COMPLETE');

    const coordView = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'sec-r1' });
    expect(coordView.ok).toBe(true);
    if (!coordView.ok) return;
    expect(coordView.data.evidencePaged).toBe(true);

    // Last case retrieval via evidencePage returns formattedFields + structured traces under budget
    const lastPage = await h.service.evidencePage(coord, {
      reviewId: 'sec-r1',
      mode: 'LIVE',
      periodKey: '2026-12-04',
      offset: 150,
      revision: coordView.data.revision,
      digest: coordView.data.baselineReplay.predictionDigest,
    });
    expect(lastPage.ok).toBe(true);
    if (!lastPage.ok) return;
    expect(lastPage.data.rows).toHaveLength(1);
    expect(lastPage.data.rows[0]!.plans[0]!.state).toBeDefined();
    expect(lastPage.data.rows[0]!.plans[0]!.formattedFields).toBeDefined();
    expect(Buffer.byteLength(JSON.stringify(lastPage))).toBeLessThan(500_000);

    // Create a Decision Record as coordinator and check redaction across roles
    const createdRec = await h.service.createDecisionRecord(coord, {
      commandId: 'dr-sec-1',
      reviewId: 'sec-r1',
      mode: 'LIVE',
      periodKey: '2026-12-04',
      selectedPlanKind: 'smallest',
      summaryNote: 'Coordinator checkpoint',
    });
    expect(createdRec.ok).toBe(true);
    if (!createdRec.ok) return;
    const recordId = createdRec.data.record.recordId;

    // Blind evaluator: zero predictions, zero resilience, zero decision record access, denied evidencePage
    const evalCtx = makeLiveCtx('inst-1', 'user-eval');
    const evalView = await h.service.openReview(evalCtx, { mode: 'LIVE', reviewId: 'sec-r1' });
    expect(evalView.ok).toBe(true);
    if (evalView.ok) {
      expect(evalView.data.resilienceByPeriod).toBeUndefined();
      expect(evalView.data.alternativeDiagnosticsByPeriod).toBeUndefined();
      expect(evalView.data.policyReplay).toBeNull();
      expect(evalView.data.policyPlanByPeriod).toEqual({});
      expect(evalView.data.chosenReplay).toBeNull();
    }
    const evalPage = await h.service.evidencePage(evalCtx, {
      reviewId: 'sec-r1',
      mode: 'LIVE',
      periodKey: '2026-12-04',
      offset: 0,
      revision: coordView.data.revision,
      digest: coordView.data.baselineReplay.predictionDigest,
    });
    expect(evalPage.ok).toBe(false);
    if (!evalPage.ok) expect(evalPage.error.code).toBe('ACCESS_REQUIRED');

    const evalRec = await h.service.getDecisionRecord(evalCtx, { reviewId: 'sec-r1', recordId, mode: 'LIVE' });
    expect(evalRec.ok).toBe(false);
    if (!evalRec.ok) expect(evalRec.error.code).toBe('ACCESS_REQUIRED');

    // Scoped producer (north): cannot see west scope in decision record or resilience
    const northCtx = makeLiveCtx('inst-1', 'user-north');
    const northView = await h.service.openReview(northCtx, { mode: 'LIVE', reviewId: 'sec-r1' });
    expect(northView.ok).toBe(true);
    if (northView.ok) {
      expect(northView.data.resilienceByPeriod).toBeUndefined();
      expect(northView.data.config.subjects.every((s) => s.scope === 'north')).toBe(true);
    }
    const northRec = await h.service.getDecisionRecord(northCtx, { reviewId: 'sec-r1', recordId, mode: 'LIVE' });
    expect(northRec.ok).toBe(true);
    if (northRec.ok) {
      expect(Object.keys(northRec.data.record.payload.modeByScope)).toEqual(['north']);
    }

    // Outsider denied everywhere
    const outsiderCtx = makeLiveCtx('inst-1', 'user-outsider');
    for (const call of [
      () => h.service.openReview(outsiderCtx, { mode: 'LIVE', reviewId: 'sec-r1' }),
      () => h.service.getDecisionRecord(outsiderCtx, { reviewId: 'sec-r1', recordId, mode: 'LIVE' }),
      () => h.service.listAdjudications(outsiderCtx, { reviewId: 'sec-r1', mode: 'LIVE' }),
    ]) {
      const r = await call();
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('ACCESS_REQUIRED');
    }
  });
});
