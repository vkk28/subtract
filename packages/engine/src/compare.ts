import type {
  BaselineState,
  EventRecord,
  PeriodWindow,
  SealedReferenceSet,
  TargetedResponse,
} from '@subtract/contracts';
import { replay } from './replay';
import type {
  CandidatePlan,
  ComparisonResult,
  CounterfactualComparison,
  ObligationComparison,
  PeriodComparison,
  PeriodPrediction,
  PlanningModel,
} from './types';

function diffSets(predicted: ReadonlyArray<string>, expected: ReadonlyArray<string>): {
  missing: string[];
  extra: string[];
  equal: boolean;
} {
  const predSet = new Set(predicted);
  const expSet = new Set(expected);
  const missing = [...expSet].filter((id) => !predSet.has(id)).sort();
  const extra = [...predSet].filter((id) => !expSet.has(id)).sort();
  return { missing, extra, equal: missing.length === 0 && extra.length === 0 };
}

/**
 * Evaluates frozen predictions against a sealed reference set.
 * Keeps listsEqual, evidenceComplete, and coverageSatisfied strictly separate (§6.3).
 * overallPass is true ONLY when all three are true.
 */
export function score(
  predictions: ReadonlyArray<PeriodPrediction>,
  sealedReference: SealedReferenceSet,
): ComparisonResult {
  const refByPeriod = new Map(sealedReference.entries.map((e) => [e.periodKey, e]));
  const periods: PeriodComparison[] = [];

  for (const pred of predictions) {
    const ref = refByPeriod.get(pred.periodKey);
    const allObligationIds = new Set<string>([
      ...Object.keys(pred.predictedByObligation),
      ...(ref ? Object.keys(ref.expectedByObligation) : []),
    ]);

    const byObligation: Record<string, ObligationComparison> = {};
    let periodListsEqual = Boolean(ref);
    let missingCount = 0;
    let extraCount = 0;

    for (const obId of [...allObligationIds].sort()) {
      const pList = [...new Set(pred.predictedByObligation[obId] ?? [])].sort();
      const eList = [...new Set(ref?.expectedByObligation[obId] ?? [])].sort();
      const { missing, extra, equal } = diffSets(pList, eList);
      byObligation[obId] = {
        obligationId: obId,
        predicted: pList,
        expected: eList,
        missing,
        extra,
        listsEqual: Boolean(ref) && equal,
      };
      if (!equal) periodListsEqual = false;
      missingCount += missing.length;
      extraCount += extra.length;
    }

    const overallPass = periodListsEqual && pred.evidenceComplete && pred.coverageSatisfied;
    periods.push({
      periodKey: pred.periodKey,
      byObligation,
      listsEqual: periodListsEqual,
      evidenceComplete: pred.evidenceComplete,
      coverageSatisfied: pred.coverageSatisfied,
      overallPass,
      missingCount,
      extraCount,
    });
  }

  return {
    periods,
    matchingListPeriods: periods.filter((p) => p.listsEqual).length,
    totalPeriods: periods.length,
    passingOverallPeriods: periods.filter((p) => p.overallPass).length,
    allListsEqual: periods.length > 0 && periods.every((p) => p.listsEqual),
    allEvidenceComplete: periods.length > 0 && periods.every((p) => p.evidenceComplete),
    allCoverageSatisfied: periods.length > 0 && periods.every((p) => p.coverageSatisfied),
    allOverallPass: periods.length > 0 && periods.every((p) => p.overallPass),
    referenceSetId: sealedReference.id,
  };
}

/**
 * Constructs a side-by-side counterfactual comparison ("Constructed comparison")
 * proving that when a dependent write and its scope reply are removed, two worlds
 * with different required follow-ups produce identical visible status, date, and
 * filtered history — and that adding the approved check reply separates them (§6.5).
 */
