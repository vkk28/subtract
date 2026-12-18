import { describe, expect, it } from 'vitest';
import {
  buildWeeklyCalendar,
  choose,
  compile,
  constructCounterfactual,
  countTotalCombinations,
  evaluateCandidate,
  price,
  replay,
  score,
} from '@subtract/engine';
import {
  buildCommercialBundle,
  DEFAULT_REGIONS,
  independentFixtureOracleCost,
} from '@subtract/fixtures';
import { buildCommercialReference, COMMERCIAL_REFERENCE_RAW } from '@subtract/fixtures/reference';
import type { EventRecord } from '@subtract/contracts';

function mustCompile(...args: Parameters<typeof compile>) {
  const res = compile(...args);
  if (!res.ok) {
    throw new Error(`Compile failed: ${res.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`);
  }
  return res.model;
}

describe('Engine golden tests (G01–G15)', () => {
  it('G01: Assume all historical date edits are independent -> 45 min, 8/8 matching Fridays, hypothetical', () => {
    const bundle = buildCommercialBundle();
    const ref = buildCommercialReference();
    const ordinaryPeriod = bundle.periods[0]!; // 2026-10-16 (not close)
    const model = mustCompile(bundle.config, ordinaryPeriod, { assumeAllIndependent: true });

    const planRes = choose(model);
    expect(planRes.hypothetical).toBe(true);
    expect(planRes.proofStatus).toBe('OPTIMAL');
    expect(planRes.chosenPlan?.recurringMinutes).toBe(45);
    expect(planRes.chosenPlan?.deliveryMethod).toBe('history');
    expect(planRes.blockReasons.some((r) => /hypothetical/i.test(r))).toBe(true);

    const rep = replay(planRes.chosenPlan!, model, bundle.baseline, bundle.events, bundle.responses, bundle.periods);
    expect(rep.hypothetical).toBe(true);
    const comp = score(rep.periods, ref);
    expect(comp.matchingListPeriods).toBe(8);
    expect(comp.totalPeriods).toBe(8);
    expect(comp.allListsEqual).toBe(true);
    // Hypothetical run is NEVER complete/authorizable evidence.
    expect(rep.allEvidenceComplete).toBe(false);
    expect(comp.allOverallPass).toBe(false);
  });

  it('G02: Remove West prep and its edit from history-only review -> 7/8 match, Dec 4 misses Harbor, keeps Beacon, West gap on all 8 Fridays', () => {
    const bundle = buildCommercialBundle();
    const ref = buildCommercialReference();
    const ordinaryPeriod = bundle.periods[0]!;
    const model = mustCompile(bundle.config, ordinaryPeriod);

    const historyOnly = evaluateCandidate(model, {
      delivery: 'history',
      'scope:north': 'skip',
      'scope:south': 'skip',
      'scope:east': 'skip',
      'scope:west': 'skip',
      'scope:central': 'skip',
    });
    expect(historyOnly.recurringMinutes).toBe(45);
    expect(historyOnly.feasible).toBe(false);

    const rep = replay(historyOnly, model, bundle.baseline, bundle.events, bundle.responses, bundle.periods);
    const comp = score(rep.periods, ref);
    expect(comp.matchingListPeriods).toBe(7);
    expect(comp.totalPeriods).toBe(8);
    expect(comp.passingOverallPeriods).toBe(0);

    for (const p of rep.periods) {
      expect(p.coverageSatisfied).toBe(false);
      expect(p.coverage.uncoveredRequirements.some((g) => g.scope === 'west' && g.predicate === 'moved')).toBe(true);
    }

    const dec4 = comp.periods.find((p) => p.periodKey === '2026-12-04')!;
    expect(dec4.listsEqual).toBe(false);
    expect(dec4.byObligation.blocked?.predicted).toEqual(['PROJ-102']); // Beacon retained
    expect(dec4.byObligation.blocked?.listsEqual).toBe(true);
    expect(dec4.byObligation.moved?.predicted).toEqual([]);
    expect(dec4.byObligation.moved?.missing).toEqual(['PROJ-104']); // Harbor missed
  });

  it('G03: Optimize ordinary Friday with confirmed West dependency -> 60 min (history + West check + 4 skips), 8/8 weekly lists match', () => {
    const bundle = buildCommercialBundle();
    const ref = buildCommercialReference();
    const model = mustCompile(bundle.config, bundle.periods[0]!);

    const planRes = choose(model);
    expect(planRes.proofStatus).toBe('OPTIMAL');
    expect(planRes.chosenPlan?.recurringMinutes).toBe(60);
    expect(planRes.chosenPlan?.deliveryMethod).toBe('history');
    expect(planRes.chosenPlan?.modeByScope).toEqual({
      north: 'SKIP',
      south: 'SKIP',
      east: 'SKIP',
      west: 'CHECK',
      central: 'SKIP',
    });
    expect(planRes.bestRejectedShortcut?.recurringMinutes).toBe(45);

    const rep = replay(planRes.chosenPlan!, model, bundle.baseline, bundle.events, bundle.responses, bundle.periods);
    const comp = score(rep.periods, ref);
    expect(comp.matchingListPeriods).toBe(8);
    expect(comp.allCoverageSatisfied).toBe(true);
    expect(comp.allEvidenceComplete).toBe(true);
    expect(comp.allOverallPass).toBe(true);
  });

  it('G04: Drop just one original output -> 330 -> 315 min, all five shared inputs remain', () => {
    const bundle = buildCommercialBundle();
    const model = mustCompile(bundle.config, bundle.periods[0]!);

    const both = evaluateCandidate(model, model.baselineChoices);
    expect(both.recurringMinutes).toBe(330);

    const digestOnly = evaluateCandidate(model, {
      ...model.baselineChoices,
      delivery: 'digest',
    });
    expect(digestOnly.recurringMinutes).toBe(315);
    expect(digestOnly.retainedStepIds.filter((s) => s.startsWith('step-full-'))).toHaveLength(5);

    const slideOnly = evaluateCandidate(model, {
      ...model.baselineChoices,
      delivery: 'slide',
    });
    expect(slideOnly.recurringMinutes).toBe(315);
    expect(slideOnly.retainedStepIds.filter((s) => s.startsWith('step-full-'))).toHaveLength(5);
  });

  it('G05: Require all packs for Finance (close) -> 310 min (5 full packs + snapshot, no double charge)', () => {
    const bundle = buildCommercialBundle();
    const closePeriod = bundle.periods.find((p) => p.key === '2026-11-27')!;
    expect(closePeriod.isClose).toBe(true);
    const model = mustCompile(bundle.config, closePeriod);

    const planRes = choose(model);
    expect(planRes.proofStatus).toBe('OPTIMAL');
    expect(planRes.chosenPlan?.recurringMinutes).toBe(310);
    expect(planRes.chosenPlan?.deliveryMethod).toBe('snapshot');
    expect(Object.values(planRes.chosenPlan!.modeByScope).every((m) => m === 'FULL')).toBe(true);
    expect(planRes.chosenPlan?.retainedStepIds.filter((s) => s.startsWith('step-check-'))).toHaveLength(0);
  });

  it('G06: Mark West short check unavailable -> 105 min (full West + history review)', () => {
    const bundle = buildCommercialBundle({ unavailableSteps: ['step-check-west'] });
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const planRes = choose(model);
    expect(planRes.proofStatus).toBe('OPTIMAL');
    expect(planRes.chosenPlan?.recurringMinutes).toBe(105);
    expect(planRes.chosenPlan?.deliveryMethod).toBe('history');
    expect(planRes.chosenPlan?.modeByScope.west).toBe('FULL');
  });

  it('G07: Make East origin unknown while West depends on prep -> 75 min (history + West check + East check)', () => {
    const bundle = buildCommercialBundle({ unknownDateRegions: ['east'] });
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const planRes = choose(model);
    expect(planRes.proofStatus).toBe('OPTIMAL');
    expect(planRes.chosenPlan?.recurringMinutes).toBe(75);
    expect(planRes.chosenPlan?.deliveryMethod).toBe('history');
    expect(planRes.chosenPlan?.modeByScope.west).toBe('CHECK');
    expect(planRes.chosenPlan?.modeByScope.east).toBe('CHECK');
  });

  it('G08: Make North, East, West dependent -> 85 min (all 5 checks + snapshot beats history + 3 checks at 90)', () => {
    const bundle = buildCommercialBundle({ dependentDateRegions: ['north', 'east', 'west'] });
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const planRes = choose(model);
    expect(planRes.proofStatus).toBe('OPTIMAL');
    expect(planRes.chosenPlan?.recurringMinutes).toBe(85);
    expect(planRes.chosenPlan?.deliveryMethod).toBe('snapshot');
    expect(Object.values(planRes.chosenPlan!.modeByScope).every((m) => m === 'CHECK')).toBe(true);
  });

  it('G09: Change history review effort to 10 min -> 25 min with West check', () => {
    const bundle = buildCommercialBundle({ historyMinutes: 10 });
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const planRes = choose(model);
    expect(planRes.proofStatus).toBe('OPTIMAL');
    expect(planRes.chosenPlan?.recurringMinutes).toBe(25);
    expect(planRes.chosenPlan?.deliveryMethod).toBe('history');
    expect(planRes.chosenPlan?.modeByScope.west).toBe('CHECK');
  });

  it('G10: Change Harbor back to Dec 11 on Dec 3 in independent branch -> Harbor remains in moved set', () => {
    const bundle = buildCommercialBundle({ dependentDateRegions: [] });
    const reversalEvent: EventRecord = {
      id: 'ev-2026-12-04-reversal',
      subjectId: 'PROJ-104',
      source: 'sample-jira',
      sourceRevision: 'rev-reversal',
      entryPosition: 0,
      field: 'promised',
      oldValue: '2026-12-18',
      newValue: '2026-12-11',
      occurredAt: '2026-12-03T10:00:00Z',
      observableAt: '2026-12-03T10:00:00Z',
      recordedAt: '2026-12-03T10:00:00Z',
      sourceSequence: 999,
      isIndependentAbsoluteObservation: false,
    };
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const planRes = choose(model);
    const rep = replay(planRes.chosenPlan!, model, bundle.baseline, [...bundle.events, reversalEvent], bundle.responses, bundle.periods);
    const dec4 = rep.periods.find((p) => p.periodKey === '2026-12-04')!;
    expect(dec4.predictedByObligation.moved).toEqual(['PROJ-104']);
    expect(dec4.finalState['PROJ-104']?.fields.promised?.value).toBe('2026-12-11');
  });

  it('G11: Replace one required quiet West reply with null -> missing evidence blocks approval/pass', () => {
    const bundle = buildCommercialBundle();
    const ref = buildCommercialReference();
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const planRes = choose(model);
    // Remove West's quiet reply on 2026-10-16 (where no customer actually moved!)
    const responses = bundle.responses.filter((r) => !(r.periodKey === '2026-10-16' && r.scope === 'west'));
    const rep = replay(planRes.chosenPlan!, model, bundle.baseline, bundle.events, responses, bundle.periods);
    const oct16 = rep.periods.find((p) => p.periodKey === '2026-10-16')!;
    expect(oct16.evidenceComplete).toBe(false);
    expect(oct16.replyIssues.some((i) => i.code === 'REPLY_MISSING' && i.scope === 'west')).toBe(true);
    const comp = score(rep.periods, ref);
    expect(comp.periods.find((p) => p.periodKey === '2026-10-16')!.listsEqual).toBe(true);
    expect(comp.periods.find((p) => p.periodKey === '2026-10-16')!.overallPass).toBe(false);
    expect(comp.allOverallPass).toBe(false);
  });

  it('G12: Alter only an expected answer -> identical plan and prediction hash; only evaluation changes', () => {
    const bundle = buildCommercialBundle();
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const planA = choose(model);
    const repA = replay(planA.chosenPlan!, model, bundle.baseline, bundle.events, bundle.responses, bundle.periods);

    const nonsenseRef = buildCommercialReference({
      overrideRaw: COMMERCIAL_REFERENCE_RAW.map(([d]) => [d, ['NONSENSE-1'], ['NONSENSE-2']]),
    });
    const realRef = buildCommercialReference();

    const planB = choose(model);
    const repB = replay(planB.chosenPlan!, model, bundle.baseline, bundle.events, bundle.responses, bundle.periods);
    expect(planA.chosenPlan?.planKey).toBe(planB.chosenPlan?.planKey);
    expect(planA.chosenPlan?.planHash).toBe(planB.chosenPlan?.planHash);
    expect(repA.predictionDigest).toBe(repB.predictionDigest);

    const compReal = score(repA.periods, realRef);
    const compNonsense = score(repB.periods, nonsenseRef);
    expect(compReal.allOverallPass).toBe(true);
    expect(compNonsense.matchingListPeriods).toBe(0);
    expect(compNonsense.allOverallPass).toBe(false);
  });

  it('G13: Count all combinations before coverage filtering -> ordinary 489, close 5', () => {
    const bundle = buildCommercialBundle();
    const ordinaryModel = mustCompile(bundle.config, bundle.periods[0]!);
    expect(countTotalCombinations(ordinaryModel)).toBe(489);

    const closeModel = mustCompile(bundle.config, bundle.periods.find((p) => p.key === '2026-11-27')!);
    expect(countTotalCombinations(closeModel)).toBe(5);
  });

  it('G14: Price Nov 6, 13, 20, 27 with close on 27th -> 1320, 1240, 565, 490 (diffs 830, 750, 75)', () => {
    const bundle = buildCommercialBundle();
    const result = price({
      config: bundle.config,
      startDate: '2026-11-06',
      count: 4,
    });
    expect(result.periods.map((p) => p.localDate)).toEqual(['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27']);
    expect(result.periods.map((p) => p.isClose)).toEqual([false, false, false, true]);

    const byId = new Map(result.strategies.map((s) => [s.strategyId, s]));
    expect(byId.get('original')?.totalMinutes).toBe(1320);
    expect(byId.get('all-full-snapshot')?.totalMinutes).toBe(1240);
    expect(byId.get('checks-everywhere')?.totalMinutes).toBe(565);
    expect(byId.get('targeted')?.totalMinutes).toBe(490);
    expect(byId.get('original')?.deltaVsProposed).toBe(830);
    expect(byId.get('all-full-snapshot')?.deltaVsProposed).toBe(750);
    expect(byId.get('checks-everywhere')?.deltaVsProposed).toBe(75);
  });

  it('G15: Make Jira date itself a required weekly deliverable for West -> question alone cannot cover it', () => {
    const bundle = buildCommercialBundle({ requireWestJiraDateDeliverable: true });
    const model = mustCompile(bundle.config, bundle.periods[0]!);

    const checkOnly = evaluateCandidate(model, {
      delivery: 'history',
      'scope:north': 'skip',
      'scope:south': 'skip',
      'scope:east': 'skip',
      'scope:west': 'check',
      'scope:central': 'skip',
    });
    expect(checkOnly.feasible).toBe(false);
    expect(checkOnly.coverage.uncoveredRequirements.some((g) => g.requirementId === 'req-jira-date-deliverable-west')).toBe(true);

    const planRes = choose(model);
    expect(planRes.proofStatus).toBe('OPTIMAL');
    expect(planRes.chosenPlan?.recurringMinutes).toBe(105);
    expect(planRes.chosenPlan?.modeByScope.west).toBe('FULL');

    // If West full is also unavailable, block (INFEASIBLE).
    const blockedBundle = buildCommercialBundle({
      requireWestJiraDateDeliverable: true,
      unavailableSteps: ['step-full-west'],
    });
    const blockedModel = mustCompile(blockedBundle.config, blockedBundle.periods[0]!);
    const blockedRes = choose(blockedModel);
    expect(blockedRes.chosenPlan).toBeNull();
    expect(blockedRes.proofStatus).toBe('INFEASIBLE');
  });

  it('64 independent oracle comparisons across all 32 independence masks × close on/off', () => {
    const baseBundle = buildCommercialBundle();
    const ordPeriod = baseBundle.periods[0]!;
    const closePeriod = baseBundle.periods.find((p) => p.key === '2026-11-27')!;
    let comparisons = 0;

    for (let mask = 0; mask < 32; mask++) {
      const deps: string[] = [];
      for (let bit = 0; bit < DEFAULT_REGIONS.length; bit++) {
        if ((mask & (1 << bit)) !== 0) deps.push(DEFAULT_REGIONS[bit]!);
      }
      const bundle = buildCommercialBundle({ dependentDateRegions: deps });
      for (const isClose of [false, true]) {
        const model = mustCompile(bundle.config, isClose ? closePeriod : ordPeriod, { isClose });
        const solverRes = choose(model);
        const oracle = independentFixtureOracleCost({
          regions: DEFAULT_REGIONS,
          dependentMask: new Set(deps),
          isClose,
        });
        expect(solverRes.proofStatus).toBe('OPTIMAL');
        expect(solverRes.chosenPlan?.recurringMinutes).toBe(oracle.minMinutes);
        comparisons++;
      }
    }
    expect(comparisons).toBe(64);
  });

  it('Constructed comparison proves Harbor moved vs unchanged are indistinguishable without West check and separated by it', () => {
    const bundle = buildCommercialBundle();
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const naive = evaluateCandidate(model, {
      delivery: 'history',
      'scope:north': 'skip',
      'scope:south': 'skip',
      'scope:east': 'skip',
      'scope:west': 'skip',
      'scope:central': 'skip',
    });
    const repaired = choose(model).chosenPlan!;
    const harborEvent = bundle.events.find((e) => e.subjectId === 'PROJ-104' && e.field === 'promised')!;
    const cf = constructCounterfactual({
      model,
      naivePlan: naive,
      repairedPlan: repaired,
      baseline: bundle.baseline,
      events: bundle.events,
      responses: bundle.responses,
      periods: bundle.periods,
      targetPeriodKey: '2026-12-04',
      targetSubjectId: 'PROJ-104',
      targetEventId: harborEvent.id,
    });
    expect(cf.worldB.isConstructed).toBe(true);
    expect(cf.indistinguishableWithoutCheck).toBe(true);
    expect(cf.separatedByCheck).toBe(true);
    expect(cf.worldA.visibleStatus).toBe(cf.worldB.visibleStatus);
    expect(cf.worldA.visibleDate).toBe(cf.worldB.visibleDate);
    expect(cf.worldA.visibleHistory).toEqual(cf.worldB.visibleHistory);
    expect(cf.worldA.repairedPredictedMoved).toBe(true);
    expect(cf.worldB.repairedPredictedMoved).toBe(false);
  });

  it('Renaming and reordering items preserves identical results following the data', () => {
    const renames = {
      'PROJ-101': { id: 'ALPHA-1', key: 'ALPHA-1', label: 'Cedar' },
      'PROJ-102': { id: 'ALPHA-2', key: 'ALPHA-2', label: 'Lantern' },
      'PROJ-103': { id: 'ALPHA-3', key: 'ALPHA-3', label: 'Birch' },
      'PROJ-104': { id: 'ALPHA-4', key: 'ALPHA-4', label: 'Cove' },
      'PROJ-105': { id: 'ALPHA-5', key: 'ALPHA-5', label: 'Alder' },
    };
    const bundle = buildCommercialBundle({
      itemRenames: renames,
      scopeRenames: { west: 'Pacific', north: 'Nordic' },
      reverseItems: true,
    });
    const idMap = Object.fromEntries(Object.entries(renames).map(([k, v]) => [k, v.id]));
    const ref = buildCommercialReference({ idMap });
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const planRes = choose(model);
    expect(planRes.chosenPlan?.recurringMinutes).toBe(60);

    const naive = evaluateCandidate(model, {
      delivery: 'history',
      'scope:north': 'skip',
      'scope:south': 'skip',
      'scope:east': 'skip',
      'scope:west': 'skip',
      'scope:central': 'skip',
    });
    const naiveComp = score(replay(naive, model, bundle.baseline, bundle.events, bundle.responses, bundle.periods).periods, ref);
    expect(naiveComp.matchingListPeriods).toBe(7);
    expect(naiveComp.periods.find((p) => p.periodKey === '2026-12-04')!.byObligation.moved?.missing).toEqual(['ALPHA-4']);

    const repComp = score(replay(planRes.chosenPlan!, model, bundle.baseline, bundle.events, bundle.responses, bundle.periods).periods, ref);
    expect(repComp.allOverallPass).toBe(true);
  });

  it('Calendar helper builds expected 4 Fridays starting Nov 6 2026', () => {
    const cal = buildWeeklyCalendar('2026-11-06', 4, { zone: 'UTC', cutoff: '13:00', delivery: '17:00' });
    expect(cal.map((c) => c.localDate)).toEqual(['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27']);
  });
});
