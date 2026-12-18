import type { EffortEntry } from '@subtract/contracts';

export interface CasePair {
  subjectId: string;
  action: string;
  assigned?: boolean;
  acknowledged?: boolean;
  acknowledgedOnTime?: boolean;
  contacted?: boolean;
}

export interface ImpactInput {
  originalCostMinutes: number;
  bestManualCostMinutes: number;
  effortEntries: ReadonlyArray<EffortEntry>;
  expectedCases: ReadonlyArray<CasePair>;
  predictedCases: ReadonlyArray<CasePair>;
  evidenceComplete: boolean;
  unresolvedWorkReasons?: string[];
}

export interface ImpactSummary {
  /** Deduplicated effort totals separated by category and phase. */
  totalsByCategory: {
    ESTIMATED: number;
    MODELED: number;
    OBSERVED: number;
  };
  totalsByPhase: Record<string, number>;
  /** Total observed trial cost (setup + parallel + recurring + recovery + correction + coordination + maintenance). */
  allTrialCostMinutes: number;
  /** Recurring-only observed trial cost. */
  recurringTrialCostMinutes: number;
  originalCostMinutes: number;
  bestManualCostMinutes: number;
  /** originalCostMinutes - allTrialCostMinutes (may be negative!). Null if withheld for incomplete evidence when verified requested. */
  rawNetTimeReturnedMinutes: number;
  rawIncrementOverManualMinutes: number;
  verifiedNetTimeReturnedMinutes: number | null;
  verifiedIncrementOverManualMinutes: number | null;
  verifiedSavingsWithheld: boolean;
  withheldReasons: string[];
  /** Case outcomes */
  expectedCount: number;
  predictedCount: number;
  missedRequiredCases: string[];
  unnecessaryEscalations: string[];
  assignedCount: number;
  acknowledgedCount: number;
  acknowledgedOnTimeCount: number;
  contactedCount: number;
  onTimeAcknowledgmentRate: number | null;
  onTimeAcknowledgmentDisplay: string;
  hasReleaseBlocker: boolean;
}

function pairKey(c: CasePair): string {
  return `${c.subjectId}::${c.action}`;
}

/**
 * Computes audited impact metrics per §13 Impact verification.
 * Deduplicates imported effort entries by (cycleKey, sourceKey), keeps
 * ESTIMATED / MODELED / OBSERVED separate, allows negative savings,
 * and withholds verified savings whenever evidence is incomplete.
 */
export function computeImpact(input: ImpactInput): ImpactSummary {
  const seenSources = new Set<string>();
  const totalsByCategory = { ESTIMATED: 0, MODELED: 0, OBSERVED: 0 };
  const totalsByPhase: Record<string, number> = {};
  let allTrialCostMinutes = 0;
  let recurringTrialCostMinutes = 0;
  let hasUnconfirmedEntry = false;

  for (const e of input.effortEntries) {
    const key = `${e.routineId}\u0000${e.cycleKey}\u0000${e.sourceKey}`;
    if (seenSources.has(key)) continue;
    seenSources.add(key);

    totalsByCategory[e.category] += e.minutes;
    totalsByPhase[e.phase] = (totalsByPhase[e.phase] ?? 0) + e.minutes;

    if (e.phase !== 'BASELINE_ESTIMATE' && e.category === 'OBSERVED') {
      allTrialCostMinutes += e.minutes;
      if (e.phase === 'RECURRING') recurringTrialCostMinutes += e.minutes;
    }
    if (e.evidenceQuality === 'UNCONFIRMED') {
      hasUnconfirmedEntry = true;
    }
  }

  const expMap = new Map<string, CasePair>();
  for (const c of input.expectedCases) expMap.set(pairKey(c), c);
  const predMap = new Map<string, CasePair>();
  for (const c of input.predictedCases) predMap.set(pairKey(c), c);

  const missedRequiredCases = [...expMap.keys()].filter((k) => !predMap.has(k)).sort();
  const unnecessaryEscalations = [...predMap.keys()].filter((k) => !expMap.has(k)).sort();

  let assignedCount = 0;
  let acknowledgedCount = 0;
  let acknowledgedOnTimeCount = 0;
  let contactedCount = 0;

  for (const [k, exp] of expMap.entries()) {
    const matched = predMap.get(k);
    const assigned = matched?.assigned ?? exp.assigned ?? false;
    const ack = matched?.acknowledged ?? exp.acknowledged ?? false;
    const ackOnTime = matched?.acknowledgedOnTime ?? exp.acknowledgedOnTime ?? false;
    const contacted = matched?.contacted ?? exp.contacted ?? false;
    if (assigned) assignedCount++;
    if (ack) acknowledgedCount++;
    if (ackOnTime) acknowledgedOnTimeCount++;
    if (contacted) contactedCount++;
  }

  const expectedCount = expMap.size;
  const onTimeAcknowledgmentRate = expectedCount === 0 ? null : acknowledgedOnTimeCount / expectedCount;
  const onTimeAcknowledgmentDisplay =
    expectedCount === 0
      ? 'Not applicable (0 required cases)'
      : `${acknowledgedOnTimeCount}/${expectedCount} (${Math.round((acknowledgedOnTimeCount / expectedCount) * 100)}%)`;

  const rawNet = input.originalCostMinutes - allTrialCostMinutes;
  const rawInc = input.bestManualCostMinutes - allTrialCostMinutes;

  const withheldReasons: string[] = [];
  if (!input.evidenceComplete) withheldReasons.push('Evidence is incomplete for one or more required periods.');
  if (hasUnconfirmedEntry) withheldReasons.push('One or more effort entries are marked unconfirmed.');
  if (missedRequiredCases.length > 0) {
    withheldReasons.push(`${missedRequiredCases.length} required case(s) were missed — release blocker until repaired.`);
  }
  if (input.unresolvedWorkReasons) withheldReasons.push(...input.unresolvedWorkReasons);

  const verifiedSavingsWithheld = withheldReasons.length > 0;

  return {
    totalsByCategory,
    totalsByPhase,
    allTrialCostMinutes,
    recurringTrialCostMinutes,
    originalCostMinutes: input.originalCostMinutes,
    bestManualCostMinutes: input.bestManualCostMinutes,
    rawNetTimeReturnedMinutes: rawNet,
    rawIncrementOverManualMinutes: rawInc,
    verifiedNetTimeReturnedMinutes: verifiedSavingsWithheld ? null : rawNet,
    verifiedIncrementOverManualMinutes: verifiedSavingsWithheld ? null : rawInc,
    verifiedSavingsWithheld,
    withheldReasons,
    expectedCount,
    predictedCount: predMap.size,
    missedRequiredCases,
    unnecessaryEscalations,
    assignedCount,
    acknowledgedCount,
    acknowledgedOnTimeCount,
    contactedCount,
    onTimeAcknowledgmentRate,
    onTimeAcknowledgmentDisplay,
    hasReleaseBlocker: missedRequiredCases.length > 0,
  };
}
