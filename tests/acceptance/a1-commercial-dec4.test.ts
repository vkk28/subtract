import { describe, expect, it } from 'vitest';
import { createLiveHarness, makeLiveCtx, seedLiveRoutine } from '../integration/helpers.js';

describe('A1 · Commercial Dec 4 acceptance matrix', () => {
  it('45m drops Harbor/keeps Beacon, 60m restores Harbor without Jira writes, missing West reply is not negative, close is 310m, diagnostics are 7/8 vs 6/8 vs 8/8', async () => {
    const h = await createLiveHarness({ nowIso: '2026-12-04T14:30:00Z' });
    await seedLiveRoutine(h, 'dec4', 'inst-1', 'user-coord');
    const coord = makeLiveCtx('inst-1', 'user-coord');
    const jiraWritesBefore = h.jira.issues.size;

    const opened = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'dec4' });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const v = opened.data;

    expect(v.planResult.baselinePlan.recurringMinutes).toBe(330);
    expect(v.planResult.bestRejectedShortcut?.recurringMinutes).toBe(45);
    expect(v.planResult.chosenPlan?.recurringMinutes).toBe(60);

    const dec4Naive = v.naiveReplay.periods.find((p) => p.periodKey === '2026-12-04')!;
    const dec4Chosen = v.chosenReplay!.periods.find((p) => p.periodKey === '2026-12-04')!;
    const movedId = v.config.obligations.find((o) => o.kind === 'CHANGED_IN_WINDOW')!.id;
    const blockedId = v.config.obligations.find((o) => o.kind === 'CURRENT_STATE_EQUALS')!.id;
    const harbor = v.config.subjects.find((s) => s.label.includes('Harbor'))!;
    const beacon = v.config.subjects.find((s) => s.label.includes('Beacon'))!;

    // 45m drops Harbor (date change), keeps Beacon (status = Blocked)
    expect(dec4Naive.predictedByObligation[movedId]).not.toContain(harbor.id);
    expect(dec4Naive.predictedByObligation[blockedId]).toContain(beacon.id);

    // 60m restores Harbor without updating Jira
    expect(dec4Chosen.predictedByObligation[movedId]).toContain(harbor.id);
    expect(h.jira.issues.size).toBe(jiraWritesBefore);

    // Month-end close date (2026-11-27) switches to 310 min in per-date policy
    const nov27 = v.policyPlanByPeriod?.['2026-11-27'];
    expect(nov27?.isClose).toBe(true);
    expect(nov27?.recurringMinutes).toBe(310);

    // Diagnostics stay strictly separate: naive shortcut 7/8, ordinary rules 8/8, close-enforced 6/8, per-date policy 8/8
    expect(v.naiveComparison?.matchingListPeriods).toBe(7);
    expect(v.naiveComparison?.totalPeriods).toBe(8);
    expect(v.validationDiagnostics?.ordinaryRules?.passingOverallPeriods).toBe(8);
    expect(v.validationDiagnostics?.closeRulesEnforced?.passingOverallPeriods).toBe(6);
    expect(v.validationDiagnostics?.closeRulesEnforced?.failingPeriods).toEqual(['2026-10-30', '2026-11-27']);
    expect(v.validationDiagnostics?.perDatePolicy?.passingOverallPeriods).toBe(8);

    // Missing West reply does NOT turn into a negative / empty confirmation
    const missing = await h.service.rehearse(coord, {
      reviewId: 'dec4',
      mode: 'LIVE',
      overrides: { missingReplyKeys: ['2026-12-04::west'] },
    });
    expect(missing.ok).toBe(true);
    if (!missing.ok) return;
    const mDec4 = missing.data.chosenReplay!.periods.find((p) => p.periodKey === '2026-12-04')!;
    expect(mDec4.evidenceComplete).toBe(false);
    expect(mDec4.replyIssues.some((ri) => ri.scope === 'west')).toBe(true);
    expect(mDec4.predictedByObligation[movedId]).not.toContain(harbor.id);
  });
});
