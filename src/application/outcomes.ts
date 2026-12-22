import type {ActionIntent, RoutineConfig, TrialControlData, PeriodWindow, EffortEntry, SealedReferenceSet} from '@subtract/contracts';
import {computeImpact, type PlanResult, type ReplayResult, type PriceComparison} from '@subtract/engine';
import type {TrialStore, RoutineHeadRow, CycleRecordRow, RunRecord} from './ports';
import {digestCanonical} from './hashing';
import {sealId} from './validation';

export const historicalCounts = (trial:TrialControlData) => {
      const tasks=trial.actionIntents.filter(a=>a.kind==='CREATE_FOLLOW_UP' && a.status==='VERIFIED');
      return {
        assigned:tasks.filter(a=>a.assigneeId).length, acknowledged:tasks.filter(a=>a.acknowledgedAt).length,
        onTime:tasks.filter(a=>a.acknowledgedAt && Date.parse(a.acknowledgedAt)<=Date.parse(trial.periodWindow.deliveryDeadline)).length,
        contacted:tasks.filter(a=>a.contactedAt).length,
      };
    };

export async function assembleImpact(input:{
  store:TrialStore; tenantKey:string; config:RoutineConfig; head:RoutineHeadRow;
  calendarPricing:PriceComparison; planResult:PlanResult; refSet:SealedReferenceSet|null|undefined; canSeeRef:boolean;
  activeTrial:TrialControlData|null; chosenReplay:ReplayResult|null; cycleHistory:CycleRecordRow[];
  runs:RunRecord[]; effortEntries:EffortEntry[]; periods:PeriodWindow[]; nowIso:string;
}){
    const {store,tenantKey,config,head,calendarPricing,planResult,refSet,canSeeRef,activeTrial,chosenReplay,cycleHistory,runs,effortEntries,periods,nowIso}=input;
    // Impact summary separating estimates, replay, and observed outcomes.
    const origCost = calendarPricing.strategies.find((s) => s.strategyId === 'original')?.totalMinutes ?? planResult.baselinePlan.recurringMinutes;
    const declared = config.validationPlan?.manualAlternative?.minutesPerOccurrence;
    const manualCost = declared?.length === calendarPricing.periods.length
      ? declared.reduce((total, value)=>total+value,0)
      : calendarPricing.strategies.find(s => s.strategyId === 'checks-everywhere')?.totalMinutes ?? null;

    // Without an independently sealed reference, misses and extras are unknown (never zero).
    let expectedCases =
      head.environment==='SAMPLE' && refSet && canSeeRef
        ? refSet.entries.flatMap((entry) =>
            Object.entries(entry.expectedByObligation).flatMap(([ob, ids]) =>
              ids.map((sid) => ({ subjectId: sid, action: `${entry.periodKey}:${ob}` })),
            ),
          )
        : null;
    const ackedMap = new Map<string, ActionIntent>();
    for (const act of activeTrial?.actionIntents ?? []) {
      if (act.subjectId && act.obligationId) {
        ackedMap.set(`${act.subjectId}:${activeTrial?.cycleKey}:${act.obligationId}`, act);
      }
    }
    let predictedCases =
      head.environment==='LIVE' ? [] : chosenReplay?.periods.flatMap((p) =>
        Object.entries(p.predictedByObligation).flatMap(([ob, ids]) =>
          ids.map((sid) => {
            const act = ackedMap.get(`${sid}:${p.periodKey}:${ob}`);
            return {
              subjectId: sid,
              action: `${p.periodKey}:${ob}`,
              assigned: Boolean(act?.assigneeId),
              acknowledged: Boolean(act?.acknowledgedAt),
              acknowledgedOnTime:
                Boolean(act?.acknowledgedAt) &&
                Date.parse(act!.acknowledgedAt!) <= Date.parse(activeTrial?.periodWindow.deliveryDeadline ?? p.localDate + 'T23:59:59Z'),
              contacted: Boolean(act?.contactedAt),
            };
          }),
        ),
      ) ?? [];

    const closed = cycleHistory.filter(c=>c.disposition==='COMPLETED').sort((a,b)=>b.recordedAt.localeCompare(a.recordedAt))[0];
    const historical = closed?.controlData;
    const completed = runs.find(r=>r.runId===historical?.evaluationRunId);
    const live = head.environment==='LIVE';
    const date = historical?.cycleKey;
    const independentDates:string[]=[];
    if(live){
      // Never compare the active trial or a mutable rehearsal to a prior reference.
      expectedCases=null;
      predictedCases=[];
      if(historical && completed?.frozen && completed.independent && !completed.hypothetical &&
         completed.routineVersion===historical.routineVersion && completed.planHash===historical.planHash &&
         completed.planKey===historical.planKey && completed.replayResult.periods.length===1 &&
         completed.replayResult.periods[0]?.periodKey===date && completed.referenceSetId===sealId(completed.runId) &&
         digestCanonical(completed.replayResult.periods[0]!.predictedByObligation)===digestCanonical(historical.confirmedCaseIds) && canSeeRef){
        const seal=await store.getReferenceSet(tenantKey,completed.referenceSetId);
        if(seal && seal.routineId===config.id && seal.sealedBy===completed.evaluatedBy && seal.sealedBy!==completed.createdBy &&
            seal.entries.length===1 && seal.entries[0]?.periodKey===date){
          expectedCases=Object.entries(seal.entries[0]!.expectedByObligation).flatMap(([ob,ids])=>ids.map(subjectId=>({subjectId,action:date+':'+ob})));
          predictedCases=historical.actionIntents.filter(a=>a.kind==='CREATE_FOLLOW_UP' && a.status==='VERIFIED' && a.subjectId && a.obligationId)
            .map(a=>({subjectId:a.subjectId!,action:date+':'+a.obligationId,assigned:Boolean(a.assigneeId),
              acknowledged:Boolean(a.acknowledgedAt),contacted:Boolean(a.contactedAt),
              acknowledgedOnTime:Boolean(a.acknowledgedAt && Date.parse(a.acknowledgedAt)<=Date.parse(historical.periodWindow.deliveryDeadline))}));
          const signed=(await store.getVersion(tenantKey,config.id,historical.routineVersion))?.config;
          const people=new Set([completed.createdBy, ...historical.instructionAcks.map(a=>a.actorId),
            ...historical.actionIntents.map(a=>a.assigneeId), ...(signed?.steps.filter(s=>s.isCurrent).map(s=>s.owner) ?? [])]);
          const covered=[...people].every(id=>id && effortEntries.some(e=>e.actorId===id && e.cycleKey===date &&
            e.category==='OBSERVED' && e.evidenceQuality==='VERIFIED_WORKLOG'));
          if(signed && completed.policyHash===digestCanonical(signed) && covered &&
            completed.comparison?.allOverallPass && predictedCases.every(a=>a.assigned)) independentDates.push(historical.cycleKey);
        }
      }
    }
    const adjs = live ? await store.listAdjudications(tenantKey, config.id, completed?.runId) : [];
    const openedAdjs = adjs.filter((a) => a.kind === 'DISCREPANCY_OPEN' || a.kind === 'CONFIRM_MISS').length;
    const resolvedAdjs = adjs.filter((a) => a.kind === 'DISCREPANCY_RESOLVED').length;
    const unresolvedDiscrepancies = Math.max(0, openedAdjs - resolvedAdjs);
    return computeImpact({
      mode: head.environment,
      originalCostMinutes: origCost,
      bestManualCostMinutes: manualCost,
      effortEntries: live ? effortEntries.filter(e=>e.cycleKey===(date ?? activeTrial?.cycleKey ?? periods.at(-1)?.localDate ?? nowIso.slice(0,10))) : effortEntries,
      independentlyVerifiedCycles:independentDates,
      expectedCases,
      predictedCases: expectedCases ? predictedCases : [],
      evidenceComplete: live ? Boolean(completed?.replayResult.allEvidenceComplete) : Boolean(chosenReplay?.allEvidenceComplete),
      completedComparableCycles: cycleHistory.filter((c) => c.disposition === 'COMPLETED').length,
      incompleteCycles: cycleHistory.filter((c) => c.disposition !== 'COMPLETED').length,
      unresolvedWorkReasons: live ? (completed?.replayResult.periods.flatMap(p=>p.dataQualityIssues) ?? []) : chosenReplay
        ? chosenReplay.periods.flatMap((p) => p.dataQualityIssues)
        : ['No feasible replay plan available.'],
      unresolvedDiscrepancies,
    });
}
