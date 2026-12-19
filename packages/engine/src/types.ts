import type {
  BaselineFieldValue,
  ChoiceGroup,
  DisclosureLevel,
  EvidenceRoute,
  ObligationSpec,
  Participant,
  PeriodSpec,
  PeriodWindow,
  ProofStatus,
  RecoveryPolicy,
  Requirement,
  RoutineConfig,
  SourceOrigin,
  SourceRule,
  Subject,
  WorkStep,
} from '@subtract/contracts';

export interface ValidationError {
  path: string;
  code: string;
  message: string;
}

export interface CompileOptions {
  /** Pretend all source rules are independent (hypothetical preview ONLY — never authorizable). */
  assumeAllIndependent?: boolean;
  /** Override whether the compiled period enforces close-only requirements. */
  isClose?: boolean;
  /** Allow unconfirmed routes to satisfy coverage during what-if exploration. */
  allowUnconfirmedRoutes?: boolean;
  /** Override source rule origins without mutating config. */
  sourceOriginOverrides?: Record<string, SourceOrigin>;
  /** Override route confirmed flags without mutating config. */
  routeConfirmedOverrides?: Record<string, boolean>;
  /** Override requirement active flags without mutating config. */
  requirementActiveOverrides?: Record<string, boolean>;
  /** Override step minutes without mutating config. */
  stepMinuteOverrides?: Record<string, number>;
  /** Override step availability without mutating config. */
  stepAvailableOverrides?: Record<string, boolean>;
  /** Force specific choice options by groupId. */
  forcedChoices?: Record<string, string>;
}

export interface PlanningModel {
  readonly engineVersion: string;
  readonly routineId: string;
  readonly routineVersion: number;
  readonly period: PeriodWindow;
  readonly isClose: boolean;
  readonly hypothetical: boolean;
  readonly allowUnconfirmedRoutes: boolean;
  readonly zone: string;
  readonly cutoff: string;
  readonly delivery: string;
  readonly scopes: ReadonlyArray<{ id: string; label: string; ownerId?: string }>;
  readonly participants: ReadonlyMap<string, Participant>;
  readonly steps: ReadonlyMap<string, WorkStep>;
  readonly stepList: ReadonlyArray<WorkStep>;
  readonly stepClosures: ReadonlyMap<string, ReadonlySet<string>>;
  readonly choiceGroups: ReadonlyArray<ChoiceGroup>;
  readonly choiceGroupMap: ReadonlyMap<string, ChoiceGroup>;
  readonly sourceRules: ReadonlyArray<SourceRule>;
  readonly sourceRuleMap: ReadonlyMap<string, SourceRule>;
  readonly routes: ReadonlyArray<EvidenceRoute>;
  readonly routeMap: ReadonlyMap<string, EvidenceRoute>;
  readonly requirements: ReadonlyArray<Requirement>;
  readonly activeRequirements: ReadonlyArray<Requirement>;
  readonly obligations: ReadonlyArray<ObligationSpec>;
  readonly subjects: ReadonlyMap<string, Subject>;
  readonly forcedChoices: Readonly<Record<string, string>>;
  /** Forced modes for scope-input groups derived from close/hard-control mandates (e.g. Finance requires full). */
  readonly forcedScopeModes: ReadonlyMap<string, 'full' | 'check' | 'skip'>;
  readonly baselineChoices: Readonly<Record<string, string>>;
  readonly recoveryPolicy: RecoveryPolicy;
  readonly config: RoutineConfig;
}

export type RejectedRouteCode =
  | 'MISSING_STEP'
  | 'STEP_UNAVAILABLE'
  | 'SOURCE_RULE_REQUIRES_STEP'
  | 'SOURCE_RULE_UNKNOWN'
  | 'SOURCE_RULE_MISSING'
  | 'INDEPENDENT_REQUIRED'
  | 'MISSING_PREREQUISITE'
  | 'UNCONFIRMED_ROUTE'
  | 'PERIOD_MISMATCH'
  | 'AUDIENCE_DENIED';

export interface RejectedRouteReason {
  routeId: string;
  outputFactKey: string;
  scope: string;
  code: RejectedRouteCode;
  detail: string;
  missingStepIds: string[];
  missingFactKeys: string[];
  sourceRuleId?: string;
}

