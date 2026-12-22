import { comparePlans, evaluateCandidate } from './optimize';
import type { CandidatePlan, PlanningModel } from './types';

/**
 * Simple, independent exhaustive reference enumerator for small instances.
 * Walks every choice combination with zero pruning heuristics so tests can cross-check
 * both exhaustive and branch-and-bound results of `choose()` and any claimed minimal repair.
 */
export function exhaustiveOracleChoose(model: PlanningModel): {
  totalChecked: number;
  feasibleCount: number;
  bestFeasible: CandidatePlan | null;
  cheapestRejected: CandidatePlan | null;
} {
  const groups = model.choiceGroups;
  const selected: Record<string, string> = {};
  let totalChecked = 0;
  let feasibleCount = 0;
  let bestFeasible: CandidatePlan | null = null;
  let cheapestRejected: CandidatePlan | null = null;

  const isStructurallyValid = (): boolean => {
    for (const g of groups) {
      const oid = selected[g.id];
      const opt = g.options.find((o) => o.id === oid);
      if (!opt) return false;
      const forced = model.forcedChoices[g.id];
      if (forced !== undefined && opt.id !== forced) return false;
      const forcedMode = model.forcedScopeModes.get(g.id);
      if (forcedMode !== undefined && opt.mode !== forcedMode) return false;
      for (const [targetKey, reqMode] of Object.entries(opt.requiresGroupModes)) {
        for (const otherG of groups) {
          const otherOpt = otherG.options.find((o) => o.id === selected[otherG.id]);
          if (!otherOpt) continue;
          if (targetKey === otherG.id || (targetKey === '*' && otherG.kind === 'SCOPE_INPUT')) {
            if (otherOpt.mode !== reqMode) return false;
          }
        }
      }
    }
    return true;
  };

  const dfs = (idx: number): void => {
    if (idx === groups.length) {
      if (!isStructurallyValid()) return;
      totalChecked++;
      const cand = evaluateCandidate(model, selected, false, false);
      if (cand.feasible) {
        feasibleCount++;
        if (!bestFeasible || comparePlans(cand, bestFeasible) < 0) bestFeasible = cand;
      } else if (cand.available) {
        if (!cheapestRejected || comparePlans(cand, cheapestRejected) < 0) cheapestRejected = cand;
      }
      return;
    }
    const g = groups[idx]!;
    for (const opt of g.options) {
      selected[g.id] = opt.id;
      dfs(idx + 1);
    }
    delete selected[g.id];
  };

  dfs(0);
  return { totalChecked, feasibleCount, bestFeasible, cheapestRejected };
}
