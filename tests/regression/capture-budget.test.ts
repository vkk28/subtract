import { describe, expect, it } from 'vitest';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from '../integration/helpers.js';

const coord = makeLiveCtx('inst-1', 'user-coord');

/** Measures capture time and view payload size for 151 issues against the in-memory adapters (not a live site). */
describe('Capture budget · 151 issues', () => {
  it('completes within budget and the review payload stays small', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'budget', 'inst-1', 'user-coord', { withSnapshot: false });
    const regions = ['north', 'south', 'east', 'west', 'central'];
    for (let i = 1; i <= 151; i++) {
      h.jira.addIssue({ id: `b${i}`, key: `OPS-${i}`, projectKey: 'OPS', summary: `Account ${i}`, status: 'Green', assigneeId: null, labels: [], links: [], fields: { promised: '2026-12-11', region: regions[i % 5]! } });
    }
    const t0 = performance.now();
    let res = await h.service.capturePage(coord, { commandId: 'cap0', reviewId: 'budget', mode: 'LIVE', periodKey: '2026-12-04' });
    if (!res.ok) throw new Error(res.error.message);
    for (let i = 0; i < 10 && !res.data.done; i++) {
      res = await h.service.continueCapture(coord, { commandId: `cap${i + 1}`, reviewId: 'budget', mode: 'LIVE', jobId: res.data.checkpoint.jobId });
      if (!res.ok) throw new Error(res.error.message);
    }
    const captureMs = performance.now() - t0;
    expect(res.data.completeness).toBe('COMPLETE');
    const v = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'budget' });
    if (!v.ok) throw new Error(v.error.message);
    const bytes = Buffer.byteLength(JSON.stringify(v.data));
    console.info(`[budget] 151-issue capture (in-memory adapters): ${Math.round(captureMs)} ms, review payload ${(bytes / 1024).toFixed(0)} KiB`);
    expect(captureMs).toBeLessThan(10_000);
    expect(bytes).toBeLessThan(1_500_000);
  });
});