export interface SupportedFact {
  factKey: string;
  routeId: string;
  routeLabel: string;
  scope: string;
  evidenceClass: EvidenceRoute['evidenceClass'];
  allowedAudiences: string[];
  requiredStepIds: string[];
  prerequisiteFactKeys: string[];
  requiresReplyForScope: boolean;
  disclosureLevel: DisclosureLevel;
  confirmed: boolean;
  conveysField?: string;
}

export interface RequirementGap {
  gapId: string;
  requirementId: string;
  requirementLabel: string;
  scope: string;
  predicate: string;
  audience: string;
  requiredFactKey: string;
  ownerActorId?: string;
  kind: 'UNCONFIRMED' | 'MISSING_STEP' | 'UNAVAILABLE_STEP' | 'INFEASIBLE';
  reason: string;
  rejectedRoutes: RejectedRouteReason[];
}

export interface CoverageResult {
  supportedFacts: Readonly<Record<string, ReadonlyArray<SupportedFact>>>;
  coveredRequirementIds: ReadonlyArray<string>;
  uncoveredRequirements: ReadonlyArray<RequirementGap>;
  rejectedRoutes: ReadonlyArray<RejectedRouteReason>;
  coverageSatisfied: boolean;
  hasUnconfirmedGaps: boolean;
  /** Scopes where a retained witness route requires a targeted human reply. */
  replyRequiredScopes: ReadonlyArray<string>;
  /** Scopes where a retained history/source-event route conveys field changes. */
  historyCoveredScopes: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Witness routes chosen for each covered requirement. */
  witnessByRequirement: Readonly<Record<string, SupportedFact>>;
}

export interface CandidatePlan {
  planKey: string;
  selectedChoices: Record<string, string>;
  retainedStepIds: string[];
  recurringMinutes: number;
  setupMinutes: number;
  contributorsInterrupted: number;
  contributorIds: string[];
  changesFromBaseline: number;
  feasible: boolean;
  available: boolean;
  unavailableStepIds: string[];
  sharedSteps: string[];
  coverage: CoverageResult;
  modeByScope: Record<string, 'FULL' | 'CHECK' | 'SKIP'>;
  deliveryOptionId?: string;
  deliveryMethod?: string;
  planHash: string;
  hypothetical: boolean;
  infeasibilityReasons: string[];
}

export interface SearchBudget {
  method?: 'auto' | 'exhaustive' | 'branch-and-bound';
  maxNodes?: number;
  maxAlternatives?: number;
}

export interface PlanResult {
  engineVersion: string;
  periodKey: string;
  isClose: boolean;
  proofStatus: ProofStatus;
  methodUsed: 'exhaustive' | 'branch-and-bound';
  hypothetical: boolean;
  totalCombinations: number;
  evaluatedCount: number;
  nodesVisited: number;
  feasibleCount: number;
  baselinePlan: CandidatePlan;
  chosenPlan: CandidatePlan | null;
  bestRejectedShortcut: CandidatePlan | null;
  cheapestRejected: CandidatePlan | null;
  alternatives: CandidatePlan[];
  savingsVsBaseline: number | null;
  blockReasons: string[];
  unconfirmedAssumptions: string[];
}

export interface MaskedEventInfo {
  eventId: string;
  subjectId: string;
  field: string;
  observableAt: string;
  reason: string;
  sourceRuleId?: string;
  removedStepIds: string[];
  derivedFromEventId?: string;
  /** Present only when caller has internal/debug visibility (never disclosed in naive view). */
  hiddenValueRedacted: true;
}

export interface ReplyIssue {
  periodKey: string;
  scope: string;
  code:
    | 'REPLY_MISSING'
    | 'REPLY_PENDING'
    | 'CANNOT_VERIFY'
    | 'WRONG_RESPONDENT'
    | 'WRONG_SCOPE'
    | 'LATE_REPLY'
    | 'STALE_COVERAGE'
    | 'BACKDATED_EVIDENCE'
    | 'INVALID_SUBJECT_SCOPE'
    | 'PROVISIONAL_REPLY'
    | 'RECONFIRM_AFTER_EDIT'
    | 'DRAFT_ONLY';
  message: string;
  expectedRespondent?: string;
  submittedBy?: string | null;
}

