import { describe, expect, it } from 'vitest';
import { computeBuyerEconomics, price } from '@subtract/engine';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from '../integration/helpers.js';

describe('A2 · November pricing and buyer economics acceptance', () => {
  it('matches 1,320 / 565 / 490 / +75 tie / +90 manual wins by 15 / weekly full 1,240', async () => {
    const h = await createLiveHarness();
    const { config } = await seedLiveRoutine(h, 'nov', 'inst-1', 'user-coord');

    const base = price({ config, startDate: '2026-11-06', count: 4 });
    const orig = base.strategies.find((s) => s.strategyId === 'original')!;
    const manual = base.strategies.find((s) => s.strategyId === 'checks-everywhere')!;
    expect(orig.totalMinutes).toBe(1320);
    expect(manual.totalMinutes).toBe(565);
    expect(base.baseTotalMinutes).toBe(490);

    // +75 one-time setup = exact tie (565 vs 565)
    const tie = computeBuyerEconomics({
      originalPerOccurrence: orig.perPeriodMinutes,
      manualPerOccurrence: manual.perPeriodMinutes,
      targetedPerOccurrence: base.periods.map((p) => p.proposedMinutes!),
      oneTimeSetupMinutes: 75,
      oneTimeValidationMinutes: 0,
      recurringOverheadMinutes: 0,
      missedCheckProbability: 0,
      recoveryMinutesPerMiss: 105,
    });
    expect(tie.netVsManualMinutes).toBe(0);
    expect(tie.targetedAllInTotalMinutes).toBe(565);

    // +90 one-time setup = manual wins by 15 min
    const manualWins = computeBuyerEconomics({
      originalPerOccurrence: orig.perPeriodMinutes,
      manualPerOccurrence: manual.perPeriodMinutes,
      targetedPerOccurrence: base.periods.map((p) => p.proposedMinutes!),
      oneTimeSetupMinutes: 90,
      oneTimeValidationMinutes: 0,
      recurringOverheadMinutes: 0,
      missedCheckProbability: 0,
      recoveryMinutesPerMiss: 105,
    });
    expect(manualWins.winner).toBe('MANUAL');
    expect(manualWins.netVsManualMinutes).toBe(-15);
    expect(manualWins.recommendationText).toMatch(/Manual redesign wins by 15 min/i);

    // Weekly Finance full packs -> 1,240 min (+750) in both ADD and REPLACE
    const financeIds = ['north', 'south', 'east', 'west', 'central'].map((r) => `req-finance-pack-${r}`);
    const coord = makeLiveCtx('inst-1', 'user-coord');
    for (const changeMode of ['ADD', 'REPLACE'] as const) {
      const w = await h.service.previewWording(coord, {
        reviewId: 'nov',
        mode: 'LIVE',
        requirementIds: financeIds,
        changeMode,
        to: { kind: 'EVERY_OCCURRENCE', dates: [], exceptDates: [] },
        startDate: '2026-11-06',
        count: 4,
      });
      expect(w.ok).toBe(true);
      if (w.ok) expect(w.data.preview?.proposedTotalMinutes).toBe(1240);
    }
  });
});
