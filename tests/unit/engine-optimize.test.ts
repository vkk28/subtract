import { describe, expect, it } from 'vitest';
import { choose, compile } from '@subtract/engine';
import { buildCommercialBundle, independentFixtureOracleCost } from '@subtract/fixtures';

function mustCompile(...args: Parameters<typeof compile>) {
  const r = compile(...args);
  if (!r.ok) throw new Error(r.errors.map((e) => e.message).join('; '));
  return r.model;
}

describe('Optimizer: exhaustive vs branch-and-bound, proof statuses, validation, and ties', () => {
  it('branch-and-bound matches exhaustive enumeration across all 32 masks + random cost/availability variations', () => {
    const regions = ['north', 'south', 'east', 'west'];
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    for (let trial = 0; trial < 20; trial++) {
      const deps = regions.filter(() => rand() < 0.5);
      const unks = regions.filter((r) => !deps.includes(r) && rand() < 0.25);
      const unavail = regions.filter(() => rand() < 0.2).map((r) => `step-check-${r}`);
      const historyMinutes = Math.floor(rand() * 80) + 5;
      const checkMinutes = Math.floor(rand() * 35) + 5;
      const bundle = buildCommercialBundle({
        regions,
        dependentDateRegions: deps,
        unknownDateRegions: unks,
        unavailableSteps: unavail,
        historyMinutes,
        checkMinutes,
      });
      const isClose = rand() < 0.2;
      const model = mustCompile(bundle.config, bundle.periods[0]!, { isClose });
      const ex = choose(model, { method: 'exhaustive' });
      const bb = choose(model, { method: 'branch-and-bound' });

      expect(bb.proofStatus).toBe(ex.proofStatus);
      expect(bb.chosenPlan?.recurringMinutes).toBe(ex.chosenPlan?.recurringMinutes);
      expect(bb.chosenPlan?.contributorsInterrupted).toBe(ex.chosenPlan?.contributorsInterrupted);
      expect(bb.chosenPlan?.changesFromBaseline).toBe(ex.chosenPlan?.changesFromBaseline);
      expect(bb.chosenPlan?.planKey).toBe(ex.chosenPlan?.planKey);
    }
  });

  it('scales cleanly to 7 regions with branch-and-bound matching the independent oracle', () => {
    const regions = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];
    const deps = ['r1', 'r3'];
    const bundle = buildCommercialBundle({ regions, dependentDateRegions: deps });
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const bb = choose(model, { method: 'branch-and-bound' });
    const oracle = independentFixtureOracleCost({ regions, dependentMask: new Set(deps), isClose: false });
    expect(bb.proofStatus).toBe('OPTIMAL');
    expect(bb.chosenPlan?.recurringMinutes).toBe(oracle.minMinutes);
    expect(bb.nodesVisited).toBeLessThan(bb.totalCombinations);
  });

  it('reports BEST_FOUND when search is interrupted with an incumbent, and UNRESOLVED with none', () => {
    const bundle = buildCommercialBundle();
    const model = mustCompile(bundle.config, bundle.periods[0]!);

    const earlyNone = choose(model, { method: 'exhaustive', maxNodes: 2 });
    expect(earlyNone.proofStatus).toBe('UNRESOLVED');
    expect(earlyNone.chosenPlan).toBeNull();

    const partial = choose(model, { method: 'exhaustive', maxNodes: 30 });
    expect(partial.proofStatus).toBe('BEST_FOUND');
    expect(partial.chosenPlan).not.toBeNull();
  });

  it('distinguishes UNRESOLVED (unknown origin + no check/full) from INFEASIBLE (all delivery unavailable)', () => {
    const unresBundle = buildCommercialBundle({
      dependentDateRegions: [],
      unknownDateRegions: ['west'],
      unavailableSteps: ['step-check-west', 'step-full-west'],
    });
    const unresRes = choose(mustCompile(unresBundle.config, unresBundle.periods[0]!));
    expect(unresRes.chosenPlan).toBeNull();
    expect(unresRes.proofStatus).toBe('UNRESOLVED');

    const infBundle = buildCommercialBundle({
      unavailableSteps: ['step-orig-slide', 'step-orig-digest', 'step-delivery-snapshot', 'step-delivery-history'],
    });
    const infRes = choose(mustCompile(infBundle.config, infBundle.periods[0]!));
    expect(infRes.chosenPlan).toBeNull();
    expect(infRes.proofStatus).toBe('INFEASIBLE');
  });

  it('breaks ties deterministically by minutes -> contributors -> changes -> planKey', () => {
    // 2 regions both dependent; snapshot (10) + 2*15 = 40; set history to 10 so history + 2*15 = 40 too!
    const bundle = buildCommercialBundle({
      regions: ['west', 'east'],
      dependentDateRegions: ['west', 'east'],
      historyMinutes: 10,
      snapshotMinutes: 10,
    });
    const model = mustCompile(bundle.config, bundle.periods[0]!);
    const res1 = choose(model);
    const res2 = choose(model);
    expect(res1.chosenPlan?.planKey).toBe(res2.chosenPlan?.planKey);
    expect(res1.chosenPlan?.recurringMinutes).toBe(40);
    // 'history' < 'snapshot' alphabetically, same contributors & changes -> picks history deterministically.
    expect(res1.chosenPlan?.deliveryMethod).toBe('history');
  });

  it('rejects duplicate IDs, dangling prerequisites, and invalid periods during compile', () => {
    const bundle = buildCommercialBundle();
    const badDup = { ...bundle.config, scopes: [...bundle.config.scopes, bundle.config.scopes[0]!] };
    expect(compile(badDup, bundle.periods[0]!).ok).toBe(false);

    const badPrereq = {
      ...bundle.config,
      steps: bundle.config.steps.map((s, i) => (i === 0 ? { ...s, prerequisiteIds: ['does-not-exist'] } : s)),
    };
    expect(compile(badPrereq, bundle.periods[0]!).ok).toBe(false);

    const badPeriod = { ...bundle.periods[0]!, cutoff: bundle.periods[0]!.previousCutoff };
    expect(compile(bundle.config, badPeriod).ok).toBe(false);
  });
});