export interface PredictionTrace {
  subjectId: string;
  obligationId: string;
  scope: string;
  source: 'CURRENT_STATE' | 'HISTORY_EVENT' | 'TARGETED_REPLY' | 'UNCONFIRMED_FACT';
  witnessRouteId?: string;
  eventIds: string[];
  responseId?: string;
  summary: string;
  disclosureLevel: DisclosureLevel;
}

export interface UnresolvedTransition {
  subjectId: string;
  field: string;
  eventId: string;
  reason: string;
}

export interface ReconstructedSubjectState {
  subjectId: string;
  scope: string;
  fields: Record<
    string,
    {
      value: string | null;
      known: boolean;
      wasMasked: boolean;
      maskedEventCount: number;
    }
  >;
}

export interface PeriodPrediction {
  periodKey: string;
  localDate: string;
  isClose: boolean;
  planKey: string;
  planHash: string;
  predictedByObligation: Record<string, string[]>;
  evidenceComplete: boolean;
  coverageSatisfied: boolean;
  hypothetical: boolean;
  replyIssues: ReplyIssue[];
  missingReasons: string[];
  unresolvedTransitions: UnresolvedTransition[];
  ambiguousOrdering: Array<{ subjectId: string; field: string; observableAt: string; eventIds: string[] }>;
  maskedEvents: MaskedEventInfo[];
  visibleEventIds: string[];
  traces: PredictionTrace[];
  finalState: Record<string, ReconstructedSubjectState>;
  coverage: CoverageResult;
  dataQualityIssues: string[];
}

export interface ReplayResult {
  engineVersion: string;
  planKey: string;
  planHash: string;
  periods: PeriodPrediction[];
  predictionDigest: string;
  hypothetical: boolean;
  allEvidenceComplete: boolean;
  allCoverageSatisfied: boolean;
}

export interface ReplayOptions {
  /** Whether to enforce close-only requirements (false for fixed-method ordinary replay, true for calendar-aware). */
  enforceCloseRequirements?: boolean;
  /** Optional override for plan selection per periodKey (for calendar-aware replay). */
  planByPeriod?: Record<string, CandidatePlan>;
  /** Optional custom model per periodKey (for calendar-aware replay). */
  modelByPeriod?: Record<string, PlanningModel>;
  /** Period specs with frozen populations and completeness. */
  periodSpecs?: PeriodSpec[];
}

export interface ObligationComparison {
  obligationId: string;
  predicted: string[];
  expected: string[];
  missing: string[];
  extra: string[];
  listsEqual: boolean;
}

export interface PeriodComparison {
  periodKey: string;
  byObligation: Record<string, ObligationComparison>;
  listsEqual: boolean;
  evidenceComplete: boolean;
  coverageSatisfied: boolean;
  overallPass: boolean;
  missingCount: number;
  extraCount: number;
}

export interface ComparisonResult {
  periods: PeriodComparison[];
  matchingListPeriods: number;
  totalPeriods: number;
  passingOverallPeriods: number;
  allListsEqual: boolean;
  allEvidenceComplete: boolean;
  allCoverageSatisfied: boolean;
  allOverallPass: boolean;
  referenceSetId: string;
}

export interface RecoveryScheduleStep {
  stepId: string;
  label: string;
  owner: string;
  elapsedMinutes: number;
  prerequisiteIds: string[];
  available: boolean;
}

export interface RecoveryScheduleInput {
  deliveryDeadline: string;
  zone: string;
  steps: RecoveryScheduleStep[];
  policy: RecoveryPolicy;
  sourceUnavailable?: boolean;
  sourceUnavailableReason?: string;
}

export interface RecoveryResources {
  backupOwnerId: string;
  backupAvailable: boolean;
  ownerCapacityByActor?: Record<string, number>;
  unavailableActors?: string[];
}

