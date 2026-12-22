import type { Participant } from '@subtract/contracts';
import { computeImpact, type ReplayResult } from '@subtract/engine';
import { hasRole } from './auth';
import type { ReviewViewPayload } from './service';

/** Project before any response leaves the application. Keep validation inputs independent of results. */
export function projectReview(view: ReviewViewPayload, actor: Participant, detail=false):ReviewViewPayload {
  if(view.environment==='SAMPLE') return view;
  const blind=hasRole(actor,'EVALUATOR');
  const coordinator=!blind && hasRole(actor,'COORDINATOR');
  const scoped=!blind && !coordinator && !hasRole(actor,'RECIPIENT','BACKUP');
  const cfg=view.config;
  if(!coordinator) {
    view.effortEntries=view.effortEntries.filter(e=>e.actorId===actor.actorId);
    view.auditEvents=[];
    view.cycleHistory=[];
    view.config={...cfg, concerns:cfg.concerns.filter(c=>c.actorId===actor.actorId),
      discoveryLinks:cfg.discoveryLinks.filter(l=>l.ownerActorId===actor.actorId),
      confluenceBindings:cfg.confluenceBindings.filter(b=>b.ownerActorId===actor.actorId || cfg.requirements.some(r=>b.requirementIds.includes(r.id) && (r.ownerActorId ?? r.recipientActorId)===actor.actorId)),
      subjects:cfg.subjects.filter(s=>!scoped || actor.scopes.includes(s.scope)).map(s=>({...s,metadata:{}}))};
    view.impact=computeImpact({originalCostMinutes:view.impact.originalCostMinutes,bestManualCostMinutes:view.impact.bestManualCostMinutes,
      effortEntries:view.effortEntries,expectedCases:null,predictedCases:[],evidenceComplete:false});
  }
  if(blind || scoped){
    const ids=new Set(view.config.subjects.map(s=>s.id));
    view.periodSpecs=view.periodSpecs.map(p=>({...p,frozenPopulation:p.frozenPopulation.filter(id=>ids.has(id)),missingSubjectIds:[],sourceCursors:{},missingReasons:[]}));
    view.captureStatus={inUse:null,latestAttempt:null};
    view.naiveComparison=view.chosenComparison=view.hypotheticalComparison=null;
    view.explanation=null;
    view.counterfactual=null;
    view.validationDiagnostics=null;
    view.resilienceByPeriod=undefined;
    view.alternativeDiagnosticsByPeriod=undefined;
    view.questions=view.questions.filter(q=>q.ownerActorId===actor.actorId);
    view.approvalBlockReasons=[];
    view.canApprove=false;
    view.runs=blind ? view.runs.map(r=>({runId:r.runId,outcomeDate:r.outcomeDate,createdAt:r.createdAt,frozen:r.frozen,hypothetical:false,
      planKey:'Sealed study',planHash:'',predictionDigest:'',proofStatus:'',matchingListPeriods:r.matchingListPeriods,totalPeriods:r.totalPeriods,independent:r.independent})) : [];
    for(const replay of [view.naiveReplay,view.baselineReplay,view.chosenReplay,view.policyReplay]){
      if(!replay) continue;
      replay.predictionDigest='';
      replay.periods=blind?[]:replay.periods.map(p=>({...p,visibleEventIds:[],replyIssues:p.replyIssues.filter(i=>actor.scopes.includes(i.scope)),missingReasons:[],dataQualityIssues:[],
        ambiguousOrdering:[],unresolvedTransitions:[],maskedEvents:p.maskedEvents.filter(m=>ids.has(m.subjectId)),
        traces:p.traces.filter(t=>ids.has(t.subjectId)),finalState:Object.fromEntries(Object.entries(p.finalState).filter(([id])=>ids.has(id))),
        predictedByObligation:Object.fromEntries(Object.entries(p.predictedByObligation).map(([k,v])=>[k,v.filter(id=>ids.has(id))]))}));
    }
    if(view.trial){
      view.trial={...view.trial,actionIntents:view.trial.actionIntents.filter(a=>a.scope && actor.scopes.includes(a.scope)),
        signatures:view.trial.signatures.filter(s=>s.requiredActorId===actor.actorId),instructionAcks:view.trial.instructionAcks.filter(a=>a.actorId===actor.actorId),
        flaggedConcerns:[],confirmedCaseIds:{},acceptedCommandIds:[],pendingAuditIds:[],recoveryLog:[],blockReasons:[]};
    }
    if(blind){
      view.trial=null;
      view.responses=[];view.instructions={};view.recoveryDecision=null;
      view.config={...view.config,sourceRules:[],steps:[],routes:[],choiceGroups:[],concerns:[],confluenceBindings:[],discoveryLinks:[],participants:[actor]};
      view.chosenReplay=null;
      view.policyReplay=null;
      view.policyPlanByPeriod={};
      view.naiveReplay=view.baselineReplay={periods:[],planKey:'',planHash:'',predictionDigest:'',engineVersion:'',hypothetical:false,allEvidenceComplete:false,allCoverageSatisfied:false};
      const baseline=view.planResult.baselinePlan;
      view.hypotheticalPlanResult=view.planResult={...view.planResult,chosenPlan:null,bestRejectedShortcut:null,cheapestRejected:null,alternatives:[],
        baselinePlan:baseline,blockReasons:[],unconfirmedAssumptions:[],savingsVsBaseline:null,feasibleCount:0,nodesVisited:0,evaluatedCount:0};
      view.savedCalendarPricing=view.calendarPricing={...view.calendarPricing,periods:[],affectedRoles:[],survivingSharedSteps:[],strategies:[],baseTotalMinutes:null,proposedTotalMinutes:null,deltaTotalMinutes:null};
      view.impact=computeImpact({originalCostMinutes:0,bestManualCostMinutes:0,effortEntries:[],expectedCases:null,predictedCases:[],evidenceComplete:false});
    }
  }
  if(!detail && view.config.subjects.length * view.periods.length > 200) {
    view.evidencePaged=true;
    for(const replay of [view.naiveReplay,view.chosenReplay,view.baselineReplay,view.policyReplay]) if(replay) stripDetail(replay);
    if(view.policyReplay) {
      for(const p of view.policyReplay.periods) {
        p.visibleEventIds=[];
        p.maskedEvents=[];
        p.coverage={...p.coverage,witnessByRequirement:{},uncoveredRequirements:[]};
      }
    }
  }
  return view;
}

export function stripDetail(replay:ReplayResult) {
  for(const p of replay.periods) {
    p.traces=[];
    p.finalState={};
  }
}