export function constructCounterfactual(params: {
  model: PlanningModel;
  naivePlan: CandidatePlan;
  repairedPlan: CandidatePlan;
  baseline: BaselineState;
  events: ReadonlyArray<EventRecord>;
  responses: ReadonlyArray<TargetedResponse>;
  periods: ReadonlyArray<PeriodWindow>;
  targetPeriodKey: string;
  targetSubjectId: string;
  targetEventId: string;
  statusField?: string;
  dateField?: string;
  movedObligationId?: string;
}): CounterfactualComparison {
  const {
    model,
    naivePlan,
    repairedPlan,
    baseline,
    events,
    responses,
    periods,
    targetPeriodKey,
    targetSubjectId,
    targetEventId,
    statusField = model.config.fieldMap.statusFieldId,
    dateField = model.config.fieldMap.trackedDateFieldId,
    movedObligationId = model.obligations.find((o) => o.kind === 'CHANGED_IN_WINDOW')?.id ?? 'moved',
  } = params;

  const subject = model.subjects.get(targetSubjectId);
  if (!subject) {
    throw new Error(`Unknown subject ${targetSubjectId}`);
  }
  const targetEvent = events.find((e) => e.id === targetEventId);
  if (!targetEvent) {
    throw new Error(`Unknown target event ${targetEventId}`);
  }

  // World B: remove target event (and any events derived from it), and remove targetSubjectId from that scope's reply in targetPeriodKey.
  const removedEventIds = new Set<string>([targetEventId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const e of events) {
      if (e.derivedFromEventId && removedEventIds.has(e.derivedFromEventId) && !removedEventIds.has(e.id)) {
        removedEventIds.add(e.id);
        expanded = true;
      }
    }
  }

  const eventsB = events.filter((e) => !removedEventIds.has(e.id));
  const responsesB: TargetedResponse[] = responses.map((r) => {
    if (r.periodKey === targetPeriodKey && r.scope === subject.scope) {
      const filtered = r.subjectIds.filter((id) => id !== targetSubjectId);
      return {
        ...r,
        subjectIds: filtered,
        kind: filtered.length > 0 ? 'ITEMS' : 'NONE',
      };
    }
    return r;
  });

  // Withhold scope replies for naive plan check as well (replay already ignores skipped scopes, so also pass stripped for explicit assertion).
  const responsesWithoutScope = responses.filter((r) => !(r.periodKey === targetPeriodKey && r.scope === subject.scope));

  const naiveA = replay(naivePlan, model, baseline, events, responsesWithoutScope, periods);
  const naiveB = replay(naivePlan, model, baseline, eventsB, responsesWithoutScope, periods);
  const repA = replay(repairedPlan, model, baseline, events, responses, periods);
  const repB = replay(repairedPlan, model, baseline, eventsB, responsesB, periods);

  const pNaiveA = naiveA.periods.find((p) => p.periodKey === targetPeriodKey)!;
  const pNaiveB = naiveB.periods.find((p) => p.periodKey === targetPeriodKey)!;
  const pRepA = repA.periods.find((p) => p.periodKey === targetPeriodKey)!;
  const pRepB = repB.periods.find((p) => p.periodKey === targetPeriodKey)!;

  const eventMap = new Map(events.map((e) => [e.id, e]));
  const extractHistory = (pred: PeriodPrediction, evList: ReadonlyArray<EventRecord>) => {
    const visibleSet = new Set(pred.visibleEventIds);
    return evList
      .filter((e) => visibleSet.has(e.id) && e.subjectId === targetSubjectId)
      .sort((a, b) => Date.parse(a.observableAt) - Date.parse(b.observableAt) || a.id.localeCompare(b.id))
      .map((e) => ({
        eventId: e.id,
        observableAt: e.observableAt,
        field: e.field,
        value: e.newValue,
      }));
  };

  const histA = extractHistory(pNaiveA, events);
  const histB = extractHistory(pNaiveB, eventsB);
  const stateA = pNaiveA.finalState[targetSubjectId]?.fields ?? {};
  const stateB = pNaiveB.finalState[targetSubjectId]?.fields ?? {};
  const visStatusA = stateA[statusField]?.known ? stateA[statusField]!.value : null;
  const visStatusB = stateB[statusField]?.known ? stateB[statusField]!.value : null;
  const visDateA = stateA[dateField]?.known ? stateA[dateField]!.value : null;
  const visDateB = stateB[dateField]?.known ? stateB[dateField]!.value : null;

  const naiveMovedA = (pNaiveA.predictedByObligation[movedObligationId] ?? []).includes(targetSubjectId);
  const naiveMovedB = (pNaiveB.predictedByObligation[movedObligationId] ?? []).includes(targetSubjectId);
  const repMovedA = (pRepA.predictedByObligation[movedObligationId] ?? []).includes(targetSubjectId);
  const repMovedB = (pRepB.predictedByObligation[movedObligationId] ?? []).includes(targetSubjectId);

  const indistinguishableWithoutCheck =
    visStatusA === visStatusB &&
    visDateA === visDateB &&
    JSON.stringify(histA) === JSON.stringify(histB) &&
    naiveMovedA === naiveMovedB;

  const separatedByCheck = repMovedA !== repMovedB;

  const maskedEntry = pNaiveA.maskedEvents.find((m) => m.eventId === targetEventId);
  const removedStepIds = maskedEntry?.removedStepIds ?? [];
  void eventMap;

  return {
    subjectId: targetSubjectId,
    subjectLabel: subject.label,
    scope: subject.scope,
    periodKey: targetPeriodKey,
    removedEventId: targetEventId,
    removedStepIds,
    worldA: {
      label: `Case A • ${subject.label} changed (recorded case)`,
      isConstructed: false,
      visibleStatus: visStatusA,
      visibleDate: visDateA,
      visibleHistory: histA,
      naivePredictedMoved: naiveMovedA,
      repairedPredictedMoved: repMovedA,
      requiredFollowUp: true,
    },
    worldB: {
      label: `Case B • ${subject.label} unchanged (Constructed comparison)`,
      isConstructed: true,
      visibleStatus: visStatusB,
      visibleDate: visDateB,
      visibleHistory: histB,
      naivePredictedMoved: naiveMovedB,
      repairedPredictedMoved: repMovedB,
      requiredFollowUp: false,
    },
    indistinguishableWithoutCheck,
    separatedByCheck,
    summary: indistinguishableWithoutCheck
      ? `Without the ${subject.scope} check, both cases show status=${String(visStatusA)}, date=${String(visDateA)}, and identical filtered history (${histA.length} event(s)), yet only Case A requires follow-up.${separatedByCheck ? ' Adding the approved scoped reply cleanly separates them.' : ''}`
      : `Visible traces differ between Case A and the constructed comparison.`,
  };
}