export interface RecoveryDecision {
  status: 'OPEN' | 'CHECK_DUE' | 'WINDOW_CLOSED' | 'BACKUP_UNAVAILABLE' | 'SOURCE_UNAVAILABLE';
  canRecover: boolean;
  escalate: boolean;
  latestFallbackStart: string;
  checkGateAt: string;
  deliveryDeadline: string;
  now: string;
  marginMinutes: number;
  totalCriticalPathMinutes: number;
  stepDeadlines: Array<{
    stepId: string;
    label: string;
    owner: string;
    latestStart: string;
    latestFinish: string;
    elapsedMinutes: number;
  }>;
  reasons: string[];
  manualFallbackInstruction: string;
}

export interface BaselineDerivationResult {
  asOf: string;
  values: Record<string, Record<string, BaselineFieldValue>>;
  complete: boolean;
  missingReasons: string[];
  continuityErrors: string[];
}

export interface QuestionPriority {
  questionId: string;
  kind: 'SOURCE_ORIGIN' | 'REQUIREMENT_CONFIRMATION' | 'ROUTE_CONFIRMATION';
  targetId: string;
  scope: string;
  ownerActorId: string;
  prompt: string;
  mandatory: boolean;
  changesRequiredAction: boolean;
  effortDeltaMinutes: number;
  /** Plain explanation of both outcomes, including genuine cost ties. */
  explanation: string;
  /** Role whose work the answer affects. */
  affectedRole: string;
  branches: Array<{
    answerLabel: string;
    answerValue: string;
    minutes: number | null;
    proofStatus: ProofStatus;
    planKey: string | null;
    /** Readable plan for this answer, e.g. "History review + Jade check". */
    planSummary?: string;
  }>;
}

export interface ExplanationItem {
  subjectId: string;
  subjectLabel: string;
  obligationId: string;
  scope: string;
  status: 'COVERED' | 'MISSING' | 'EXTRA' | 'UNCONFIRMED';
  summary: string;
  witnessSteps: string[];
  removedPrerequisites: string[];
  redacted: boolean;
  confirmationRequest?: string;
}

export interface ExplanationResult {
  planKey: string;
  hypothetical: boolean;
  items: ExplanationItem[];
  gaps: Array<{
    gapId: string;
    scope: string;
    requirementLabel: string;
    reason: string;
    ownerActorId?: string;
    redacted: boolean;
    clarificationPrompt: string;
  }>;
}

export interface CounterfactualWorldView {
  label: string;
  isConstructed: boolean;
  visibleStatus: string | null;
  visibleDate: string | null;
  visibleHistory: Array<{ eventId: string; observableAt: string; field: string; value: string | null }>;
  naivePredictedMoved: boolean;
  repairedPredictedMoved: boolean;
  requiredFollowUp: boolean;
}

export interface CounterfactualComparison {
  subjectId: string;
  subjectLabel: string;
  scope: string;
  periodKey: string;
  removedEventId: string;
  removedStepIds: string[];
  worldA: CounterfactualWorldView;
  worldB: CounterfactualWorldView;
  indistinguishableWithoutCheck: boolean;
  separatedByCheck: boolean;
  summary: string;
}

export interface PeriodPriceRow {
  periodKey: string;
  localDate: string;
  isClose: boolean;
  baseMinutes: number | null;
  proposedMinutes: number | null;
  deltaMinutes: number | null;
  basePlanKey: string | null;
  proposedPlanKey: string | null;
  baseProofStatus: ProofStatus;
  proposedProofStatus: ProofStatus;
  baseSharedSteps: string[];
  proposedSharedSteps: string[];
}

export interface StrategyCalendarTotal {
  strategyId: string;
  label: string;
  totalMinutes: number;
  deltaVsProposed: number | null;
  deltaVsBase: number | null;
  perPeriodMinutes: number[];
}

export interface PriceComparison {
  startDate: string;
  count: number;
  periods: PeriodPriceRow[];
  baseTotalMinutes: number | null;
  proposedTotalMinutes: number | null;
  deltaTotalMinutes: number | null;
  affectedRoles: string[];
  survivingSharedSteps: string[];
  strategies: StrategyCalendarTotal[];
  baseFeasibleAll: boolean;
  proposedFeasibleAll: boolean;
}
