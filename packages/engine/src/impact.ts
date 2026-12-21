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
  /** SAMPLE figures are always modeled; verified values are never produced in sample mode. */
  mode?: 'SAMPLE' | 'LIVE';
  /** Modeled cost of the original routine over the compared period (staff-minutes). */
  originalCostMinutes: number;
  /** Modeled cost of the strongest manual alternative over the same period. */
  bestManualCostMinutes: number | null;
  effortEntries: ReadonlyArray<EffortEntry>;
  /**
   * Required cases from an independently sealed reference. `null` means no complete independent
   * reference exists: misses and extras are then unknown, never zero.
   */
  expectedCases: ReadonlyArray<CasePair> | null;
  predictedCases: ReadonlyArray<CasePair>;
  evidenceComplete: boolean;
  /** Number of completed (closed) trial cycles comparable to the baseline. */
  independentlyVerifiedCycles?: string[];
  completedComparableCycles?: number;
  /** Cycles that were expired, restored, aborted or are still open (kept visible, never hidden). */
  incompleteCycles?: number;
  /** Open discrepancies (e.g. unadjudicated mismatches) that must be resolved before verification. */
  unresolvedDiscrepancies?: number;
  unresolvedWorkReasons?: string[];
}

export interface ImpactSummary {
  valueBasis: 'MODELED' | 'OBSERVED';
  /** Deduplicated effort totals separated by category and phase. */
  totalsByCategory: {
    ESTIMATED: number;
    MODELED: number;
    OBSERVED: number;
  };
  totalsByPhase: Record<string, number>;
  /** Observed trial cost (setup + parallel + recurring + recovery + correction + coordination + maintenance). Null when nothing observed. */
  observedTrialCostMinutes: number | null;
  /** Observed baseline cost for the same people/occurrences. Null when nothing observed. */
  observedBaselineCostMinutes: number | null;
  /** Total observed trial cost (0 when no entries; prefer observedTrialCostMinutes for display). */
  allTrialCostMinutes: number;
  recurringTrialCostMinutes: number;
  originalCostMinutes: number;
  bestManualCostMinutes: number | null;
  /** Modeled comparison: originalCostMinutes - observed trial cost. Labeled modeled. Null with no observed trial cost. */
  rawNetTimeReturnedMinutes: number | null;
  rawIncrementOverManualMinutes: number | null;
  verifiedNetTimeReturnedMinutes: number | null;
  verifiedIncrementOverManualMinutes: number | null;
  verifiedSavingsWithheld: boolean;
  withheldReasons: string[];
  /** How to resolve each withheld reason. */
  resolutionSteps: string[];
  referenceAvailable: boolean;
  /** Case outcomes (null = unknown because there is no complete independent reference). */
  expectedCount: number | null;
  predictedCount: number;
  missedRequiredCases: string[] | null;
  unnecessaryEscalations: string[] | null;
  assignedCount: number;
  acknowledgedCount: number;
  acknowledgedOnTimeCount: number;
  contactedCount: number;
  onTimeAcknowledgmentRate: number | null;
  onTimeAcknowledgmentDisplay: string;
  requiredActionsFoundDisplay: string;
  hasReleaseBlocker: boolean;
  selfReportedMinutes: number;
  trustedImportMinutes: number;
}

function pairKey(c: CasePair): string {
  return `${c.subjectId}::${c.action}`;
}

/**
 * Outcome ledger (§11). Keeps estimated, modeled and observed values separate, deduplicates by
 * (routine, cycle, source), distinguishes a confirmed zero from absent entries, keeps unknowns
 * unknown, and withholds verified savings unless every precondition holds.
 */
