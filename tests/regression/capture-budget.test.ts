import { describe, expect, it } from 'vitest';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from '../integration/helpers.js';

const coord = makeLiveCtx('inst-1', 'user-coord');

/** Measures capture time and view payload size for 151 issues against the in-memory adapters (not a live site). */
describe('Capture budget · 151 issues', () => {
  it.each([[151,1],[151,26],[1001,8]])('A10 bounds %i issues × %i weeks', async (size,historyWeeks) => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'budget', 'inst-1', 'user-coord', { withSnapshot: false });
    const regions = ['north', 'south', 'east', 'west', 'central'];
    for (let i = 1; i <= size; i++) {
      h.jira.addIssue({ id: `b${i}`, key: `OPS-${i}`, projectKey: 'OPS', summary: `Account ${i}`, status: 'Green', assigneeId: null, labels: [], links: [], fields: { promised: '2026-12-11', region: regions[i % 5]! } });
    }
    const t0 = performance.now();
    let res = await h.service.capturePage(coord, { commandId: 'cap0', reviewId: 'budget', mode: 'LIVE', historyWeeks, periodKey: '2026-12-04' });
    if (!res.ok) throw new Error(res.error.message);
    for (let i = 0; i < 30 && !res.data.done; i++) {
      res = await h.service.continueCapture(coord, { commandId: `cap${i + 1}`, reviewId: 'budget', mode: 'LIVE', jobId: res.data.checkpoint.jobId });
      if (!res.ok) throw new Error(res.error.message);
    }
    const captureMs = performance.now() - t0;
    expect(Buffer.byteLength(JSON.stringify(res))).toBeLessThan(4_500_000);
    expect(res.data.completeness).toBe('COMPLETE');
    const v = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'budget' });
    if (!v.ok) throw new Error(v.error.message);
    const bytes = Buffer.byteLength(JSON.stringify(v));
    console.info(`[budget] ${size} × ${historyWeeks} capture (in-memory adapters): ${Math.round(captureMs)} ms, review payload ${(bytes / 1024).toFixed(0)} KiB`);
    if(historyWeeks>1){
      const page=await h.service.evidencePage(coord,{reviewId:'budget',periodKey:'2026-12-04',offset:size-1,revision:v.data.revision,digest:v.data.baselineReplay.predictionDigest});
      expect(page.ok && page.data.rows[0]?.plans[0]?.state).toBeDefined();
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(500000);
    }
    expect(captureMs).toBeLessThan(10_000);
    expect(bytes).toBeLessThan(historyWeeks===1?1_500_000:3_500_000);
  });
});