export function computeImpact(input: ImpactInput): ImpactSummary {
  const mode = input.mode ?? 'LIVE';
  const seenSources = new Set<string>();
  const totalsByCategory = { ESTIMATED: 0, MODELED: 0, OBSERVED: 0 };
  const totalsByPhase: Record<string, number> = {};
  let trialObservedEntries = 0;
  let baselineObservedEntries = 0;
  let allTrialCostMinutes = 0;
  let recurringTrialCostMinutes = 0;
  let baselineObservedMinutes = 0;
  let hasUnconfirmedEntry = false;
  let selfReportedMinutes = 0;
  let trustedImportMinutes = 0;

  for (const e of input.effortEntries) {
    const key = `${e.routineId}\u0000${e.cycleKey}\u0000${e.sourceKey}`;
    if (seenSources.has(key)) continue;
    seenSources.add(key);

    totalsByCategory[e.category] += e.minutes;
    totalsByPhase[e.phase] = (totalsByPhase[e.phase] ?? 0) + e.minutes;

    if (e.category === 'OBSERVED') {
      if (e.evidenceQuality === 'VERIFIED_WORKLOG') trustedImportMinutes += e.minutes;
      else if (e.evidenceQuality === 'SELF_REPORTED') selfReportedMinutes += e.minutes;
      if (e.phase === 'BASELINE_ESTIMATE') {
        baselineObservedEntries++;
        baselineObservedMinutes += e.minutes;
      } else {
        trialObservedEntries++;
        allTrialCostMinutes += e.minutes;
        if (e.phase === 'RECURRING') recurringTrialCostMinutes += e.minutes;
      }
    }
    if (e.evidenceQuality === 'UNCONFIRMED') hasUnconfirmedEntry = true;
  }

  const referenceAvailable = input.expectedCases !== null;
  const expMap = new Map<string, CasePair>();
  for (const c of input.expectedCases ?? []) expMap.set(pairKey(c), c);
  const predMap = new Map<string, CasePair>();
  for (const c of input.predictedCases) predMap.set(pairKey(c), c);

  const missedRequiredCases = referenceAvailable ? [...expMap.keys()].filter((k) => !predMap.has(k)).sort() : null;
  const unnecessaryEscalations = referenceAvailable ? [...predMap.keys()].filter((k) => !expMap.has(k)).sort() : null;

  let assignedCount = 0;
  let acknowledgedCount = 0;
  let acknowledgedOnTimeCount = 0;
  let contactedCount = 0;
  for (const [k, exp] of expMap.entries()) {
    const matched = predMap.get(k);
    if (matched?.assigned ?? exp.assigned) assignedCount++;
    if (matched?.acknowledged ?? exp.acknowledged) acknowledgedCount++;
    if (matched?.acknowledgedOnTime ?? exp.acknowledgedOnTime) acknowledgedOnTimeCount++;
    if (matched?.contacted ?? exp.contacted) contactedCount++;
  }

  const expectedCount = referenceAvailable ? expMap.size : null;
  const onTimeAcknowledgmentRate = !expectedCount ? null : acknowledgedOnTimeCount / expectedCount;
  const onTimeAcknowledgmentDisplay = !referenceAvailable
    ? 'Unknown · no independent reference'
    : expectedCount === 0
      ? 'Not applicable · 0 required'
      : `${acknowledgedOnTimeCount}/${expectedCount} (${Math.round((acknowledgedOnTimeCount / expectedCount!) * 100)}%)`;
  const found = referenceAvailable ? expMap.size - (missedRequiredCases?.length ?? 0) : null;
  const requiredActionsFoundDisplay = !referenceAvailable
    ? 'Unknown · no independent reference'
    : expectedCount === 0
      ? 'Not applicable · 0 required'
      : `${found}/${expectedCount}`;

  const observedTrialCostMinutes = trialObservedEntries > 0 ? allTrialCostMinutes : null;
  const observedBaselineCostMinutes = baselineObservedEntries > 0 ? baselineObservedMinutes : null;
  const rawNet = observedTrialCostMinutes === null ? null : input.originalCostMinutes - observedTrialCostMinutes;
  const rawInc = observedTrialCostMinutes === null || input.bestManualCostMinutes === null ? null : input.bestManualCostMinutes - observedTrialCostMinutes;

  const withheldReasons: string[] = [];
  const resolutionSteps: string[] = [];
  const withhold = (reason: string, step: string) => {
    withheldReasons.push(reason);
    resolutionSteps.push(step);
  };
  if (mode === 'SAMPLE') {
    withhold('Sample figures are synthetic and always modeled.', 'Run a live, authorized cycle to collect observed values.');
  }
  if (!referenceAvailable) {
    withhold('No complete independent reference has been sealed; misses and extras are unknown.', 'Ask an independent evaluator to record and seal the required cases for each compared period.');
  }
  if (!input.evidenceComplete) {
    withhold('Evidence is incomplete for one or more required periods.', 'Collect the missing replies or capture data, then re-run validation.');
  }
  if ((input.completedComparableCycles ?? 0) === 0) {
    withhold('No completed trial cycle is comparable with the baseline yet.', 'Complete one authorized cycle and close it with its outcome review.');
  }
  if (observedTrialCostMinutes === null) {
    withhold('No observed trial effort has been recorded (a confirmed zero must be recorded explicitly).', 'Import worklogs or record observed minutes, including an explicit 0 where nothing was spent.');
  }
  if (observedBaselineCostMinutes === null) {
    withhold('No observed baseline effort is matched to the same people and occurrences.', 'Import or record baseline effort for a comparable cycle before the change.');
  }
  if (hasUnconfirmedEntry) {
    withhold('One or more effort entries are unconfirmed.', 'Confirm or correct the unconfirmed effort entries.');
  }
  if ((input.unresolvedDiscrepancies ?? 0) > 0) {
    withhold(`${input.unresolvedDiscrepancies} discrepancy(ies) are unresolved.`, 'Adjudicate each discrepancy with evidence and an author.');
  }
  if (missedRequiredCases && missedRequiredCases.length > 0) {
    withhold(
      `${missedRequiredCases.length} required case(s) were missed — the affected plan is blocked until repaired and freshly validated.`,
      'Restore affected work, repair the plan and validate on a fresh independent period.',
    );
  }
  for (const r of input.unresolvedWorkReasons ?? []) withhold(r, 'Resolve the data-quality issue and re-run validation.');

  const observed=input.effortEntries.filter(e=>e.category==='OBSERVED');
  const cohort=(baseline:boolean)=>new Set(observed.filter(e=>(e.phase==='BASELINE_ESTIMATE')===baseline).map(e=>JSON.stringify([e.routineId,e.cycleKey,e.actorId])));
  const before=cohort(true), after=cohort(false);
  if(before.size!==after.size || [...before].some(k=>!after.has(k)) || observed.some(e=>!input.independentlyVerifiedCycles?.includes(e.cycleKey) || e.evidenceQuality!=='VERIFIED_WORKLOG') || acknowledgedOnTimeCount!==expMap.size)
    withhold('The people, dates, verified effort or independent outcomes do not match.', 'Match the baseline and completed cycle to the same participants and resolve outstanding actions.');
  const verifiedSavingsWithheld = withheldReasons.length > 0;
  const verifiedNet =
    verifiedSavingsWithheld || observedBaselineCostMinutes === null || observedTrialCostMinutes === null
      ? null
      : observedBaselineCostMinutes - observedTrialCostMinutes;

  return {
    valueBasis: mode === 'SAMPLE' || observedTrialCostMinutes === null ? 'MODELED' : 'OBSERVED',
    totalsByCategory,
    totalsByPhase,
    observedTrialCostMinutes,
    observedBaselineCostMinutes,
    allTrialCostMinutes,
    recurringTrialCostMinutes,
    originalCostMinutes: input.originalCostMinutes,
    bestManualCostMinutes: input.bestManualCostMinutes,
    rawNetTimeReturnedMinutes: rawNet,
    rawIncrementOverManualMinutes: rawInc,
    verifiedNetTimeReturnedMinutes: verifiedNet,
    verifiedIncrementOverManualMinutes: null,
    verifiedSavingsWithheld,
    withheldReasons,
    resolutionSteps,
    referenceAvailable,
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
    requiredActionsFoundDisplay,
    hasReleaseBlocker: (missedRequiredCases?.length ?? 0) > 0,
    selfReportedMinutes,
    trustedImportMinutes,
  };
}

export interface BreakEvenPoint {
  occurrence: number;
  label: string;
  targetedCumulative: number;
  alternativeCumulative: number;
  originalCumulative: number;
}

export interface BreakEvenResult {
  points: BreakEvenPoint[];
  /** First occurrence index (1-based) at which targeted cumulative cost is at or below the alternative; null if never. */
  breakEvenVsAlternative: number | null;
  breakEvenVsOriginal: number | null;
  /** Net staff-minutes after the horizon (positive = targeted saves). */
  netVsAlternative: number;
  netVsOriginal: number;
  basis: 'FORECAST' | 'OBSERVED';
  note: string;
}

/**
 * Cumulative cost comparison for a break-even chart. All inputs are staff-minutes. Setup and
 * validation are one-time costs charged before the first occurrence; recurring overhead and the
 * expected cost of missed checks (probability × recovery minutes) are charged every occurrence.
 */
export function computeBreakEven(params: {
  labels: string[];
  targetedPerOccurrence: number[];
  alternativePerOccurrence: number[];
  originalPerOccurrence: number[];
  oneTimeSetupMinutes: number;
  oneTimeValidationMinutes: number;
  recurringOverheadMinutes: number;
  missedCheckProbability: number;
  recoveryMinutesPerMiss: number;
  correctionMinutes?: number;
  basis?: 'FORECAST' | 'OBSERVED';
}): BreakEvenResult {
  const n = params.labels.length;
  const p = Math.min(1, Math.max(0, params.missedCheckProbability));
  let t = params.oneTimeSetupMinutes + params.oneTimeValidationMinutes + (params.correctionMinutes ?? 0);
  let a = 0;
  let o = 0;
  const points: BreakEvenPoint[] = [];
  let beAlt: number | null = null;
  let beOrig: number | null = null;
  for (let i = 0; i < n; i++) {
    t += (params.targetedPerOccurrence[i] ?? 0) + params.recurringOverheadMinutes + p * params.recoveryMinutesPerMiss;
    a += params.alternativePerOccurrence[i] ?? 0;
    o += params.originalPerOccurrence[i] ?? 0;
    const tr = Math.round(t);
    points.push({ occurrence: i + 1, label: params.labels[i]!, targetedCumulative: tr, alternativeCumulative: a, originalCumulative: o });
    if (beAlt === null && tr <= a) beAlt = i + 1;
    if (beOrig === null && tr <= o) beOrig = i + 1;
  }
  const last = points[points.length - 1];
  const netVsAlternative = last ? last.alternativeCumulative - last.targetedCumulative : 0;
  const netVsOriginal = last ? last.originalCumulative - last.targetedCumulative : 0;
  return {
    points,
    breakEvenVsAlternative: beAlt,
    breakEvenVsOriginal: beOrig,
    netVsAlternative,
    netVsOriginal,
    basis: params.basis ?? 'FORECAST',
    note:
      beAlt === null
        ? 'No break-even against the alternative within this horizon: the targeted plan costs more once overhead is included.'
        : `Break-even against the alternative at occurrence ${beAlt}.`,
  };
}
