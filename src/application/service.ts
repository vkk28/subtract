import { assembleImpact, historicalCounts } from './outcomes';
import { currentEffort } from './worklog-ledger';
import { projectReview, stripDetail } from './review-read';
import { visiblePopulation, authorityCurrent, currentEvidence, eligibleRun, expectedDates, sameSet, scheduledWindow, sealId, upcoming, validateAnswers } from './validation';
import {
  AcknowledgeActionInputSchema,
  AcknowledgeInstructionInputSchema,
  ActivateTrialInputSchema,
  BindConfluenceSelectionInputSchema,
  CapturePageInputSchema,
  CloseTrialInputSchema,
  CommitActionsInputSchema,
  ComparePriceInputSchema,
  CompleteParallelInputSchema,
  ConfirmOriginInputSchema,
  ConfirmUseInputSchema,
  ContinueCaptureInputSchema,
  CreateRoutineInputSchema,
  DiscoverUsesInputSchema,
  ENGINE_VERSION,
  EvaluateRunInputSchema,
  FlagMissingUseInputSchema,
  OpenReviewInputSchema,
  PreviewActionsInputSchema,
  ProposeTrialInputSchema,
  PurgeReviewInputSchema,
  ReadRunInputSchema,
  ReconcileActionInputSchema,
  RecordEffortInputSchema,
  RehearseInputSchema,
  ResetSampleInputSchema,
  ResolveContextInputSchema,
  RestoreInputSchema,
  SaveSetupDraftInputSchema,
  ListSetupDraftsInputSchema,
  DeleteSetupDraftInputSchema,
  type RoutineSetup,
  type RequirementSchedule,
  SampleClockInputSchema,
  SaveVersionInputSchema,
  SealReferenceInputSchema,
  SignTrialInputSchema,
  StageTrialInputSchema,
  SubmitCheckInputSchema,
  WithdrawInputSchema,
  type ActionIntent,
  type ActionPreviewItem,
  type AuditEvent,
  type BaselineState,
  type CommandResponse,
  type CommandResultMeta,
  type EffortEntry,
  type EnvironmentMode,
  type EventRecord,
  type JobCheckpoint,
  type PeriodSpec,
  type PeriodWindow,
  type RoutineConfig,
  type SealedReferenceSet,
  type TargetedResponse,
  type TrialControlData,
  type TrialState,
  type WhatIfOverride,
} from '@subtract/contracts';
import {
  addDaysLocal,
  analyzeAlternatives,
  analyzeResilience,
  applyRequestChange,
  buildPeriodWindow,
  buildRoutineFromSetup,
  buildSandboxBundle,
  choose,
  compile,
  constructCounterfactual,
  evaluateCandidate,
  explain,
  localDateInZone,
  price,
  prioritizeQuestions,
  recovery,
  replay,
  replayPolicy,
  resolveOccurrenceDate,
  score,
  type AlternativeDiagnostic,
  type CandidatePlan,
  type ComparisonResult,
  type CompileOptions,
  type CounterfactualComparison,
  type ExplanationResult,
  type ImpactSummary,
  type PlanResult,
  type PriceComparison,
  type QuestionPriority,
  type RecoveryDecision,
  type ReplayResult,
  type ResilienceAnalysis,
} from '@subtract/engine';
import {
  CreateDecisionRecordInputSchema,
  CustomSandboxRoutineSchema,
  GetDecisionRecordInputSchema,
  ListAdjudicationsInputSchema,
  ListDecisionRecordsInputSchema,
  PreviewColdStartInputSchema,
  RecordAdjudicationInputSchema,
  RehearseFailureInputSchema,
} from '@subtract/contracts';
import type { AdjudicationRecordRow, DecisionRecordRow } from './ports';
import {
  buildRequiredSignatures,
  buildVisibility,
  hasRole,
  isAudienceBroaderThanSource,
  requireCoordinator,
  requireCoordinatorOrBackup,
  requireEvaluator,
  requireParticipant,
  strictestDisclosure,
} from './auth';
import {
  assertContextMatchesMode,
  assertNoSampleIdInLive,
  isSampleIdentifier,
  resolveEffectiveActor,
  resolveSampleNamespace,
  type TrustedContext,
} from './context';
import { AppError, describeUnexpectedError, logOperation, makeCorrelationId, makeOpaqueId, redactError } from './errors';
import {
  buildActionId,
  buildCorrelationMarker,
  buildEffectKey,
  buildTextFingerprint,
  digestCanonical,
} from './hashing';
import {
  MAX_CONTROL_DATA_BYTES,
  type Clock,
  type RoutineHeadRow,
  type RunRecord,
  type ServiceDependencies,
  type SnapshotPayload,
  type TrialStore,
  type WorkSource,
  type WorkWriter,
} from './ports';
import {
  computeNextActions,
  projectInstructionsForActor,
  projectConfigForActor,
  projectResponsesForActor,
  projectTrialForActor,
} from './projections';
import {
  DEFAULT_HR_SAMPLE_NOW_ISO,
  DEFAULT_SAMPLE_NOW_ISO,
  ensureSampleRoutine,
  resetSampleWorkspace,
} from './sample';
import { handleRovoExplainGap, handleRovoPriceRequest } from './rovo';
import { handleCheckAutomationMode } from './automation';
import { getPlanningSnapshot } from './snapshots';
export { getPlanningSnapshot };
import { resolveAllInstructions, scopesAffectedByFailedSteps, type ResolvedInstruction } from './instructions';
import * as Ext from './extensions';
import type { ServiceKit } from './extensions';
import { buildCaptureQueryDigest, finalizeCapture, runCaptureSteps } from './capture';

/** Placeholder actor used by the live setup form before the server knows the authenticated account. */
export const LIVE_SELF_PLACEHOLDER = 'self';

/** Rebinds every actor reference equal to `placeholder` to the authenticated `actorId` (server-trusted). */
export function bindPlaceholderActor(config: RoutineConfig, placeholder: string, actorId: string): RoutineConfig {
  const sub = (id: string | undefined) => (id === placeholder ? actorId : id);
  const hasReal = config.participants.some((p) => p.actorId === actorId);
  return {
    ...config,
    coordinatorId: sub(config.coordinatorId) ?? config.coordinatorId,
    participants: config.participants
      .filter((p) => !(hasReal && p.actorId === placeholder))
      .map((p) => ({ ...p, actorId: sub(p.actorId) ?? p.actorId, isBackupFor: p.isBackupFor.map((b) => sub(b) ?? b) })),
    scopes: config.scopes.map((s) => ({ ...s, ownerId: sub(s.ownerId) })),
    steps: config.steps.map((s) => ({ ...s, owner: sub(s.owner) ?? s.owner })),
    sourceRules: config.sourceRules.map((r) => ({ ...r, owner: sub(r.owner) ?? r.owner })),
    routes: config.routes.map((r) => ({ ...r, owner: sub(r.owner) })),
    requirements: config.requirements.map((r) => ({ ...r, recipientActorId: sub(r.recipientActorId) })),
    recoveryPolicy: { ...config.recoveryPolicy, backupOwnerId: sub(config.recoveryPolicy.backupOwnerId) },
  };
}

/** Binds the "self" placeholder in setup answers to the authenticated creator. */
export function bindSetupSelf(setup: RoutineSetup, actorId: string): RoutineSetup {
  const sub = (id: string) => (id === LIVE_SELF_PLACEHOLDER ? actorId : id);
  const subOpt = (id?: string) => (id === undefined ? undefined : sub(id));
  return {
    ...setup,
    coordinatorId: sub(setup.coordinatorId),
    evaluatorIds: setup.evaluatorIds.map(sub),
    backupId: subOpt(setup.backupId),
    people: setup.people.map((p) => ({ ...p, actorId: sub(p.actorId), backupFor: p.backupFor.map(sub) })),
    // A coordinator can propose an origin for someone else's group but cannot impersonate that owner:
    // only the signed-in creator's own groups count as confirmed answers.
    groups: setup.groups.map((g) => {
      const owner = sub(g.ownerId);
      const mine = owner === actorId;
      return {
        ...g,
        ownerId: owner,
        backupOwnerId: subOpt(g.backupOwnerId),
        dateOrigin: mine ? g.dateOrigin : ('UNKNOWN' as const),
        originConfirmedBy: mine && g.dateOrigin !== 'UNKNOWN' ? actorId : undefined,
        dateSourceReference: !mine && g.dateOrigin !== 'UNKNOWN' ? `Proposed by the coordinator (${g.dateOrigin === 'INDEPENDENT' ? 'independent' : 'only during the task'}); awaiting the owner` : g.dateSourceReference,
      };
    }),
    outputs: setup.outputs.map((o) => ({ ...o, ownerId: sub(o.ownerId), recipientActorId: sub(o.recipientActorId) })),
    alternatives: {
      history: setup.alternatives.history ? { ...setup.alternatives.history, ownerId: sub(setup.alternatives.history.ownerId) } : null,
      snapshot: setup.alternatives.snapshot ? { ...setup.alternatives.snapshot, ownerId: sub(setup.alternatives.snapshot.ownerId) } : null,
    },
    close: setup.close ? { ...setup.close, recipientActorId: sub(setup.close.recipientActorId) } : null,
  };
}

export interface ReviewViewPayload {
  reviewId: string;
  revision: number;
  state: TrialState;
  environment: EnvironmentMode;
  actorId: string;
  actorDisplayName: string;
  actorRoles: string[];
  config: RoutineConfig;
  evidencePaged?: boolean;
  nextOccurrence: string;
  periods: PeriodWindow[];
  periodSpecs: PeriodSpec[];
  planResult: PlanResult;
  hypotheticalPlanResult: PlanResult;
  baselineReplay: ReplayResult;
  naiveReplay: ReplayResult;
  chosenReplay: ReplayResult | null;
  policyReplay?: ReplayResult | null;
  policyPlanByPeriod?: Record<string, { planKey: string; recurringMinutes: number; modeByScope: Record<string, 'FULL' | 'CHECK' | 'SKIP'>; deliveryOptionId?: string; isClose: boolean; feasible: boolean }>;
  resilienceByPeriod?: Record<string, ResilienceAnalysis>;
  alternativeDiagnosticsByPeriod?: Record<string, AlternativeDiagnostic[]>;
  naiveComparison: ComparisonResult | null;
  chosenComparison: ComparisonResult | null;
  hypotheticalComparison: ComparisonResult | null;
  /** Pricing of the scenario on screen (equals savedCalendarPricing unless an unsaved draft is active). */
  calendarPricing: PriceComparison;
  /** Pricing of the saved plan, always labeled separately from a draft. */
  savedCalendarPricing: PriceComparison;
  scenario: { kind: 'SAVED' | 'DRAFT'; configVersion: number; overridesDigest: string | null; note: string };
  validationDiagnostics: ValidationDiagnostics | null;
  /** Current in-force instruction per group from the single server resolver (R03). */
  instructions: Record<string, ResolvedInstruction>;
  counterfactual: CounterfactualComparison | null;
  explanation: ExplanationResult | null;
  questions: QuestionPriority[];
  responses: TargetedResponse[];
  trial: TrialControlData | null;
  recoveryDecision: RecoveryDecision | null;
  impact: ImpactSummary;
  effortEntries: EffortEntry[];
  runs: Array<{
    outcomeDate?: string;
    runId: string;
    createdAt: string;
    planKey: string;
    planHash: string;
    predictionDigest: string;
    proofStatus: string;
    hypothetical: boolean;
    frozen: boolean;
    matchingListPeriods?: number;
    totalPeriods?: number;
    independent?: boolean;
    periodProblems?: string[];
    evaluatedBy?: string;
  }>;
  auditEvents: AuditEvent[];
  cycleHistory: Array<{ assigned:number; acknowledged:number; contacted:number; onTime:number; cycleKey: string; revision: number; disposition: string; planHash: string; recordedAt: string }>;
  canApprove: boolean;
  approvalBlockReasons: string[];
  capabilities: TrustedContext['capabilities'];
  hasSealedReference: boolean;
  latestSnapshotCompleteness: SnapshotPayload['completeness'] | 'NONE';
  captureStatus: {
    inUse: { snapshotId: string; completeness: SnapshotPayload['completeness']; capturedAt: string; population: number; eventCount: number; stale: boolean } | null;
    latestAttempt: { snapshotId: string; completeness: SnapshotPayload['completeness']; capturedAt: string; reasons: string[] } | null;
  };
  schemaReady: boolean;
  now: string;
}

class SampleVirtualClock implements Clock {
  private ms: number;
  constructor(initialIso: string) {
    this.ms = Date.parse(initialIso);
  }
  now(): string {
    return new Date(this.ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  nowMs(): number {
    return this.ms;
  }
  setIso(iso: string): void {
    const parsed = Date.parse(iso);
    if (Number.isNaN(parsed)) throw new AppError('VALIDATION_ERROR', `Invalid ISO timestamp: ${iso}`, { retryable: false });
    this.ms = parsed;
  }
  advanceMinutes(minutes: number): void {
    this.ms += minutes * 60_000;
  }
}

/**
 * Sample-only sandboxed WorkWriter that NEVER touches Jira.
 */
class SampleWorkWriter implements WorkWriter {
  private seq = 1000;
  readonly issues = new Map<string, { id: string; key: string; projectKey: string; summary: string; assigneeId: string | null; labels: string[]; status: string; links: string[] }>();

  async createIssue(params: {
    projectKey: string;
    summary: string;
    assigneeId: string | null;
    labels: string[];
  }): Promise<{ id: string; key: string }> {
    this.seq += 1;
    const id = `sample-issue-${this.seq}`;
    const key = `${params.projectKey}-S${this.seq}`;
    this.issues.set(id, {
      id,
      key,
      projectKey: params.projectKey,
      summary: params.summary,
      assigneeId: params.assigneeId,
      labels: [...params.labels],
      status: 'Open',
      links: [],
    });
    return { id, key };
  }

  async linkIssues(params: { inwardIssueId: string; outwardIssueId: string }): Promise<{ linked: boolean }> {
    const a = this.issues.get(params.inwardIssueId);
    if (a) a.links.push(params.outwardIssueId);
    return { linked: true };
  }

  async transitionIssue(params: { issueId: string; transitionId: string }): Promise<void> {
    const a = this.issues.get(params.issueId);
    if (a) a.status = params.transitionId;
  }
}

function assertControlDataSize(control: TrialControlData | null): void {
  if (!control) return;
  const serialized = JSON.stringify(control);
  const bytes = new TextEncoder().encode(serialized).length;
  if (bytes > MAX_CONTROL_DATA_BYTES) {
    throw new AppError(
      'JOURNAL_CAPACITY_EXCEEDED',
      `Authoritative control journal exceeded the ${MAX_CONTROL_DATA_BYTES}-byte limit (${bytes} bytes). Compact completed entries before mutating.`,
      { retryable: false, nextAction: 'Close and archive the current cycle before opening a new one.' },
    );
  }
}

function compactAcceptedCommands(ids: string[], nextId: string): string[] {
  const merged = ids.includes(nextId) ? ids : [...ids, nextId];
  return merged.length > 200 ? merged.slice(merged.length - 200) : merged;
}

function overridesToCompileOptions(ov?: WhatIfOverride): CompileOptions {
  if (!ov) return {};
  return {
    assumeAllIndependent: ov.assumeAllIndependent,
    isClose: ov.forceClose,
    sourceOriginOverrides: ov.sourceOrigins,
    stepMinuteOverrides: ov.stepMinutes,
    stepAvailableOverrides: ov.stepAvailable,
    requirementActiveOverrides: ov.requirementActive,
    routeConfirmedOverrides: ov.routeConfirmed,
    forcedChoices: ov.forcedChoices,
  };
}

function applyCadenceOverrides(config: RoutineConfig, ov?: WhatIfOverride): RoutineConfig {
  let out = config;
  for (const change of ov?.requestChanges ?? []) {
    const applied = applyRequestChange(out, change);
    if (applied.clarification) {
      throw new AppError('CLARIFICATION_REQUIRED', applied.clarification, { retryable: false });
    }
    out = applied.config;
  }
  if (!ov?.requirementCadence || Object.keys(ov.requirementCadence).length === 0) return out;
  config = out;
  return {
    ...config,
    requirements: config.requirements.map((r) => {
      const next = ov.requirementCadence[r.id];
      if (!next) return r;
      return {
        ...r,
        cadence: next,
        closeOnly: next === 'MONTHLY_CLOSE',
      };
    }),
  };
}

export interface ComparisonSummary {
  matchingListPeriods: number;
  passingOverallPeriods: number;
  totalPeriods: number;
  failingPeriods: string[];
}

export interface ValidationDiagnostics {
  fixedMethodPlanKey: string;
  fixedMethodMinutes: number;
  ordinaryRules: ComparisonSummary | null;
  closeRulesEnforced: ComparisonSummary | null;
  perDatePolicy: (ComparisonSummary & { planByPeriod: Record<string, { planKey: string; minutes: number }>; policyDigest: string }) | null;
  note: string;
}

function summarizeComparison(c: ComparisonResult): ComparisonSummary {
  return {
    matchingListPeriods: c.matchingListPeriods,
    passingOverallPeriods: c.passingOverallPeriods,
    totalPeriods: c.totalPeriods,
    failingPeriods: c.periods.filter((p) => !p.overallPass).map((p) => p.periodKey),
  };
}

function hasEffectiveOverrides(ov?: WhatIfOverride): boolean {
  if (!ov) return false;
  return (
    ov.assumeAllIndependent ||
    Object.keys(ov.sourceOrigins).length > 0 ||
    Object.keys(ov.stepMinutes).length > 0 ||
    Object.keys(ov.stepAvailable).length > 0 ||
    Object.keys(ov.requirementActive).length > 0 ||
    Object.keys(ov.requirementCadence).length > 0 ||
    Object.keys(ov.forcedChoices).length > 0 ||
    ov.routeConfirmed && Object.keys(ov.routeConfirmed).length > 0 ||
    (ov.requestChanges?.length ?? 0) > 0 ||
    (ov.eventOverrides?.length ?? 0) > 0 ||
    (ov.addedEvents?.length ?? 0) > 0 ||
    (ov.unavailableActors?.length ?? 0) > 0 ||
    (ov.forceCloseDates?.length ?? 0) > 0 ||
    typeof ov.forceClose === 'boolean'
  );
}

function mergeActionLists(journal: ReadonlyArray<ActionIntent>, stored: ReadonlyArray<ActionIntent>): ActionIntent[] {
  const byEffect = new Map(journal.map((a) => [a.effectKey, a]));
  for (const a of stored) byEffect.set(a.effectKey, a);
  return [...byEffect.values()];
}

function formatDuration(minutes: number): string {
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const sign = minutes < 0 ? '-' : '';
  if (h === 0) return `${sign}${m} min`;
  if (m === 0) return `${sign}${h} h`;
  return `${sign}${h} h ${m} min`;
}

export class SubtractService {
  private readonly sampleWriters = new Map<string, SampleWorkWriter>();
  private readonly sampleClocks: Map<string, SampleVirtualClock>;

  constructor(private readonly deps: ServiceDependencies) {
    this.sampleClocks = new Map();
    if (deps.sampleClocks) {
      for (const [k, v] of deps.sampleClocks.entries()) {
        this.sampleClocks.set(k, v as SampleVirtualClock);
      }
    }
  }

  private resolveStore(ctx: TrustedContext, mode: EnvironmentMode): { store: TrialStore; tenantKey: string } {
    if (mode === 'SAMPLE') {
      return {
        store: this.deps.sampleStore ?? this.deps.store,
        tenantKey: resolveSampleNamespace(ctx),
      };
    }
    return {
      store: this.deps.store,
      tenantKey: ctx.installationId,
    };
  }

  private resolveClock(ctx: TrustedContext, mode: EnvironmentMode, scenarioKey: 'commercial' | 'hr' = 'commercial'): Clock {
    if (mode === 'LIVE') return this.deps.clock;
    const ns = resolveSampleNamespace(ctx);
    let clock = this.sampleClocks.get(ns);
    if (!clock) {
      clock = new SampleVirtualClock(scenarioKey === 'hr' ? DEFAULT_HR_SAMPLE_NOW_ISO : DEFAULT_SAMPLE_NOW_ISO);
      this.sampleClocks.set(ns, clock);
    }
    return clock;
  }

  private resolveSampleWriter(namespace: string): SampleWorkWriter {
    let w = this.sampleWriters.get(namespace);
    if (!w) {
      w = new SampleWorkWriter();
      this.sampleWriters.set(namespace, w);
    }
    return w;
  }

  private async ensureSchemaReadyForLive(mode: EnvironmentMode): Promise<boolean> {
    if (mode === 'SAMPLE') return true;
    const status = await this.deps.store.getSchemaStatus();
    if (!status.ready) {
      throw new AppError(
        'SCHEMA_PENDING',
        'Preparing workspace: Forge SQL schema migration is still running. You can explore the sample workspace while it finishes.',
        { retryable: true, nextAction: 'Retry in a few seconds or switch to the isolated sample workspace.' },
      );
    }
    return true;
  }

  private async verifyLiveAnchor(mode: EnvironmentMode, config: RoutineConfig, actorId: string): Promise<void> {
    if (mode !== 'LIVE') return;
    if (!config.anchor || config.anchor.kind === 'SAMPLE') {
      throw new AppError('ACCESS_REQUIRED', 'Live reviews require an authorized Jira or Confluence anchor.', { retryable: false });
    }
    const ok = config.anchor.kind==='CONFLUENCE_PAGE' ? await this.deps.pageSource.getPage({actorId,pageId:config.anchor.id}).then(p=>Boolean(p && !p.restricted),()=>false) : await this.deps.workSource.canAccessAnchor({
      actorId,
      kind: config.anchor.kind,
      id: config.anchor.id,
    });
    if (!ok) {
      throw new AppError('ACCESS_REQUIRED', 'You do not currently have permission to access this review anchor.', {
        retryable: false,
        nextAction: 'Request access from the project or space administrator.',
      });
    }
  }

  /**
   * Evaluates trial expiry lazily on every read and command (§10), even if the
   * scheduled trigger ran late or was missed.
   */
  private async enforceLazyExpiry(
    store: TrialStore,
    head: RoutineHeadRow,
    nowIso: string,
  ): Promise<RoutineHeadRow> {
    const trial = head.controlData;
    if (!trial) return head;
    const expirable: TrialState[] = ['PARALLEL','REVIEWING_OUTCOME','ACTIVE', 'EVALUATING', 'STAGING', 'AWAITING_APPROVAL', 'RECOVERING'];
    if (!expirable.includes(head.state)) return head;
    if (Date.parse(trial.expiresAt) > Date.parse(nowIso)) return head;

    const nextTrial: TrialControlData = {
      ...trial,
      instructionsValid: false,
      disposition: 'EXPIRED',
      closedAt: trial.closedAt ?? nowIso,
    };
    const res = await store.casUpdateHead({
      installationId: head.installationId,
      routineId: head.routineId,
      expectedRevision: head.revision,
      expectedState: head.state,
      nextState: 'EXPIRED',
      nextPlanHash: head.planHash,
      nextActiveCycleId: null,
      nextControlData: nextTrial,
      nextExpiresAt: null,
      nextDueAt: null,
      updatedAt: nowIso,
    });
    if (res.updated && res.current) {
      await store.saveCycleRecord({
        installationId: head.installationId,
        routineId: head.routineId,
        cycleKey: trial.cycleKey,
        revision: res.current.revision,
        planHash: trial.planHash,
        disposition: 'EXPIRED',
        controlData: nextTrial,
        recordedAt: nowIso,
      });
      await store.appendAuditEvents(head.installationId, [
        {
          id: makeOpaqueId('aud'),
          routineId: head.routineId,
          revision: res.current.revision,
          ordinal: 0,
          actorId: 'system:expiry-guard',
          operation: 'EXPIRE_TRIAL',
          changedScope: trial.cycleKey,
          reason: `Authority expired at ${trial.expiresAt}; defaulted immediately to original work.`,
          sourceHashes: [trial.planHash],
          result: 'OK',
          summary: 'Expired trial defaulted to original work.',
          correlationId: makeCorrelationId(),
          occurredAt: nowIso,
        },
      ]);
      return res.current;
    }
    return (await store.getHead(head.installationId, head.routineId)) ?? head;
  }

  /**
   * The same server-side readiness checks on proposal follow-ups, signing, staging and activation:
   * the plan must still be what was approved, validation must still hold, and nothing unresolved may remain.
   * Fails safely (blocks) on stale evidence, unresolved decisions, revoked access, unverified work or expiry.
   */
  private async assertTrialReadiness(store: TrialStore, config: RoutineConfig, head: RoutineHeadRow, nowIso: string, stage: 'sign' | 'stage' | 'activate'): Promise<void> {
    const trial = head.controlData;
    if (!trial) throw new AppError('INVALID_TRANSITION', 'There is no proposed cycle.', { retryable: false });
    if (Date.parse(trial.expiresAt) <= Date.parse(nowIso)) {
      throw new AppError('APPROVAL_BLOCKED', 'The window for this cycle has ended. Propose a new cycle.', { retryable: false });
    }
    const compiled = compile(config, trial.periodWindow);
    if (!compiled.ok) throw new AppError('APPROVAL_BLOCKED', 'The routine no longer compiles; review the setup.', { retryable: false });
    const current = choose(compiled.model, { maxAlternatives: 1 }).chosenPlan;
    if (!current || current.planHash !== trial.planHash || config.version < trial.routineVersion) {
      throw new AppError('PLAN_HASH_MISMATCH', 'The routine changed after this cycle was proposed. Review the new plan and approve it again.', { retryable: false, nextAction: 'Reload and review the updated proposal.' });
    }
    if (!trial.parallelPassed || (head.environment==='LIVE' && !await eligibleRun(store,head.installationId,config,trial.parallelRunId,trial.periodWindow,trial.planKey,nowIso,ENGINE_VERSION))) {
      throw new AppError('APPROVAL_BLOCKED', 'Independent validation has not passed for this plan.', { retryable: false, nextAction: 'Complete parallel validation first.' });
    }
    const open = config.concerns.filter((c) => c.status === 'OPEN');
    if (open.length > 0) throw new AppError('APPROVAL_BLOCKED', 'An unresolved “I still use this” report pauses this change.', { retryable: false });
    if (config.discoveryLinks.some((l) => l.status === 'SUGGESTED')) {
      throw new AppError('APPROVAL_BLOCKED', 'Discovered dependencies still need an owner’s review.', { retryable: false });
    }
    if (config.confluenceBindings.some((b) => b.status === 'NEEDS_REVIEW')) {
      throw new AppError('APPROVAL_BLOCKED', 'A linked document passage changed and needs its owner’s review.', { retryable: false });
    }
    void stage;
  }

  private async loadRoutine(
    ctx: TrustedContext,
    mode: EnvironmentMode,
    reviewId: string,
    actorId: string,
  ): Promise<{ store: TrialStore; tenantKey: string; head: RoutineHeadRow; config: RoutineConfig; nowIso: string }> {
    assertContextMatchesMode(ctx, mode);
    assertNoSampleIdInLive(mode, [reviewId], 'review ID');
    await this.ensureSchemaReadyForLive(mode);
    const { store, tenantKey } = this.resolveStore(ctx, mode);
    let head = await store.getHead(tenantKey, reviewId);
    if (!head) {
      throw new AppError('NOT_FOUND', 'Review not found or inaccessible in this installation.', {
        retryable: false,
        nextAction: 'Open an existing review or create a new routine from a Jira project.',
      });
    }
    if (head.environment !== mode) {
      throw new AppError(
        mode === 'LIVE' ? 'SAMPLE_ID_FORBIDDEN' : 'ACCESS_REQUIRED',
        'Environment mismatch between request and review.',
        { retryable: false },
      );
    }
    const version = await store.getVersion(tenantKey, reviewId, head.activeConfigVersion);
    if (!version) {
      throw new AppError('NOT_FOUND', 'Active routine configuration version is missing.', { retryable: false });
    }
    requireParticipant(version.config,actorId);
    const scenarioKey = version.config.domain === 'HR' ? 'hr' : 'commercial';
    const nowIso = this.resolveClock(ctx, mode, scenarioKey).now();
    head = await this.enforceLazyExpiry(store, head, nowIso);
    await this.verifyLiveAnchor(mode, version.config, actorId);
    if(mode==='LIVE' && !await visiblePopulation(this.deps.workSource,version.config,actorId)) throw new AppError('ACCESS_REQUIRED','The captured selection is no longer fully visible.',{retryable:false});
    return { store, tenantKey, head, config: version.config, nowIso };
  }

  private async recordAudit(
    store: TrialStore,
    tenantKey: string,
    routineId: string,
    revision: number,
    actorId: string,
    operation: string,
    changedScope: string,
    reason: string,
    sourceHashes: string[],
    result: AuditEvent['result'],
    summary: string,
    correlationId: string,
    occurredAt: string,
    ordinal = 0,
  ): Promise<void> {
    await store.appendAuditEvents(tenantKey, [
      {
        id: makeOpaqueId('aud'),
        routineId,
        revision,
        ordinal,
        actorId,
        operation,
        changedScope,
        reason,
        sourceHashes,
        result,
        summary,
        correlationId,
        occurredAt,
      },
    ]);
  }

  /**
   * Publishes an immutable candidate version and moves the head with one conditional update (R10).
   * The version slot is allocated past every existing slot (including lost-race orphans) and inserted
   * insert-only; a lost head race can never overwrite the winner or attach a different payload to
   * its version. The loser gets STALE_REVISION and a CONFLICT audit entry.
   */
  private async publishVersion(params: {
    store: TrialStore;
    tenantKey: string;
    head: RoutineHeadRow;
    draft: RoutineConfig;
    actorId: string;
    nowIso: string;
    reason: string;
    correlationId: string;
    operation: string;
    expectedRevision: number;
    nextState?: TrialState;
    nextControl?: TrialControlData | null;
    nextPlanHash?: string;
    changedScope?: string;
    summary?: string;
  }): Promise<{ head: RoutineHeadRow; config: RoutineConfig }> {
    const { store, tenantKey, head, actorId, nowIso } = params;
    let nextConfig: RoutineConfig | null = null;
    for (let attempt = 0; attempt < 4 && !nextConfig; attempt++) {
      const maxId = await store.getMaxVersionId(tenantKey, head.routineId);
      const versionId = Math.max(maxId, head.activeConfigVersion, params.draft.version - 1) + 1;
      const candidate: RoutineConfig = { ...params.draft, version: versionId };
      const configHash = digestCanonical(candidate);
      const ins = await store.insertVersion({
        installationId: tenantKey,
        routineId: head.routineId,
        versionId,
        configHash,
        schemaVersion: 1,
        config: candidate,
        createdBy: actorId,
        createdAt: nowIso,
        reason: params.reason.slice(0, 500),
      });
      if (ins.inserted || ins.existingHash === configHash) nextConfig = candidate;
    }
    if (!nextConfig) {
      throw new AppError('STALE_REVISION', 'Another configuration was saved at the same time. Reload and reapply your edits.', { retryable: true });
    }
    const nextControl = params.nextControl === undefined ? head.controlData : params.nextControl;
    assertControlDataSize(nextControl);
    const cas = await store.casUpdateHead({
      installationId: tenantKey,
      routineId: head.routineId,
      expectedRevision: params.expectedRevision,
      nextState: params.nextState ?? head.state,
      nextPlanHash: params.nextPlanHash ?? head.planHash,
      nextActiveCycleId: head.activeCycleId,
      nextActiveConfigVersion: nextConfig.version,
      nextControlData: nextControl,
      nextExpiresAt: nextControl?.expiresAt ?? head.expiresAt,
      nextDueAt: nextControl?.checkGateAt ?? head.nextDueAt,
      updatedAt: nowIso,
    });
    if (!cas.updated || !cas.current) {
      await this.recordAudit(store, tenantKey, head.routineId, cas.current?.revision ?? head.revision, actorId, params.operation, params.changedScope ?? 'routine', params.reason, [], 'CONFLICT', `Lost a concurrent save; candidate v${nextConfig.version} was not published.`, params.correlationId, nowIso, 1);
      throw new AppError('STALE_REVISION', 'Another update was saved first. Reload to see the current version, then reapply your edits.', {
        retryable: true,
        nextAction: 'Reload the latest review and reapply your edits.',
        details: { currentRevision: cas.current?.revision ?? null },
      });
    }
    await this.recordAudit(store, tenantKey, head.routineId, cas.current.revision, actorId, params.operation, params.changedScope ?? 'routine', params.reason, params.nextPlanHash ? [params.nextPlanHash] : [], 'OK', params.summary ?? `Published version ${nextConfig.version}`, params.correlationId, nowIso);
    return { head: cas.current, config: nextConfig };
  }

  private computeRecoveryForPlan(
    config: RoutineConfig,
    period: PeriodWindow,
    modeByScope: Record<string, 'FULL' | 'CHECK' | 'SKIP'>,
    deliveryOptionId: string | undefined,
    nowIso: string,
    targetScopes?: string[],
    opts?: { sourceUnavailable?: boolean; sourceUnavailableReason?: string },
  ): RecoveryDecision {
    const scopesToRestore =
      targetScopes && targetScopes.length > 0
        ? targetScopes
        : Object.entries(modeByScope)
            .filter(([, m]) => m === 'CHECK' || m === 'SKIP')
            .map(([s]) => s);

    const scheduleSteps = [];
    const fullIds: string[] = [];
    for (const s of scopesToRestore) {
      const fullStep = config.steps.find((st) => st.scope === s && st.kind === 'PREP');
      if (fullStep) {
        fullIds.push(fullStep.id);
        scheduleSteps.push({
          stepId: fullStep.id,
          label: fullStep.label,
          owner: fullStep.owner,
          elapsedMinutes: fullStep.elapsedMinutes,
          prerequisiteIds: [],
          available: fullStep.available,
        });
      }
    }

    const delGroup = config.choiceGroups.find((g) => g.kind === 'DELIVERY');
    const delOpt = delGroup?.options.find((o) => o.id === deliveryOptionId) ?? delGroup?.options[0];
    if (delOpt) {
      for (const sid of delOpt.stepIds) {
        const st = config.steps.find((x) => x.id === sid);
        if (st) {
          scheduleSteps.push({
            stepId: st.id,
            label: st.label,
            owner: st.owner,
            elapsedMinutes: st.elapsedMinutes,
            prerequisiteIds: [...fullIds],
            available: st.available,
          });
        }
      }
    }

    const backupId = config.recoveryPolicy.backupOwnerId ?? config.coordinatorId;
    const backupParticipant = config.participants.find((p) => p.actorId === backupId);
    const unavailableActors = config.participants.filter((p) => !p.available).map((p) => p.actorId);

    return recovery(
      {
        deliveryDeadline: period.deliveryDeadline,
        zone: config.zone,
        steps: scheduleSteps,
        policy: config.recoveryPolicy,
        sourceUnavailable: opts?.sourceUnavailable,
        sourceUnavailableReason: opts?.sourceUnavailableReason,
      },
      {
        backupOwnerId: backupId,
        backupAvailable: backupParticipant ? backupParticipant.available : true,
        unavailableActors,
      },
      nowIso,
    );
  }

  private async assembleReviewView(params: {
    ctx: TrustedContext;
    store: TrialStore;
    tenantKey: string;
    head: RoutineHeadRow;
    config: RoutineConfig;
    actorId: string;
    nowIso: string;
    detail?: boolean;
    overrides?: WhatIfOverride;
  }): Promise<ReviewViewPayload> {
    const { ctx, store, tenantKey, head, config, actorId, nowIso, overrides } = params;
    const participant = requireParticipant(config, actorId);
    const visibility = buildVisibility(config, participant);

    const effectiveConfigBase = applyCadenceOverrides(config, overrides);
    const unavailableSet = new Set(overrides?.unavailableActors ?? []);
    const effectiveConfig: RoutineConfig =
      unavailableSet.size > 0
        ? {
            ...effectiveConfigBase,
            participants: effectiveConfigBase.participants.map((p) =>
              unavailableSet.has(p.actorId) ? { ...p, available: false } : p,
            ),
          }
        : effectiveConfigBase;
    const allSnapshots = await store.listSnapshots(tenantKey, config.id);
    const snapshot = allSnapshots.find((x) => x.completeness === 'COMPLETE') ?? allSnapshots[0] ?? null;
    const latestAttempt = allSnapshots[0] ?? null;
    const forceCloseSet = new Set(overrides?.forceCloseDates ?? []);
    const rawPeriods: PeriodWindow[] =
      snapshot && snapshot.periods.length > 0
        ? snapshot.periods
        : [upcoming(config,nowIso)];
    const periods: PeriodWindow[] =
      forceCloseSet.size > 0
        ? rawPeriods.map((p) => (forceCloseSet.has(p.localDate) ? { ...p, isClose: true } : p))
        : rawPeriods;
    const latestPeriod = periods[periods.length - 1]!;
    const ordinaryPeriod = periods.find((p) => !p.isClose) ?? latestPeriod;
    const compileOpts = overridesToCompileOptions(overrides);

    const compiled = compile(effectiveConfig, ordinaryPeriod, {
      ...compileOpts,
      isClose: compileOpts.isClose ?? false,
    });
    if (!compiled.ok) {
      throw new AppError('VALIDATION_ERROR', `Configuration invalid: ${compiled.errors[0]?.message ?? 'unknown'}`, {
        retryable: false,
        details: { errors: compiled.errors },
      });
    }
    const model = compiled.model;
    const planResult = choose(model, {
      maxNodes: overrides?.maxNodes,
    });

    const hypCompiled = compile(effectiveConfig, ordinaryPeriod, {
      ...compileOpts,
      isClose: compileOpts.isClose ?? false,
      assumeAllIndependent: true,
    });
    const hypModel = hypCompiled.ok ? hypCompiled.model : model;
    const hypotheticalPlanResult = choose(hypModel, { maxAlternatives: 2 });

    const baseline: BaselineState = snapshot?.baseline ?? {
      asOf: ordinaryPeriod.previousCutoff,
      values: {},
      source: 'UNKNOWN',
      complete: false,
      missingReasons: ['No baseline snapshot captured yet.'],
    };
    const rawEvents: EventRecord[] = snapshot?.events ?? [];
    const evOverrideMap = new Map((overrides?.eventOverrides ?? []).map((eo) => [eo.eventId, eo]));
    const events: EventRecord[] = [
      ...rawEvents.flatMap((ev) => {
        const eo = evOverrideMap.get(ev.id);
        if (!eo) return [ev];
        if (eo.removed) return [];
        return [{
          ...ev,
          newValue: eo.newValue !== undefined ? eo.newValue : ev.newValue,
          observableAt: eo.observableAt ?? ev.observableAt,
        }];
      }),
      ...(overrides?.addedEvents ?? []),
    ];
    let responses: TargetedResponse[] = await store.listResponses(tenantKey, config.id);
    if (responses.length === 0 && snapshot?.responses.length) {
      responses = snapshot.responses;
    }
    // No reply can certify observations the server has not reached yet (R11).
    responses = responses.filter((r) => !r.submittedAt || Date.parse(r.submittedAt) <= Date.parse(nowIso));
    if (overrides?.missingReplyKeys?.length) {
      const drop = new Set(overrides.missingReplyKeys);
      responses = responses.filter((r) => !drop.has(`${r.periodKey}::${r.scope}`));
    }

    const naivePlan: CandidatePlan =
      planResult.bestRejectedShortcut ??
      evaluateCandidate(model, hypotheticalPlanResult.chosenPlan?.selectedChoices ?? model.baselineChoices);

    const baselineReplay = replay(planResult.baselinePlan, model, baseline, events, responses, periods, {
      periodSpecs: snapshot?.periodSpecs,
    });
    const naiveReplay = replay(naivePlan, model, baseline, events, responses, periods, {
      periodSpecs: snapshot?.periodSpecs,
    });
    const chosenReplay = planResult.chosenPlan
      ? replay(planResult.chosenPlan, model, baseline, events, responses, periods, {
          periodSpecs: snapshot?.periodSpecs,
        })
      : null;

    const refSet = await store.getLatestReferenceSet(tenantKey, config.id);
    const canSeeRef = hasRole(participant, 'COORDINATOR', 'EVALUATOR', 'RECIPIENT', 'FINANCE', 'PRODUCER', 'BACKUP');
    const naiveComparison = refSet && canSeeRef ? score(naiveReplay.periods, refSet) : null;
    const chosenComparison = refSet && canSeeRef && chosenReplay ? score(chosenReplay.periods, refSet) : null;

    let hypotheticalComparison: ComparisonResult | null = null;
    if (refSet && canSeeRef && hypotheticalPlanResult.chosenPlan) {
      const hypRep = replay(hypotheticalPlanResult.chosenPlan, hypModel, baseline, events, responses, periods, {
        periodSpecs: snapshot?.periodSpecs,
      });
      hypotheticalComparison = score(hypRep.periods, refSet);
    }

    const calendarStart =
      config.domain === 'COMMERCIAL' && head.environment === 'SAMPLE'
        ? '2026-11-06'
        : upcoming(config,nowIso).localDate;
    const calendarCount = config.domain === 'HR' ? 1 : 4;
    // One scenario drives every number: the saved plan and any unsaved draft are priced separately (R04).
    const savedCalendarPricing = price({ config, startDate: calendarStart, count: calendarCount });
    const isDraft = Boolean(overrides) && hasEffectiveOverrides(overrides);
    const calendarPricing = isDraft
      ? price({
          config,
          proposedConfig: effectiveConfig,
          proposedOptions: { ...compileOpts, isClose: undefined },
          startDate: calendarStart,
          count: calendarCount,
        })
      : savedCalendarPricing;

    // Validation diagnostics (R05): the fixed ordinary method under ordinary rules and under close
    // rules are distinct diagnostics; the actual per-date policy is validated separately.
    let validationDiagnostics: ValidationDiagnostics | null = null;
    let policyReplayOut: ReplayResult | null = null;
    let policyPlanByPeriodOut: Record<string, { planKey: string; recurringMinutes: number; modeByScope: Record<string, 'FULL' | 'CHECK' | 'SKIP'>; deliveryOptionId?: string; isClose: boolean; feasible: boolean }> = {};
    let resilienceByPeriod: Record<string, ResilienceAnalysis> | undefined;
    let alternativeDiagnosticsByPeriod: Record<string, AlternativeDiagnostic[]> | undefined;
    if (planResult.chosenPlan) {
      const fixedClose = replay(planResult.chosenPlan, model, baseline, events, responses, periods, {
        periodSpecs: snapshot?.periodSpecs,
        enforceCloseRequirements: true,
      });
      const policy = replayPolicy({
        config: effectiveConfig,
        periods,
        baseline,
        events,
        responses,
        periodSpecs: snapshot?.periodSpecs,
        compileOptions: { ...compileOpts, isClose: undefined },
      });
      if (policy) {
        policyReplayOut = policy.replay;
        policyPlanByPeriodOut = Object.fromEntries(
          Object.entries(policy.planByPeriod).map(([k, p]) => [
            k,
            {
              planKey: p.planKey,
              recurringMinutes: p.recurringMinutes,
              modeByScope: p.modeByScope,
              deliveryOptionId: p.deliveryOptionId,
              isClose: periods.find((per) => per.key === k)?.isClose ?? false,
              feasible: p.feasible,
            },
          ]),
        );
      }
      // Keep base payload compact on large populations (A10 budget) — compute resilience for ordinary & close representative periods.
      if (effectiveConfig.subjects.length * periods.length <= 250) {
        resilienceByPeriod = {};
        alternativeDiagnosticsByPeriod = {};
        const repOrdinary = [...periods].reverse().find((p) => !p.isClose) ?? latestPeriod;
        const repClose = [...periods].reverse().find((p) => p.isClose);
        for (const rep of [repOrdinary, ...(repClose && repClose.key !== repOrdinary.key ? [repClose] : [])]) {
          const rc = compile(effectiveConfig, rep, { ...compileOpts, isClose: rep.isClose });
          if (!rc.ok) continue;
          const rPlan = choose(rc.model, { maxAlternatives: 6 });
          resilienceByPeriod[rep.key] = analyzeResilience({ config: effectiveConfig, model: rc.model, planResult: rPlan, period: rep, nowIso });
          alternativeDiagnosticsByPeriod[rep.key] = analyzeAlternatives({ config: effectiveConfig, model: rc.model, planResult: rPlan });
        }
        // Mirror representative diagnostics onto matching ordinary/close period keys without re-solving.
        for (const per of periods) {
          if (resilienceByPeriod[per.key]) continue;
          const src = per.isClose && repClose ? repClose.key : repOrdinary.key;
          if (resilienceByPeriod[src]) resilienceByPeriod[per.key] = { ...resilienceByPeriod[src]!, periodKey: per.key, localDate: per.localDate, isClose: per.isClose };
          if (alternativeDiagnosticsByPeriod[src]) alternativeDiagnosticsByPeriod[per.key] = alternativeDiagnosticsByPeriod[src]!;
        }
      }
      validationDiagnostics = {
        fixedMethodPlanKey: planResult.chosenPlan.planKey,
        fixedMethodMinutes: planResult.chosenPlan.recurringMinutes,
        ordinaryRules: refSet && canSeeRef && chosenReplay ? summarizeComparison(score(chosenReplay.periods, refSet)) : null,
        closeRulesEnforced: refSet && canSeeRef ? summarizeComparison(score(fixedClose.periods, refSet)) : null,
        perDatePolicy:
          policy && refSet && canSeeRef
            ? {
                ...summarizeComparison(score(policy.replay.periods, refSet)),
                planByPeriod: Object.fromEntries(
                  Object.entries(policy.planByPeriod).map(([k, p]) => [k, { planKey: p.planKey, minutes: p.recurringMinutes }]),
                ),
                policyDigest: policy.policyDigest,
              }
            : null,
        note: 'The ordinary score never transfers to the per-date policy. Close dates are validated with close obligations enforced.',
      };
    }

    // Build counterfactual comparison automatically for the first masked CHANGED_IN_WINDOW event (no hardcoded names/weeks!).
    let counterfactual: CounterfactualComparison | null = null;
    if (planResult.chosenPlan && config.obligations.some((o) => o.kind === 'CHANGED_IN_WINDOW')) {
      for (const pPred of naiveReplay.periods) {
        const masked = pPred.maskedEvents[0];
        if (!masked) continue;
        const ev = events.find((e) => e.id === masked.eventId);
        if (!ev) continue;
        try {
          counterfactual = constructCounterfactual({
            model,
            naivePlan,
            repairedPlan: planResult.chosenPlan,
            baseline,
            events,
            responses,
            periods,
            targetPeriodKey: pPred.periodKey,
            targetSubjectId: masked.subjectId,
            targetEventId: masked.eventId,
          });
          break;
        } catch {
          // ignore if counterfactual cannot be built on incomplete data
        }
      }
    }

    const focusPred =
      naiveReplay.periods.find((p) => {
        const c = naiveComparison?.periods.find((cp) => cp.periodKey === p.periodKey);
        return c ? !c.listsEqual : p.maskedEvents.length > 0;
      }) ?? naiveReplay.periods[naiveReplay.periods.length - 1];
    const explanation = focusPred ? explain(naivePlan, model, focusPred, naiveComparison, visibility) : null;

    const questions = prioritizeQuestions(effectiveConfig, latestPeriod);

    // The action store is the source of truth for external effects; overlay it on the journal.
    const storedActions = head.controlData ? await store.listActions(tenantKey, config.id, head.controlData.cycleKey) : [];
    const activeTrial: TrialControlData | null = head.controlData
      ? {
          ...head.controlData,
          actionIntents: mergeActionLists(head.controlData.actionIntents, storedActions),
        }
      : null;
    if (activeTrial && head.environment==='LIVE' && activeTrial.instructionsValid &&
        !await authorityCurrent(store,tenantKey,config,activeTrial,nowIso,ENGINE_VERSION)) activeTrial.instructionsValid=false;
    const instructions = projectInstructionsForActor(
      resolveAllInstructions({ head: { ...head, controlData: activeTrial }, config, nowIso, storedActions }),
      participant,
    );
    const recPlan = activeTrial
      ? { modeByScope: activeTrial.modeByScope, deliveryOptionId: activeTrial.selectedChoices.delivery, period: activeTrial.periodWindow }
      : planResult.chosenPlan
        ? { modeByScope: planResult.chosenPlan.modeByScope, deliveryOptionId: planResult.chosenPlan.deliveryOptionId, period: latestPeriod }
        : null;
    const recoveryDecision = recPlan
      ? this.computeRecoveryForPlan(effectiveConfig, recPlan.period, recPlan.modeByScope, recPlan.deliveryOptionId, nowIso)
      : null;

    const effortEntries = currentEffort(await store.listEffortEntries(tenantKey, config.id));
    const runs = await store.listRuns(tenantKey, config.id);
    const auditEvents = await store.listAuditEvents(tenantKey, config.id, 100);
    const cycleHistory = await store.listCycleRecords(tenantKey, config.id);
    const impact=await assembleImpact({store,tenantKey,config,head,calendarPricing,planResult,refSet,canSeeRef,activeTrial,
      chosenReplay,cycleHistory,runs,effortEntries,periods,nowIso});

    const approvalBlockReasons: string[] = [...planResult.blockReasons];
    if (!config.fieldMap.confirmed && head.environment === 'LIVE') {
      approvalBlockReasons.push('Field mapping has not been confirmed yet.');
    }
    if (!snapshot || snapshot.completeness !== 'COMPLETE') {
      approvalBlockReasons.push('Historical snapshot is missing or incomplete; run prospective parallel validation first.');
    }
    if (chosenReplay && !chosenReplay.allEvidenceComplete) {
      approvalBlockReasons.push('Required evidence is incomplete for one or more periods (check missing replies or data quality).');
    }
    if (chosenComparison && !chosenComparison.allOverallPass) {
      approvalBlockReasons.push('One or more validation periods failed against the sealed reference.');
    }
    const staleBindings = config.confluenceBindings.filter((b) => b.status === 'NEEDS_REVIEW');
    if (staleBindings.length > 0) {
      approvalBlockReasons.push(`${staleBindings.length} linked document passage(s) changed and need the owner’s review.`);
    }
    const openConcerns = config.concerns.filter((c) => c.status === 'OPEN');
    if (openConcerns.length > 0) {
      approvalBlockReasons.push(`${openConcerns.length} “I still use this” report(s) are unresolved.`);
    }
    const unconfirmedLinks = config.discoveryLinks.filter((l) => l.status === 'SUGGESTED');
    if (unconfirmedLinks.length > 0) {
      approvalBlockReasons.push(`${unconfirmedLinks.length} discovered dependency link(s) still need owner review.`);
    }
    if (overrides && Object.keys(overrides.sourceOrigins).length + Object.keys(overrides.stepMinutes).length + Object.keys(overrides.stepAvailable).length > 0) {
      approvalBlockReasons.push('Unsaved what-if preview active. Save the version before proposing a trial.');
    }

    const canApprove = approvalBlockReasons.length === 0 && Boolean(planResult.chosenPlan) && !planResult.hypothetical;
    const schemaStatus = head.environment === 'LIVE' ? await store.getSchemaStatus() : { ready: true };

    return projectReview({
      reviewId: config.id,
      revision: head.revision,
      state: head.state,
      environment: head.environment,
      actorId: participant.actorId,
      actorDisplayName: participant.displayName,
      actorRoles: participant.roles,
      nextOccurrence: upcoming(config,nowIso).localDate,
      config: projectConfigForActor(config, participant),
      periods,
      periodSpecs: snapshot?.periodSpecs ?? [],
      planResult,
      hypotheticalPlanResult,
      baselineReplay,
      naiveReplay,
      chosenReplay,
      policyReplay: policyReplayOut,
      policyPlanByPeriod: policyPlanByPeriodOut,
      resilienceByPeriod,
      alternativeDiagnosticsByPeriod,
      naiveComparison,
      chosenComparison,
      hypotheticalComparison,
      calendarPricing,
      savedCalendarPricing,
      scenario: {
        kind: isDraft ? 'DRAFT' : 'SAVED',
        configVersion: config.version,
        overridesDigest: isDraft ? digestCanonical(overrides) : null,
        note: isDraft ? 'Unsaved scenario. A preview cannot grant authority; save a version to make it the plan.' : 'Saved plan.',
      },
      validationDiagnostics,
      instructions,
      counterfactual,
      explanation,
      questions,
      responses: projectResponsesForActor(responses, participant, visibility),
      trial: projectTrialForActor(activeTrial, participant),
      recoveryDecision,
      impact,
      effortEntries,
      runs: runs.map((r) => ({
        outcomeDate: r.runId.startsWith('outcome-') ? r.replayResult.periods[0]?.periodKey : undefined,
        runId: r.runId,
        createdAt: r.createdAt,
        planKey: r.planKey,
        planHash: r.planHash,
        predictionDigest: r.predictionDigest,
        proofStatus: r.proofStatus,
        hypothetical: r.hypothetical,
        frozen: r.frozen,
        matchingListPeriods: r.comparison?.matchingListPeriods,
        totalPeriods: r.comparison?.totalPeriods,
        independent: r.independent,
        periodProblems: r.periodProblems,
        evaluatedBy: r.evaluatedBy,
      })),
      auditEvents,
      cycleHistory: cycleHistory.map((c) => ({
        ...historicalCounts(c.controlData),
        cycleKey: c.cycleKey,
        revision: c.revision,
        disposition: c.disposition,
        planHash: c.planHash,
        recordedAt: c.recordedAt,
      })),
      canApprove,
      approvalBlockReasons,
      capabilities: ctx.capabilities,
      hasSealedReference: Boolean(refSet),
      latestSnapshotCompleteness: snapshot?.completeness ?? 'NONE',
      captureStatus: {
        inUse: snapshot
          ? {
              snapshotId: snapshot.snapshotId,
              completeness: snapshot.completeness,
              capturedAt: snapshot.createdAt,
              population: snapshot.periodSpecs[snapshot.periodSpecs.length - 1]?.frozenPopulation.length ?? 0,
              eventCount: snapshot.events.length,
              stale: Date.parse(nowIso) - Date.parse(snapshot.createdAt) > 8 * 86_400_000,
            }
          : null,
        latestAttempt:
          latestAttempt && latestAttempt.snapshotId !== snapshot?.snapshotId
            ? {
                snapshotId: latestAttempt.snapshotId,
                completeness: latestAttempt.completeness,
                capturedAt: latestAttempt.createdAt,
                reasons: latestAttempt.periodSpecs.flatMap((ps) => ps.missingReasons).slice(0, 5),
              }
            : null,
      },
      schemaReady: schemaStatus.ready,
      now: nowIso,
    },participant,params.detail);
  }

  private buildMeta(
    view: { revision: number; environment: EnvironmentMode; state: TrialState; trial: TrialControlData | null; canApprove: boolean; planResult: PlanResult; latestSnapshotCompleteness: string; schemaReady: boolean; now: string; config: RoutineConfig; actorId: string },
    correlationId: string,
  ): CommandResultMeta {
    const participant = view.config.participants.find((p) => p.actorId === view.actorId) ?? {
      actorId: view.actorId,
      displayName: view.actorId,
      roles: ['VIEWER' as const],
      scopes: [],
      disclosureLevel: 'PUBLIC_PROJECT' as const,
      available: true,
      isBackupFor: [],
    };
    const evidenceStatus = view.planResult.hypothetical
      ? 'HYPOTHETICAL'
      : view.latestSnapshotCompleteness === 'COMPLETE'
        ? 'COMPLETE'
        : view.latestSnapshotCompleteness === 'PARTIAL_ACCESS'
          ? 'PARTIAL_ACCESS'
          : view.latestSnapshotCompleteness === 'INCOMPLETE'
            ? 'INCOMPLETE'
            : 'PENDING';
    return {
      revision: view.revision,
      mode: view.environment,
      evidenceStatus,
      nextActions: computeNextActions({
        state: view.state,
        trial: view.trial,
        participant,
        canApprove: view.canApprove,
        isHypothetical: view.planResult.hypothetical,
      }),
      correlationId,
      now: view.now,
      schemaReady: view.schemaReady,
    };
  }

  private async wrap<T>(
    ctx: TrustedContext,
    mode: EnvironmentMode,
    fn: (correlationId: string) => Promise<{ data: T; meta: CommandResultMeta }>,
  ): Promise<CommandResponse<T>> {
    const correlationId = makeCorrelationId();
    try {
      const res = await fn(correlationId);
      return { ok: true, data: res.data, meta: res.meta };
    } catch (err) {
      const payload = redactError(err, correlationId);
      // Redacted operational log only (duration/status/code/correlationId — never sensitive payloads!).
      console.error(
        JSON.stringify({
          level: 'error',
          code: payload.code,
          correlationId,
          mode,
          tenant: ctx.installationId.slice(0, 16),
          ...(err instanceof AppError ? {} : describeUnexpectedError(err)),
        }),
      );
      return { ok: false, error: payload };
    }
  }

  private parseOrThrow<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } } }, raw: unknown): T {
    const res = schema.safeParse(raw);
    if (!res.success) {
      const first = res.error.issues[0];
      throw new AppError(
        'VALIDATION_ERROR',
        `Invalid request${first?.path.length ? ` at ${first.path.map(String).join('.')}` : ''}: ${first?.message ?? 'validation failed'}`,
        { retryable: false },
      );
    }
    return res.data;
  }

  private async getWorkWriter(ctx: TrustedContext, mode: EnvironmentMode): Promise<WorkWriter> {
    if (mode === 'SAMPLE') {
      return this.resolveSampleWriter(resolveSampleNamespace(ctx));
    }
    return this.deps.workWriter;
  }

  private async getWorkSource(ctx: TrustedContext, mode: EnvironmentMode): Promise<WorkSource> {
    if (mode === 'SAMPLE') {
      const writer = this.resolveSampleWriter(resolveSampleNamespace(ctx));
      return {
        ...this.deps.workSource,
        async checkPermissions() {
          return { granted: { BROWSE_PROJECTS: true, CREATE_ISSUES: true, EDIT_ISSUES: true, LINK_ISSUES: true }, denied: [] };
        },
        async getCreateMeta({ projectKey, issueTypeId }) {
          return { projectKey, issueTypeId, requiredFields: ['summary', 'issuetype', 'project'], allowsLabels: true, allowsAssignee: true, allowsDueDate: true, metadataVersion: 'sample-v1' };
        },
        async getIssue({ issueIdOrKey }) {
          for (const iss of writer.issues.values()) {
            if (iss.id === issueIdOrKey || iss.key === issueIdOrKey) {
              return { ...iss, fields: {} };
            }
          }
          return null;
        },
        async searchByCorrelationMarker({ marker }) {
          const out = [];
          for (const iss of writer.issues.values()) {
            if (iss.labels.includes(marker)) {
              out.push({ id: iss.id, key: iss.key, summary: iss.summary, assigneeId: iss.assigneeId, labels: iss.labels });
            }
          }
          return out;
        },
      };
    }
    return this.deps.workSource;
  }


  /** Protected helpers exposed to extension command modules. */
  sweepReplacements(installationId:string) {
    return Ext.sweepReplacements(this.kit(),installationId);
  }

  private kit(): ServiceKit {
    return {
      deps: this.deps,
      wrap: (ctx, mode, fn) => this.wrap(ctx, mode, fn),
      parse: (schema, raw) => this.parseOrThrow(schema, raw),
      load: async (ctx, mode, reviewId, actorId) => {
        const loaded=await this.loadRoutine(ctx,mode,reviewId,actorId);
        if(mode==='LIVE' && hasRole(requireParticipant(loaded.config,actorId),'EVALUATOR'))
          throw new AppError('ACCESS_REQUIRED','Use the independent validation workspace.',{retryable:false});
        return loaded;
      },
      resolveStore: (ctx, mode) => this.resolveStore(ctx, mode),
      now: (ctx, mode) => this.resolveClock(ctx, mode).now(),
      audit: (store, tenantKey, routineId, revision, actorId, operation, scope, reason, result, summary, correlationId, nowIso) =>
        this.recordAudit(store, tenantKey, routineId, revision, actorId, operation, scope, reason, [], result, summary, correlationId, nowIso),
      publish: (p) => this.publishVersion(p),
      ensureSchema: (mode) => this.ensureSchemaReadyForLive(mode),
    };
  }
  exitParallel(ctx: TrustedContext, raw: unknown) {
    return Ext.exitParallel(this.kit(), ctx, raw);
  }
  saveValidationPlan(ctx: TrustedContext, raw: unknown) {
    return Ext.saveValidationPlan(this.kit(), ctx, raw);
  }
  proposeBinding(ctx: TrustedContext, raw: unknown) {
    return Ext.proposeBinding(this.kit(), ctx, raw);
  }
  confirmBinding(ctx: TrustedContext, raw: unknown) {
    return Ext.confirmBinding(this.kit(), ctx, raw);
  }
  previewWording(ctx: TrustedContext, raw: unknown) {
    return Ext.previewWording(this.kit(), ctx, raw);
  }
  recheckBindings(ctx: TrustedContext, raw: unknown) {
    return Ext.recheckBindings(this.kit(), ctx, raw);
  }
  findPassage(ctx: TrustedContext, raw: unknown) {
    return Ext.findPassage(this.kit(), ctx, raw);
  }
  proposeSharedLink(ctx: TrustedContext, raw: unknown) {
    return Ext.proposeSharedLink(this.kit(), ctx, raw);
  }
  confirmSharedLink(ctx: TrustedContext, raw: unknown) {
    return Ext.confirmSharedLink(this.kit(), ctx, raw);
  }
  getRetirementReport(ctx: TrustedContext, raw: unknown) {
    return Ext.getRetirementReport(this.kit(), ctx, raw);
  }
  listSharedTasks(ctx: TrustedContext, raw: unknown) {
    return Ext.listSharedTasks(this.kit(), ctx, raw);
  }
  proposeReplacement(ctx: TrustedContext, raw: unknown) {
    return Ext.proposeReplacement(this.kit(), ctx, raw);
  }
  startReplacement(ctx: TrustedContext, raw: unknown) {
    return Ext.startReplacement(this.kit(), ctx, raw);
  }
  recordReplacementObservation(ctx: TrustedContext, raw: unknown) {
    return Ext.recordReplacementObservation(this.kit(), ctx, raw);
  }
  listReplacements(ctx: TrustedContext, raw: unknown) {
    return Ext.listReplacements(this.kit(), ctx, raw);
  }
  getMyWork(ctx: TrustedContext, raw: unknown) {
    return Ext.getMyWork(this.kit(), ctx, raw);
  }
  reportStillUse(ctx: TrustedContext, raw: unknown) {
    return Ext.reportStillUse(this.kit(), ctx, raw);
  }
  resolveConcern(ctx: TrustedContext, raw: unknown) {
    return Ext.resolveConcern(this.kit(), ctx, raw);
  }
  archiveReview(ctx: TrustedContext, raw: unknown) {
    return Ext.archiveReview(this.kit(), ctx, raw);
  }
  restoreArchived(ctx: TrustedContext, raw: unknown) {
    return Ext.restoreArchived(this.kit(), ctx, raw);
  }
  previewPurge(ctx: TrustedContext, raw: unknown) {
    return Ext.previewPurge(this.kit(), ctx, raw);
  }
  importWorklogs(ctx: TrustedContext, raw: unknown) {
    return Ext.importWorklogs(this.kit(), ctx, raw);
  }
  getBreakEven(ctx: TrustedContext, raw: unknown) {
    return Ext.getBreakEven(this.kit(), ctx, raw);
  }
  suggestRoutines(ctx: TrustedContext, raw: unknown) {
    return Ext.suggestRoutines(this.kit(), ctx, raw);
  }
  previewSource(ctx: TrustedContext, raw: unknown) {
    return Ext.previewSource(this.kit(), ctx, raw);
  }
  detectChanges(ctx: TrustedContext, raw: unknown) {
    return Ext.detectChangesCommand(this.kit(), ctx, raw);
  }
  async runRetention(ctx: TrustedContext) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      const actorId = resolveEffectiveActor(ctx, 'LIVE');
      await this.ensureSchemaReadyForLive('LIVE');
      // The sweep is limited to this installation and to reviews the caller coordinates.
      const result = await Ext.runRetentionSweep(this.deps, ctx.installationId);
      void actorId;
      return { data: result, meta: { revision: 0, mode: 'LIVE', evidenceStatus: 'COMPLETE', nextActions: [], correlationId, now: this.deps.clock.now(), schemaReady: true } };
    });
  }

  // ===================== COMMANDS (§12) =====================

  async getSchemaStatus(ctx: TrustedContext) {
    return this.wrap(ctx, ctx.environment, async (correlationId) => {
      const status = ctx.environment === 'LIVE' ? await this.deps.store.getSchemaStatus() : { ready: true, requiredMigration: 'sample', appliedMigrations: [], pendingMigrations: [] };
      return {
        data: status,
        meta: {
          revision: 0,
          mode: ctx.environment,
          evidenceStatus: 'PENDING',
          nextActions: status.ready ? ['openReview'] : ['retryMigrations', 'openReview'],
          correlationId,
          now: this.deps.clock.now(),
          schemaReady: status.ready,
        },
      };
    });
  }

  async retryMigrations(ctx: TrustedContext) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      assertContextMatchesMode(ctx, 'LIVE');
      try {
        await this.deps.queue.push(
          'subtract-migrations',
          { type: 'MIGRATE', installationId: ctx.installationId, jobId: makeOpaqueId('mig') },
          { concurrencyKey: 'migrations' },
        );
      } catch {
        // Non-fatal: fall through to direct migration attempt below.
      }
      const status = await this.deps.store.runMigrations(ctx.installationId);
      return {
        data: status,
        meta: {
          revision: 0,
          mode: 'LIVE',
          evidenceStatus: 'PENDING',
          nextActions: status.ready ? ['listRoutines', 'createRoutine'] : ['retryMigrations'],
          correlationId,
          now: this.deps.clock.now(),
          schemaReady: status.ready,
        },
      };
    });
  }

  async listRoutines(ctx: TrustedContext, raw: { mode?: EnvironmentMode } = {}) {
    const mode: EnvironmentMode = raw.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, mode, async (correlationId) => {
      assertContextMatchesMode(ctx, mode);
      await this.ensureSchemaReadyForLive(mode);
      const { store, tenantKey } = this.resolveStore(ctx, mode);
      if (mode === 'SAMPLE') {
        const now = this.resolveClock(ctx, 'SAMPLE').now();
        await ensureSampleRoutine({ store, namespace: tenantKey, scenarioKey: 'commercial', nowIso: now });
        await ensureSampleRoutine({ store, namespace: tenantKey, scenarioKey: 'hr', nowIso: now });
      }
      const heads = await store.listHeads(tenantKey);
      // Live: only list routines the caller participates in (titles are not public; §9.2 assignment scoping).
      const liveActor = mode === 'LIVE' ? resolveEffectiveActor(ctx, 'LIVE') : null;
      const summaries = [];
      for (const h of heads) {
        const v = await store.getVersion(tenantKey, h.routineId, h.activeConfigVersion);
        if (!v) continue;
        if (liveActor && !await this.verifyLiveAnchor('LIVE',v.config,liveActor).then(()=>true,()=>false)) continue;
        if (liveActor && !v.config.participants.some((p) => p.actorId === liveActor)) continue;
        summaries.push({
          reviewId: h.routineId,
          title: v.config.title,
          domain: v.config.domain,
          state: h.state,
          revision: h.revision,
          updatedAt: h.updatedAt,
          environment: h.environment,
        });
      }
      return {
        data: { routines: summaries },
        meta: {
          revision: 0,
          mode,
          evidenceStatus: 'PENDING',
          nextActions: ['openReview', 'createRoutine'],
          correlationId,
          now: this.resolveClock(ctx, mode).now(),
          schemaReady: true,
        },
      };
    });
  }

  async listJiraProjects(ctx: TrustedContext) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      assertContextMatchesMode(ctx, 'LIVE');
      const actorId = resolveEffectiveActor(ctx, 'LIVE');
      const projects = await this.deps.workSource.listProjects(actorId);
      return {
        data: { projects },
        meta: { revision: 0, mode: 'LIVE', evidenceStatus: 'PENDING', nextActions: ['listJiraFields'], correlationId, now: this.deps.clock.now(), schemaReady: true },
      };
    });
  }

  async listJiraFields(ctx: TrustedContext) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      assertContextMatchesMode(ctx, 'LIVE');
      const actorId = resolveEffectiveActor(ctx, 'LIVE');
      const fields = await this.deps.workSource.listFields(actorId);
      return {
        data: { fields },
        meta: { revision: 0, mode: 'LIVE', evidenceStatus: 'PENDING', nextActions: ['createRoutine'], correlationId, now: this.deps.clock.now(), schemaReady: true },
      };
    });
  }

  async evidencePage(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'SAMPLE' ? 'SAMPLE' : 'LIVE';
    return this.wrap(ctx, preMode, async (cid) => {
      const input = raw as { reviewId: string; mode?: EnvironmentMode; periodKey: string; revision: number; offset: number; digest: string; sampleActorId?: string };
      const mode: EnvironmentMode = input.mode === 'SAMPLE' ? 'SAMPLE' : 'LIVE';
      assertContextMatchesMode(ctx, mode);
      const actorId = resolveEffectiveActor(ctx, mode, input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, mode, input.reviewId, actorId);
      const participant = requireParticipant(loaded.config, actorId);
      if (mode === 'LIVE' && hasRole(participant, 'EVALUATOR')) {
        throw new AppError('ACCESS_REQUIRED', 'Predictions stay hidden until your independent reference is sealed.', { retryable: false });
      }
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId, detail: true });
      if (
        view.revision !== input.revision ||
        input.digest !== view.baselineReplay.predictionDigest ||
        !Number.isSafeInteger(input.offset) ||
        input.offset < 0
      ) {
        throw new AppError('STALE_REVISION', 'Open the current review first.', { retryable: true });
      }
      const allowedScopes = hasRole(participant, 'COORDINATOR', 'RECIPIENT', 'FINANCE', 'BACKUP')
        ? null
        : new Set(participant.scopes);
      const visibleSubjects = allowedScopes
        ? view.config.subjects.filter((s) => allowedScopes.has(s.scope))
        : view.config.subjects;
      const cases = visibleSubjects.slice(input.offset, input.offset + 100);
      const rows = cases.map((s) => ({
        id: s.id,
        key: s.key,
        label: s.label,
        scope: s.scope,
        scopeLabel: view.config.scopes.find((sc) => sc.id === s.scope)?.label ?? s.scope,
        plans: [view.baselineReplay, view.naiveReplay, view.policyReplay ?? view.chosenReplay].map((r) => {
          const period = r?.periods.find((p) => p.periodKey === input.periodKey);
          const fields = period?.finalState[s.id]?.fields ?? {};
          const formattedFields = Object.entries(fields).map(([name, cell]) => ({
            field: name,
            value: cell.known ? (cell.value ?? 'Unset') : 'Unknown',
            wasMasked: cell.wasMasked,
          }));
          return {
            state: period?.finalState[s.id],
            formattedFields,
            traces: (period?.traces ?? [])
              .filter((t) => t.subjectId === s.id)
              .map((t) => ({
                obligationId: t.obligationId,
                source: t.source,
                summary: t.summary,
                eventCount: t.eventIds.length,
              })),
          };
        }),
      }));
      const next = input.offset + rows.length;
      return {
        data: { rows, total: visibleSubjects.length, next: next < visibleSubjects.length ? next : null },
        meta: this.buildMeta(view, cid),
      };
    });
  }

  async openReview(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(OpenReviewInputSchema, raw ?? {});
      assertContextMatchesMode(ctx, input.mode);
      const actorId = resolveEffectiveActor(
        ctx,
        input.mode,
        input.sampleActorId ?? (input.scenarioKey === 'hr' ? 'sample:hr:coord' : undefined),
      );
      const { store, tenantKey } = this.resolveStore(ctx, input.mode);

      let reviewId = input.reviewId;
      if (input.mode === 'SAMPLE') {
        const scenario = input.scenarioKey ?? (reviewId?.includes('hr') ? 'hr' : 'commercial');
        const clock = this.resolveClock(ctx, 'SAMPLE', scenario);
        reviewId = await ensureSampleRoutine({
          store,
          namespace: tenantKey,
          scenarioKey: scenario,
          nowIso: clock.now(),
        });
        // If switching scenarios without explicit sampleActorId, ensure actor belongs to that scenario.
        const head = await store.getHead(tenantKey, reviewId);
        const ver = head ? await store.getVersion(tenantKey, reviewId, head.activeConfigVersion) : null;
        const resolvedActor =
          ver && ver.config.participants.some((p) => p.actorId === actorId)
            ? actorId
            : ver?.config.coordinatorId ?? actorId;
        const loaded = await this.loadRoutine(ctx, 'SAMPLE', reviewId, resolvedActor);
        const view = await this.assembleReviewView({
          ctx,
          ...loaded,
          actorId: resolvedActor,
        });
        return { data: view, meta: this.buildMeta(view, correlationId) };
      }

      // LIVE mode: look up by reviewId or resolve the anchor to authorized routines (R07).
      await this.ensureSchemaReadyForLive('LIVE');
      if (!reviewId && input.anchor) {
        assertNoSampleIdInLive('LIVE', [input.anchor.id], 'anchor ID');
        const candidates = await this.findContextCandidates(ctx, actorId, input.anchor);
        if (candidates.length === 0) {
          throw new AppError('NOT_FOUND', 'No review you can access covers this item yet.', {
            retryable: false,
            nextAction: 'Start a review of this report, or ask the coordinator to add you.',
          });
        }
        if (candidates.length > 1) {
          throw new AppError('AMBIGUOUS_CONTEXT', `This item is part of ${candidates.length} reviews. Choose one.`, {
            retryable: false,
            nextAction: 'Pick the review you want to open.',
            details: { candidates },
          });
        }
        reviewId = candidates[0]!.reviewId;
      }
      if (!reviewId) {
        throw new AppError('NOT_FOUND', 'No live review is linked to this item or request yet.', {
          retryable: false,
          nextAction: 'Create a new routine from an authorized Jira project or issue.',
        });
      }
      const loaded = await this.loadRoutine(ctx, 'LIVE', reviewId, actorId);
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  /**
   * Resolves a Jira issue, project or Confluence page to the routines the actor may open: membership
   * through captured cases, source projects, staged tasks/follow-ups and Confluence bindings — never
   * "the most recent routine". Restricted or non-participant routines are omitted entirely.
   */
  private async findContextCandidates(
    ctx: TrustedContext,
    actorId: string,
    anchor: { kind: 'JIRA_PROJECT' | 'JIRA_ISSUE' | 'CONFLUENCE_PAGE' | 'SAMPLE'; id: string },
  ): Promise<Array<{ reviewId: string; title: string; state: TrialState; matchReason: string; roles: string[] }>> {
    if (anchor.kind === 'SAMPLE') throw new AppError('VALIDATION_ERROR', 'Unsupported anchor type for live reviews.', { retryable: false });
    const { store, tenantKey } = this.resolveStore(ctx, 'LIVE');
    let issue: Awaited<ReturnType<WorkSource['getIssue']>> = null;
    if (anchor.kind === 'JIRA_ISSUE') {
      issue = await this.deps.workSource.getIssue({ actorId, issueIdOrKey: anchor.id }).catch(() => null);
      if (!issue) return []; // No current source access: reveal nothing.
    }
    if (anchor.kind === 'CONFLUENCE_PAGE') {
      if (!ctx.capabilities.confluenceConnected) return [];
      const page = await this.deps.pageSource.getPage({ actorId, pageId: anchor.id }).catch(() => null);
      if (!page || page.restricted) return [];
    }
    const out: Array<{ reviewId: string; title: string; state: TrialState; matchReason: string; roles: string[] }> = [];
    for (const h of await store.listHeads(tenantKey)) {
      if (h.environment !== 'LIVE') continue;
      const v = await store.getVersion(tenantKey, h.routineId, h.activeConfigVersion);
      if (!v) continue;
      const cfg = v.config;
      const participant = cfg.participants.find((p) => p.actorId === actorId);
      if (!participant) continue;
      let reason: string | null = null;
      if (anchor.kind === 'JIRA_ISSUE' && issue) {
        if (cfg.anchor?.kind === 'JIRA_ISSUE' && (cfg.anchor.id === issue.id || cfg.anchor.id === issue.key)) reason = 'Review started from this issue';
        else if (cfg.subjects.some((x) => x.id === issue!.id)) reason = 'Captured case in this review';
        else if (h.controlData?.actionIntents.some((a) => a.externalIssueId === issue!.id)) reason = 'Task or follow-up created by this review';
        else if (cfg.sourceProjectKeys.includes(issue.projectKey)) reason = `Covers project ${issue.projectKey}`;
      } else if (anchor.kind === 'JIRA_PROJECT') {
        if (cfg.sourceProjectKeys.includes(anchor.id) || cfg.sourceProjectIds.includes(anchor.id) || cfg.anchor?.id === anchor.id) reason = `Covers project ${anchor.id}`;
      } else if (anchor.kind === 'CONFLUENCE_PAGE') {
        if (cfg.anchor?.kind === 'CONFLUENCE_PAGE' && cfg.anchor.id === anchor.id) reason = 'Review started from this page';
        else if (cfg.confluenceBindings.some((b) => b.pageId === anchor.id && b.status !== 'DISMISSED')) reason = 'A passage on this page is linked to this review';
      }
      if (!reason) continue;
      if (cfg.anchor && cfg.anchor.kind !== 'SAMPLE') {
        const ok = cfg.anchor.kind==='CONFLUENCE_PAGE' ? await this.deps.pageSource.getPage({actorId,pageId:cfg.anchor.id}).then(p=>Boolean(p && !p.restricted),()=>false) : await this.deps.workSource.canAccessAnchor({ actorId, kind: cfg.anchor.kind, id: cfg.anchor.id }).catch(() => false);
        if (!ok) continue;
      }
      out.push({ reviewId: h.routineId, title: cfg.title, state: h.state, matchReason: reason, roles: participant.roles });
    }
    // Stable order: strongest match first, then title.
    const rank = (r: string) => (r.startsWith('Review started') ? 0 : r.startsWith('Captured') || r.startsWith('Task') || r.startsWith('A passage') ? 1 : 2);
    return out.sort((a, b) => rank(a.matchReason) - rank(b.matchReason) || a.title.localeCompare(b.title));
  }

  async saveSetupDraft(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'SAMPLE' ? 'SAMPLE' : 'LIVE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(SaveSetupDraftInputSchema, raw);
      assertContextMatchesMode(ctx, input.mode);
      await this.ensureSchemaReadyForLive(input.mode);
      const actorId = resolveEffectiveActor(ctx, input.mode);
      const { store, tenantKey } = this.resolveStore(ctx, input.mode);
      const size = new TextEncoder().encode(JSON.stringify(input.draft)).length;
      if (size > 200_000) throw new AppError('VALIDATION_ERROR', 'This draft is too large to save.', { retryable: false });
      const draftId = input.draftId ?? makeOpaqueId('draft');
      const nowIso = this.resolveClock(ctx, input.mode).now();
      await store.saveSetupDraft(tenantKey, { draftId, ownerActorId: actorId, environment: input.mode, step: input.step, draft: input.draft, updatedAt: nowIso });
      return {
        data: { draftId, savedAt: nowIso },
        meta: { revision: 0, mode: input.mode, evidenceStatus: 'PENDING', nextActions: ['createRoutine'], correlationId, now: nowIso, schemaReady: true },
      };
    });
  }

  async listSetupDrafts(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'SAMPLE' ? 'SAMPLE' : 'LIVE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ListSetupDraftsInputSchema, raw ?? {});
      assertContextMatchesMode(ctx, input.mode);
      await this.ensureSchemaReadyForLive(input.mode);
      const actorId = resolveEffectiveActor(ctx, input.mode);
      const { store, tenantKey } = this.resolveStore(ctx, input.mode);
      const drafts = (await store.listSetupDrafts(tenantKey, actorId)).filter((d) => d.environment === input.mode);
      return {
        data: { drafts: drafts.map((d) => ({ draftId: d.draftId, step: d.step, draft: d.draft, updatedAt: d.updatedAt })) },
        meta: { revision: 0, mode: input.mode, evidenceStatus: 'PENDING', nextActions: ['saveSetupDraft'], correlationId, now: this.resolveClock(ctx, input.mode).now(), schemaReady: true },
      };
    });
  }

  async deleteSetupDraft(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'SAMPLE' ? 'SAMPLE' : 'LIVE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(DeleteSetupDraftInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode);
      const { store, tenantKey } = this.resolveStore(ctx, input.mode);
      await store.deleteSetupDraft(tenantKey, actorId, input.draftId);
      return {
        data: { deleted: true },
        meta: { revision: 0, mode: input.mode, evidenceStatus: 'PENDING', nextActions: [], correlationId, now: this.resolveClock(ctx, input.mode).now(), schemaReady: true },
      };
    });
  }

  async listPeople(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      assertContextMatchesMode(ctx, 'LIVE');
      const actorId = resolveEffectiveActor(ctx, 'LIVE');
      const query = String((raw as { query?: unknown } | null)?.query ?? '').slice(0, 100);
      const people = await this.deps.workSource.searchPeople({ actorId, query, maxResults: 20 });
      return {
        data: { people },
        meta: { revision: 0, mode: 'LIVE', evidenceStatus: 'PENDING', nextActions: [], correlationId, now: this.deps.clock.now(), schemaReady: true },
      };
    });
  }

  async resolveContext(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      const input = this.parseOrThrow(ResolveContextInputSchema, raw);
      assertContextMatchesMode(ctx, 'LIVE');
      await this.ensureSchemaReadyForLive('LIVE');
      const actorId = resolveEffectiveActor(ctx, 'LIVE');
      assertNoSampleIdInLive('LIVE', [input.anchor.id], 'anchor ID');
      const candidates = await this.findContextCandidates(ctx, actorId, input.anchor);
      return {
        data: { candidates },
        meta: { revision: 0, mode: 'LIVE', evidenceStatus: 'COMPLETE', nextActions: candidates.length ? ['openReview'] : ['createRoutine'], correlationId, now: this.deps.clock.now(), schemaReady: true },
      };
    });
  }

  async createRoutine(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'SAMPLE' ? 'SAMPLE' : 'LIVE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const parsedInput = this.parseOrThrow(CreateRoutineInputSchema, raw);
      assertContextMatchesMode(ctx, parsedInput.mode);
      const actorId = resolveEffectiveActor(ctx, parsedInput.mode);
      // The normal path builds the routine from the four setup answers; a full config is the advanced path.
      let builtConfig: RoutineConfig;
      if (parsedInput.setup) {
        try {
          builtConfig = buildRoutineFromSetup(bindSetupSelf(parsedInput.setup, actorId));
        } catch (err) {
          throw new AppError('VALIDATION_ERROR', err instanceof Error ? err.message : 'Setup answers are incomplete.', { retryable: false });
        }
      } else {
        builtConfig = parsedInput.config!;
      }
      const input = { ...parsedInput, config: builtConfig };
      if (input.mode === 'LIVE') {
        assertNoSampleIdInLive('LIVE', [input.config.id, input.config.anchor?.id, input.config.coordinatorId], 'routine identifier');
        await this.ensureSchemaReadyForLive('LIVE');
        if (!input.config.anchor || input.config.anchor.kind === 'SAMPLE') {
          throw new AppError('VALIDATION_ERROR', 'Live routines require a concrete authorized Jira or Confluence anchor.', {
            retryable: false,
          });
        }
        const ok = input.config.anchor.kind==='CONFLUENCE_PAGE' ? await this.deps.pageSource.getPage({actorId,pageId:input.config.anchor.id}).then(p=>Boolean(p && !p.restricted),()=>false) : await this.deps.workSource.canAccessAnchor({
          actorId,
          kind: input.config.anchor.kind,
          id: input.config.anchor.id,
        });
        if (!ok) {
          throw new AppError('ACCESS_REQUIRED', 'You lack permission on the chosen Jira or Confluence anchor.', { retryable: false });
        }
        if (input.config.sourceProjectKeys.length > 0) {
          const perms = await this.deps.workSource.checkPermissions({
            actorId,
            projectKeys: input.config.sourceProjectKeys,
            permissions: ['BROWSE_PROJECTS'],
          });
          if (perms.denied.length > 0) {
            throw new AppError('ACCESS_REQUIRED', `Missing Jira permission(s): ${perms.denied.join(', ')}.`, { retryable: false });
          }
        }
        // Every named owner, backup, recipient and evaluator must be a real, active Atlassian account.
        const named = [...new Set(input.config.participants.map((p) => p.actorId).filter((id) => id !== LIVE_SELF_PLACEHOLDER && id !== actorId))];
        if (named.length > 0) {
          const resolved = await this.deps.workSource.resolveAccounts({ actorId, accountIds: named });
          const active = new Map(resolved.filter((r) => r.active).map((r) => [r.accountId, r.displayName]));
          const unknown = named.filter((id) => !active.has(id));
          if (unknown.length > 0) {
            throw new AppError('VALIDATION_ERROR', `${unknown.length} person(s) in this setup are not active Atlassian accounts you can see. Choose them from the people picker.`, {
              retryable: false,
              details: { unknownCount: unknown.length },
            });
          }
          input.config = {
            ...input.config,
            participants: input.config.participants.map((p) => (active.has(p.actorId) ? { ...p, displayName: active.get(p.actorId)! } : p)),
          };
        }
      }

      // Live setup forms use the placeholder actor "self"; bind it to the authenticated creator everywhere (§9.2).
      if (input.mode === 'LIVE') {
        input.config = bindPlaceholderActor(input.config, LIVE_SELF_PLACEHOLDER, actorId);
      }
      // Bind creator as coordinator for this review (§9.2).
      const hasCreator = input.config.participants.some((p) => p.actorId === actorId);
      const config: RoutineConfig = {
        ...input.config,
        version: 1,
        coordinatorId: input.mode === 'LIVE' ? actorId : input.config.coordinatorId,
        participants: hasCreator
          ? input.config.participants.map((p) =>
              p.actorId === actorId && !p.roles.includes('COORDINATOR') ? { ...p, roles: [...p.roles, 'COORDINATOR'] } : p,
            )
          : [
              ...input.config.participants,
              { actorId, displayName: actorId, roles: ['COORDINATOR'], scopes: input.config.scopes.map((s) => s.id), disclosureLevel: 'SHARED_SUMMARY', available: true, isBackupFor: [] },
            ],
      };

      const { store, tenantKey } = this.resolveStore(ctx, input.mode);
      if (await store.hasTombstone(tenantKey, config.id)) {
        throw new AppError('RETENTION_BLOCKED', 'A review with this ID was deleted. Use a new ID so deleted data cannot reappear.', { retryable: false });
      }
      const existing = await store.getHead(tenantKey, config.id);
      if (existing) {
        const ver = await store.getVersion(tenantKey, config.id, existing.activeConfigVersion);
        if (ver) {
          const view = await this.assembleReviewView({ ctx, store, tenantKey, head: existing, config: ver.config, actorId, nowIso: this.resolveClock(ctx, input.mode).now() });
          return { data: view, meta: this.buildMeta(view, correlationId) };
        }
      }

      const nowIso = this.resolveClock(ctx, input.mode).now();
      const win = buildPeriodWindow(nowIso.slice(0, 10), addDaysLocal(nowIso.slice(0, 10), -7), {
        zone: config.zone,
        cutoff: config.cutoff,
        delivery: config.delivery,
        closeRule: config.closeRule,
      });
      const compiled = compile(config, win);
      if (!compiled.ok) {
        throw new AppError('VALIDATION_ERROR', compiled.errors.map((e) => `${e.path}: ${e.message}`).join('; '), { retryable: false });
      }
      const planRes = choose(compiled.model, { maxAlternatives: 1 });
      const planHash = planRes.chosenPlan?.planHash ?? planRes.baselinePlan.planHash;

      await store.createRoutine(
        {
          installationId: tenantKey,
          routineId: config.id,
          environment: input.mode,
          revision: 1,
          coordinatorId: config.coordinatorId,
          activeConfigVersion: 1,
          planHash,
          activeCycleId: null,
          state: 'DRAFT',
          controlData: null,
          expiresAt: null,
          nextDueAt: null,
          anchorKind: config.anchor?.kind ?? null,
          anchorId: config.anchor?.id ?? null,
          retentionDays: config.retentionDays,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          installationId: tenantKey,
          routineId: config.id,
          versionId: 1,
          configHash: digestCanonical(config),
          schemaVersion: 1,
          config,
          createdBy: actorId,
          createdAt: nowIso,
          reason: 'Routine created',
        },
      );

      await this.recordAudit(store, tenantKey, config.id, 1, actorId, 'CREATE_ROUTINE', 'routine', 'Created routine', [planHash], 'OK', `Created routine ${config.title}`, correlationId, nowIso);
      if (input.draftId) await store.deleteSetupDraft(tenantKey, actorId, input.draftId);
      const loaded = await this.loadRoutine(ctx, input.mode, config.id, actorId);
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async saveVersion(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(SaveVersionInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, (raw as { sampleActorId?: string }).sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireCoordinator(config, actorId);

      if (head.revision !== input.expectedRevision) {
        throw new AppError('STALE_REVISION', `Review is at revision ${head.revision}, expected ${input.expectedRevision}. Reload before saving.`, {
          retryable: true,
          nextAction: 'Reload the latest review and reapply your edits.',
          details: { currentRevision: head.revision },
        });
      }

      const p = input.patch;
      // Owner decisions cannot be edited through a general save: a coordinator may only propose new
      // assumptions in a preview. Changing an origin or approving a route needs its accountable owner.
      for (const [ruleId, origin] of Object.entries(p.sourceOrigins ?? {})) {
        const rule = config.sourceRules.find((r) => r.id === ruleId);
        if (input.mode === 'LIVE' && rule && rule.origin !== origin && rule.owner !== actorId) {
          throw new AppError('ACCESS_REQUIRED', `Only ${config.participants.find((x) => x.actorId === rule.owner)?.displayName ?? 'the assigned owner'} can change where ${rule.field} is recorded for ${config.scopes.find((x) => x.id === rule.scope)?.label ?? rule.scope}.`, { retryable: false, nextAction: 'Ask the owner to answer. Your what-if stays a preview.' });
        }
      }
      for (const [routeId, confirmed] of Object.entries(p.routeConfirmed ?? {})) {
        const route = config.routes.find((r) => r.id === routeId);
        if (input.mode === 'LIVE' && route && route.confirmed !== confirmed && route.owner && route.owner !== actorId) {
          throw new AppError('ACCESS_REQUIRED', 'Only the route owner can approve or withdraw this alternative evidence.', { retryable: false });
        }
      }
      const nextConfig: RoutineConfig = {
        ...config,
        version: config.version + 1,
        title: p.title ?? config.title,
        description: p.description ?? config.description,
        fieldMap: p.fieldMap ?? config.fieldMap,
        cutoff: p.cutoff ?? config.cutoff,
        delivery: p.delivery ?? config.delivery,
        targetProjectKey: p.targetProjectKey ?? config.targetProjectKey,
        targetIssueTypeId: p.targetIssueTypeId ?? config.targetIssueTypeId,
        allowWorkflowTransitions: p.allowWorkflowTransitions ?? config.allowWorkflowTransitions,
        retentionDays: p.retentionDays ?? config.retentionDays,
        recoveryPolicy: {
          ...config.recoveryPolicy,
          bufferMinutes: p.recoveryBufferMinutes ?? config.recoveryPolicy.bufferMinutes,
          backupOwnerId: p.backupOwnerId ?? config.recoveryPolicy.backupOwnerId,
          manualFallbackInstruction: p.manualFallbackInstruction ?? config.recoveryPolicy.manualFallbackInstruction,
        },
        steps: config.steps.map((s) => ({
          ...s,
          minutes: p.stepMinutes?.[s.id] !== undefined ? p.stepMinutes[s.id]! : s.minutes,
          available: p.stepAvailable?.[s.id] !== undefined ? p.stepAvailable[s.id]! : s.available,
        })),
        requirements: config.requirements.map((r) => {
          const nextCad = p.requirementCadence?.[r.id];
          return {
            ...r,
            active: p.requirementActive?.[r.id] !== undefined ? p.requirementActive[r.id]! : r.active,
            cadence: nextCad ?? r.cadence,
            closeOnly: nextCad ? nextCad === 'MONTHLY_CLOSE' : r.closeOnly,
          };
        }),
        sourceRules: config.sourceRules.map((r) => ({
          ...r,
          origin: p.sourceOrigins?.[r.id] !== undefined ? p.sourceOrigins[r.id]! : r.origin,
        })),
        routes: config.routes.map((r) => ({
          ...r,
          confirmed: p.routeConfirmed?.[r.id] !== undefined ? p.routeConfirmed[r.id]! : r.confirmed,
        })),
        subjects: config.subjects.map((s) => {
          const ren = p.renameSubjects?.[s.id];
          return ren ? { ...s, key: ren.key, label: ren.label, permittedReference: ren.key } : s;
        }),
        scopes: config.scopes.map((s) => ({
          ...s,
          label: p.renameScopes?.[s.id] ?? s.label,
        })),
      };

      const snapshot = await getPlanningSnapshot(store, tenantKey, config.id);
      const refPeriod = snapshot?.periods[0] ?? buildPeriodWindow(nowIso.slice(0, 10), addDaysLocal(nowIso.slice(0, 10), -7), { zone: nextConfig.zone, cutoff: nextConfig.cutoff, delivery: nextConfig.delivery });
      const compiled = compile(nextConfig, refPeriod, { isClose: false });
      if (!compiled.ok) {
        throw new AppError('VALIDATION_ERROR', compiled.errors.map((e) => e.message).join('; '), { retryable: false });
      }
      const nextPlanRes = choose(compiled.model, { maxAlternatives: 1 });
      const nextPlanHash = nextPlanRes.chosenPlan?.planHash ?? nextPlanRes.baselinePlan.planHash;

      // Changing the routine invalidates pending approvals if planHash changed (§10).
      let nextState = head.state;
      let nextControl = head.controlData;
      if (head.controlData && head.planHash !== nextPlanHash && ['AWAITING_APPROVAL', 'STAGING', 'ACTIVE'].includes(head.state)) {
        nextState = 'NEEDS_REVIEW';
        nextControl = {
          ...head.controlData,
          instructionsValid: false,
          blockReasons: [...head.controlData.blockReasons, 'Configuration changed; previous approvals are invalidated.'],
          acceptedCommandIds: compactAcceptedCommands(head.controlData.acceptedCommandIds, input.commandId),
        };
      }

      const published = await this.publishVersion({
        store,
        tenantKey,
        head,
        draft: nextConfig,
        actorId,
        nowIso,
        reason: input.reason,
        correlationId,
        operation: 'SAVE_VERSION',
        expectedRevision: input.expectedRevision,
        nextState,
        nextControl,
        nextPlanHash,
      });
      const cas = { current: published.head };
      const savedConfig = published.config;
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config: savedConfig, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async confirmOrigin(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ConfirmOriginInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const participant = requireParticipant(config, actorId);

      const rule = config.sourceRules.find((r) => r.id === input.sourceRuleId);
      if (!rule) throw new AppError('NOT_FOUND', `Source rule ${input.sourceRuleId} not found.`, { retryable: false });

      // Only assigned producer for that exact scope (or coordinator in sample/explicit override when owner).
      const isAssignedOwner = rule.owner === actorId || (hasRole(participant, 'PRODUCER') && participant.scopes.includes(rule.scope));
      const isCoordinatorInSample = input.mode === 'SAMPLE' && hasRole(participant, 'COORDINATOR');
      if (!isAssignedOwner && !isCoordinatorInSample) {
        throw new AppError(
          'ACCESS_REQUIRED',
          `Only the assigned owner for ${rule.scope} can confirm the origin of ${rule.field}.`,
          { retryable: false, nextAction: `Ask ${rule.owner} to confirm this field origin.` },
        );
      }

      if (head.revision !== input.expectedRevision) {
        throw new AppError('STALE_REVISION', 'Review revision changed; reload before confirming origin.', { retryable: true });
      }

      const nextConfig: RoutineConfig = {
        ...config,
        version: config.version + 1,
        sourceRules: config.sourceRules.map((r) =>
          r.id === input.sourceRuleId
            ? {
                ...r,
                origin: input.origin,
                requiredStepIds: input.requiredStepIds ?? r.requiredStepIds,
                sourceReference: input.sourceReference ?? r.sourceReference,
                rationale: input.rationale ?? r.rationale,
                confirmed: input.origin !== 'UNKNOWN',
                confirmedBy: actorId,
                confirmedAt: nowIso,
              }
            : r,
        ),
      };

      const snapshot = await getPlanningSnapshot(store, tenantKey, config.id);
      const refPeriod = snapshot?.periods[0] ?? buildPeriodWindow(nowIso.slice(0, 10), addDaysLocal(nowIso.slice(0, 10), -7), { zone: nextConfig.zone, cutoff: nextConfig.cutoff, delivery: nextConfig.delivery });
      const compiled = compile(nextConfig, refPeriod, { isClose: false });
      if (!compiled.ok) throw new AppError('VALIDATION_ERROR', compiled.errors[0]?.message ?? 'Invalid config', { retryable: false });
      const nextPlanRes = choose(compiled.model, { maxAlternatives: 1 });
      const nextPlanHash = nextPlanRes.chosenPlan?.planHash ?? nextPlanRes.baselinePlan.planHash;

      let nextState = head.state;
      let nextControl = head.controlData;
      if (head.controlData && head.planHash !== nextPlanHash && ['AWAITING_APPROVAL', 'STAGING', 'ACTIVE'].includes(head.state)) {
        nextState = 'NEEDS_REVIEW';
        nextControl = {
          ...head.controlData,
          instructionsValid: false,
          blockReasons: [...head.controlData.blockReasons, `Source origin changed for ${rule.scope}.${rule.field}; approvals invalidated.`],
        };
      }
      const published = await this.publishVersion({
        store, tenantKey, head, draft: nextConfig, actorId, nowIso,
        reason: `Confirmed origin of ${rule.field} (${rule.scope}) as ${input.origin}`,
        correlationId, operation: 'CONFIRM_ORIGIN', expectedRevision: input.expectedRevision,
        nextState, nextControl, nextPlanHash, changedScope: rule.scope,
        summary: `Origin confirmed: ${rule.scope}.${rule.field} = ${input.origin}`,
      });
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: published.head, config: published.config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async confirmUse(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ConfirmUseInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireParticipant(config, actorId);
      if (head.revision !== input.expectedRevision) {
        throw new AppError('STALE_REVISION', 'Review revision changed; reload before confirming use.', { retryable: true });
      }

      let nextConfig = { ...config, version: config.version + 1 };
      let summary = '';

      if (input.discoveryLinkId) {
        const link = config.discoveryLinks.find((l) => l.id === input.discoveryLinkId);
        if (!link) throw new AppError('NOT_FOUND', 'Discovery link not found.', { retryable: false });
        // Only the discovered owner alters the binding requirement (M5 exit check!).
        if (link.ownerActorId !== actorId) {
          throw new AppError(
            'ACCESS_REQUIRED',
            `Only the linked checklist/page owner can confirm or dismiss this requirement.`,
            { retryable: false, nextAction: `Ask ${link.ownerDisplayName ?? link.ownerActorId} to answer the cadence question.` },
          );
        }
        if(link.status!=='SUGGESTED' || !['BINDING_WEEKLY','BINDING_CLOSE_ONLY','DISMISS'].includes(input.decision))
          throw new AppError('VALIDATION_ERROR','Only a pending use can be confirmed or dismissed.',{retryable:false});
        const statusMap = {
          BINDING_WEEKLY: 'CONFIRMED_BINDING' as const,
          BINDING_CLOSE_ONLY: 'CONFIRMED_CLOSE_ONLY' as const,
          DISMISS: 'DISMISSED' as const,
          APPROVE_ROUTE: 'CONFIRMED_BINDING' as const,
          REJECT_ROUTE: 'DISMISSED' as const,
        };
        // Resolve the exact requirements this link governs: explicit mapping, existing source binding, or new ones.
        const linked = (r: RoutineConfig['requirements'][number]) =>
          Boolean(r.sourceRef) && (link.toAri.includes(r.sourceRef!) || r.sourceRef === link.id);
        let targetIds = input.decision==='DISMISS' ? [] : input.mapToRequirementIds ?? config.requirements.filter(linked).map((r) => r.id);
        if(config.requirements.some(r=>targetIds.includes(r.id) && (r.ownerActorId ?? r.recipientActorId)!==actorId))
          throw new AppError('ACCESS_REQUIRED','Map only requirements you own.',{retryable:false});
        for (const id of targetIds) {
          if (!config.requirements.some((r) => r.id === id)) throw new AppError('NOT_FOUND', 'A mapped requirement does not exist in this review.', { retryable: false });
        }
        const created: RoutineConfig['requirements'] = [];
        if (input.decision !== 'DISMISS' && input.createForGroups?.length) {
          for (const g of input.createForGroups) {
            const scope = config.scopes.find((x) => x.id === g);
            if (!scope) throw new AppError('NOT_FOUND', 'Unknown group in mapping.', { retryable: false });
            const fullRoute = config.routes.find((r) => r.scope === g && r.evidenceClass === 'FULL_PACK' && r.outputFactKey.startsWith('full-pack:'));
            if (!fullRoute) throw new AppError('VALIDATION_ERROR', `${scope.label} has no full-detail output that could satisfy this page.`, { retryable: false });
            created.push({
              id: `req-${link.id}-${g}`.slice(0, 190),
              label: `${scope.label}: full detail for ${link.toTitle}`.slice(0, 200),
              recipientRole: 'FINANCE',
              recipientActorId: actorId,
              ownerActorId: actorId,
              audience: fullRoute.allowedAudiences[0] ?? 'close',
              use: `Required by ${link.toTitle}.`.slice(0, 500),
              scope: g,
              predicate: 'full-pack',
              requiredFactKey: fullRoute.outputFactKey,
              cadence: input.decision === 'BINDING_WEEKLY' ? 'WEEKLY' : 'MONTHLY_CLOSE',
              closeOnly: input.decision !== 'BINDING_WEEKLY',
              ordinaryOnly: false,
              requiredEvidenceClasses: ['FULL_PACK'],
              hardControl: true,
              permittedAudiences: fullRoute.allowedAudiences,
              confirmed: true,
              confirmedBy: actorId,
              confirmedAt: nowIso,
              sourceRef: link.id,
              active: true,
            });
          }
          targetIds = [...targetIds, ...created.map((r) => r.id)];
        }
        if (input.decision !== 'DISMISS' && targetIds.length === 0) {
          throw new AppError('VALIDATION_ERROR', 'Choose which specific requirement(s) this page governs, or create one for the affected groups.', {
            retryable: false,
            nextAction: 'Map the page to requirements; nothing is selected by category.',
          });
        }
        const targets = new Set(targetIds);
        const schedule = (cadence: 'WEEKLY' | 'MONTHLY_CLOSE'): RequirementSchedule =>
          cadence === 'WEEKLY' ? { kind: 'EVERY_OCCURRENCE', dates: [], exceptDates: [] } : { kind: 'CLOSE_ONLY', dates: [], exceptDates: [] };
        nextConfig = {
          ...nextConfig,
          discoveryLinks: config.discoveryLinks.map((l) =>
            l.id === input.discoveryLinkId ? { ...l, status: statusMap[input.decision], confirmedBy: actorId, confirmedAt: nowIso } : l,
          ),
          requirements: [
            ...config.requirements.map((r) => {
              if (!targets.has(r.id)) return r;
              const bound = { ...r, sourceRef: r.sourceRef ?? link.id, confirmed: true, confirmedBy: actorId, confirmedAt: nowIso };
              if (input.decision === 'BINDING_WEEKLY') return { ...bound, active: true, cadence: 'WEEKLY' as const, closeOnly: false, schedule: schedule('WEEKLY') };
              if (input.decision === 'BINDING_CLOSE_ONLY') return { ...bound, active: true, cadence: 'MONTHLY_CLOSE' as const, closeOnly: true, schedule: schedule('MONTHLY_CLOSE') };
              return bound;
            }),
            ...created,
          ],
        };
        summary = `Owner confirmed discovery link (${link.toTitle}): ${input.decision}`;
      } else if (input.routeId) {
        const route = config.routes.find((r) => r.id === input.routeId);
        if (!route) throw new AppError('NOT_FOUND', 'Evidence route not found.', { retryable: false });
        if (route.owner && route.owner !== actorId && input.mode === 'LIVE') {
          throw new AppError('ACCESS_REQUIRED', 'Only the route owner can approve or reject this alternative route.', { retryable: false });
        }
        const approved = input.decision === 'APPROVE_ROUTE';
        nextConfig = {
          ...nextConfig,
          routes: config.routes.map((r) =>
            r.id === input.routeId ? { ...r, confirmed: approved, confirmedBy: actorId, confirmedAt: nowIso } : r,
          ),
        };
        summary = `Route "${route.label}" ${approved ? 'approved' : 'rejected'}`;
      } else if (input.requirementId) {
        const req = config.requirements.find((r) => r.id === input.requirementId);
        if (!req) throw new AppError('NOT_FOUND', 'Requirement not found.', { retryable: false });
        if (req.recipientActorId && req.recipientActorId !== actorId) {
          throw new AppError('ACCESS_REQUIRED', 'Only the declared requirement owner can confirm or dismiss it.', { retryable: false });
        }
        nextConfig = {
          ...nextConfig,
          requirements: config.requirements.map((r) => {
            if (r.id !== input.requirementId) return r;
            if (input.decision === 'BINDING_WEEKLY') return { ...r, active: true, cadence: 'WEEKLY', closeOnly: false, confirmed: true, confirmedBy: actorId, confirmedAt: nowIso };
            if (input.decision === 'BINDING_CLOSE_ONLY') return { ...r, active: true, cadence: 'MONTHLY_CLOSE', closeOnly: true, confirmed: true, confirmedBy: actorId, confirmedAt: nowIso };
            if (input.decision === 'DISMISS') return { ...r, active: false, confirmed: true, confirmedBy: actorId, confirmedAt: nowIso };
            return r;
          }),
        };
        summary = `Requirement "${req.label}": ${input.decision}`;
      } else {
        throw new AppError('VALIDATION_ERROR', 'Provide discoveryLinkId, requirementId, or routeId.', { retryable: false });
      }

      const snapshot = await getPlanningSnapshot(store, tenantKey, config.id);
      const refPeriod = snapshot?.periods[0] ?? buildPeriodWindow(nowIso.slice(0, 10), addDaysLocal(nowIso.slice(0, 10), -7), { zone: nextConfig.zone, cutoff: nextConfig.cutoff, delivery: nextConfig.delivery });
      const compiled = compile(nextConfig, refPeriod, { isClose: false });
      if (!compiled.ok) throw new AppError('VALIDATION_ERROR', compiled.errors[0]?.message ?? 'Invalid config', { retryable: false });
      const nextPlanHash = choose(compiled.model, { maxAlternatives: 1 }).chosenPlan?.planHash ?? head.planHash;

      const published = await this.publishVersion({
        store, tenantKey, head, draft: nextConfig, actorId, nowIso,
        reason: input.rationale ?? summary,
        correlationId, operation: 'CONFIRM_USE', expectedRevision: input.expectedRevision,
        nextPlanHash, changedScope: 'requirement', summary,
      });
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: published.head, config: published.config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async discoverUses(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'SAMPLE' ? 'SAMPLE' : 'LIVE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(DiscoverUsesInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireParticipant(config, actorId);

      if (input.mode === 'SAMPLE') {
        return {
          data: { links: config.discoveryLinks, partial: false, warnings: [], graphAvailable: ctx.capabilities.graphEnabled, hasMore: false, nextCursor: null },
          meta: { revision: head.revision, mode: 'SAMPLE', evidenceStatus: 'COMPLETE', nextActions: ['confirmUse'], correlationId, now: nowIso, schemaReady: true },
        };
      }

      if (!ctx.capabilities.graphEnabled) {
        return {
          data: {
            links: config.discoveryLinks,
            partial: true,
            warnings: ['Teamwork Graph is disabled or unavailable on this build. Enter linked checklists and downstream uses manually.'],
            graphAvailable: false,
            hasMore: false,
            nextCursor: null,
          },
          meta: { revision: head.revision, mode: 'LIVE', evidenceStatus: 'PARTIAL_ACCESS', nextActions: ['confirmUse'], correlationId, now: nowIso, schemaReady: true },
        };
      }

      const discovered = [...config.discoveryLinks];
      const existingAris = new Set(discovered.map((l) => `${l.fromAri}|${l.toAri}`));
      const warnings: string[] = [];
      let partial = false;
      let nextCursor: string | null = null;
      let hasMore = false;

      if (input.briefPageId) {
        let cursor: string | null = input.cursor ?? null;
        const seenCursors = new Set<string>(cursor ? [cursor] : []);
        const maxGraphPages = 4;
        for (let pageIdx = 0; pageIdx < maxGraphPages; pageIdx++) {
          const linked = await this.deps.graphDiscovery.findLinkedConfluencePages({
            actorId,
            cloudId: ctx.cloudId,
            pageId: input.briefPageId,
            cursor,
            limit: 25,
          });
          if (linked.partial) partial = true;
          warnings.push(...linked.warnings);
          for (const link of linked.links) {
            const key = `${link.fromAri}|${link.toAri}`;
            if (existingAris.has(key)) continue;
            existingAris.add(key);
            const linkedPageId = link.toAri.split('/').pop();
            if (linkedPageId && !link.ownerActorId) {
              try {
                const owners = await this.deps.graphDiscovery.findConfluencePageOwners({
                  actorId,
                  cloudId: ctx.cloudId,
                  pageId: linkedPageId,
                });
                if (owners[0]) {
                  link.ownerActorId = owners[0].actorId;
                  link.ownerDisplayName = owners[0].displayName;
                }
              } catch {
                warnings.push('Could not resolve owner for one discovered linked page.');
                partial = true;
              }
            }
            // Always tag suggested links as SUGGESTED — never auto-bind until owner confirms!
            discovered.push({ ...link, status: 'SUGGESTED' });
          }
          if (!linked.hasNextPage || !linked.endCursor) break;
          if (seenCursors.has(linked.endCursor)) {
            warnings.push('Repeated Teamwork Graph cursor detected; stopped pagination.');
            partial = true;
            break;
          }
          seenCursors.add(linked.endCursor);
          cursor = linked.endCursor;
          if (pageIdx === maxGraphPages - 1) {
            nextCursor = linked.endCursor;
            hasMore = true;
            warnings.push('Discovery stopped at page limit (4 pages); more related work may exist.');
            partial = true;
          }
        }
      }

      if (input.anchorIssueId) {
        const hier = await this.deps.graphDiscovery.findJiraWorkItemHierarchy({
          actorId,
          cloudId: ctx.cloudId,
          issueId: input.anchorIssueId,
          cursor: input.cursor ?? null,
          limit: 25,
          allowedProjectKeys: config.sourceProjectKeys,
        });
        if (hier.partial) partial = true;
        warnings.push(...hier.warnings);
        for (const link of hier.links) {
          const key = `${link.fromAri}|${link.toAri}`;
          if (existingAris.has(key)) continue;
          existingAris.add(key);
          discovered.push({ ...link, status: 'SUGGESTED' });
        }
      }

      // Persist newly discovered suggested links on a new version (does not alter binding requirements).
      let publishedRevision = head.revision;
      if (discovered.length > config.discoveryLinks.length) {
        const nextConfig: RoutineConfig = { ...config, discoveryLinks: discovered };
        const published = await this.publishVersion({
          store, tenantKey, head, draft: nextConfig, actorId, nowIso,
          reason: `Discovered ${discovered.length - config.discoveryLinks.length} suggested dependency link(s)`,
          correlationId, operation: 'DISCOVER_USES', expectedRevision: head.revision,
        });
        publishedRevision = published.head.revision;
      }

      return {
        data: { links: discovered, partial, warnings, graphAvailable: true, hasMore, nextCursor },
        meta: {
          revision: publishedRevision,
          mode: 'LIVE',
          evidenceStatus: partial ? 'PARTIAL_ACCESS' : 'COMPLETE',
          nextActions: ['confirmUse'],
          correlationId,
          now: nowIso,
          schemaReady: true,
        },
      };
    });
  }

  async bindConfluenceSelection(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'SAMPLE' ? 'SAMPLE' : 'LIVE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(BindConfluenceSelectionInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireParticipant(config, actorId);

      if (input.mode === 'LIVE' && !ctx.capabilities.confluenceConnected) {
        throw new AppError('CONFLUENCE_UNAVAILABLE', 'Confluence is not connected to this installation.', {
          retryable: false,
          nextAction: 'Enter the requirement manually in Define or install Confluence compatibility.',
        });
      }

      const page = await this.deps.pageSource.getPage({ actorId, pageId: input.pageId });
      if (!page || page.restricted) {
        throw new AppError('ACCESS_REQUIRED', 'Confluence page is inaccessible or restricted.', { retryable: false });
      }

      // Locate all occurrences of selectedText safely in visible text.
      const needle = input.selectedText.trim();
      const occurrences: number[] = [];
      let pos = 0;
      while (needle.length > 0) {
        const idx = page.visibleText.indexOf(needle, pos);
        if (idx === -1) break;
        occurrences.push(idx);
        pos = idx + needle.length;
      }
      if (occurrences.length === 0) {
        throw new AppError('VALIDATION_ERROR', 'Selected text could not be matched on the current published page version.', {
          retryable: false,
          nextAction: 'Refresh the Confluence page and re-select the text.',
        });
      }
      if (occurrences.length > 1 && input.occurrenceIndex >= occurrences.length) {
        throw new AppError('CONFLICT', `Selected text appears ${occurrences.length} times; choose a valid occurrence index.`, {
          retryable: false,
          details: { occurrenceCount: occurrences.length },
        });
      }

      const fingerprint = buildTextFingerprint(page.id, page.version, needle, input.occurrenceIndex);
      const binding = {
        id: makeOpaqueId('cbind'),
        pageId: page.id,
        pageVersion: page.version,
        pageTitle: page.title,
        spaceKey: page.spaceKey,
        selectedText: needle,
        contextBefore: input.contextBefore,
        contextAfter: input.contextAfter,
        occurrenceIndex: input.occurrenceIndex,
        textFingerprint: fingerprint,
        requirementIds: [] as string[],
        status: 'UNBOUND' as const,
        agreementVersion: 0,
        history: [{ at: nowIso, actorId, action: 'SELECTED', pageVersion: page.version, note: '' }],
        boundBy: actorId,
        boundAt: nowIso,
        needsReconfirmation: false,
        disclosureLevel: page.disclosureLevel,
      };

      const nextConfig: RoutineConfig = {
        ...config,
        confluenceBindings: [...config.confluenceBindings, binding],
      };
      const published = await this.publishVersion({
        store, tenantKey, head, draft: nextConfig, actorId, nowIso,
        reason: `Bound Confluence page v${page.version} phrase`,
        correlationId, operation: 'BIND_CONFLUENCE', expectedRevision: input.expectedRevision,
      });
      const cas = { current: published.head };
      const pricing = price({ config: nextConfig, startDate: nowIso.slice(0, 10), count: 4 });
      return {
        data: { binding, occurrenceCount: occurrences.length, pricing },
        meta: { revision: cas.current.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: ['confirmUse'], correlationId, now: nowIso, schemaReady: true },
      };
    });
  }

  /** Finalizes a capture: verify, publish the snapshot only when complete, keep the prior complete one otherwise. */
  private async completeCapture(params: {
    store: TrialStore;
    tenantKey: string;
    head: RoutineHeadRow;
    config: RoutineConfig;
    actorId: string;
    job: JobCheckpoint;
    nowIso: string;
    correlationId: string;
  }): Promise<{ job: JobCheckpoint; finalized: Awaited<ReturnType<typeof finalizeCapture>>; revision: number }> {
    const { store, tenantKey, head, config, actorId, nowIso, correlationId } = params;
    const c = params.job.capture!;
    const finalized = await finalizeCapture({
      store,
      workSource: this.deps.workSource,
      tenantKey,
      actorId,
      config,
      job: params.job,
      periodKey: params.job.periodKey ?? nowIso.slice(0, 10),
      nowIso,
    });
    // Only a complete, unchanged population can carry an already active study through cutoff.
    const trial=head.controlData;
    if (trial?.instructionsValid && trial.parallelRunId && !trial.closedAt &&
        ['ACTIVE','EVALUATING','REVIEWING_OUTCOME'].includes(head.state) &&
        trial.cycleKey===params.job.periodKey && config.coordinatorId===actorId &&
        params.job.routineVersion===config.version && trial.routineVersion===config.version &&
        !c.explicitIssueIds.length && sameSet(c.projectKeys,config.sourceProjectKeys) &&
        Date.parse(c.boundaryAt)>=Date.parse(trial.periodWindow.cutoff) && finalized.completeness==='COMPLETE' &&
        digestCanonical(config.subjects)===digestCanonical(finalized.subjects) &&
        await authorityCurrent(store,tenantKey,config,trial,nowIso,ENGINE_VERSION)) {
      finalized.snapshot.activeStudy={runId:trial.parallelRunId,cycleKey:trial.cycleKey,planHash:trial.planHash,configHash:digestCanonical(config)};
    }
    // Persist the attempt (any completeness) so its status is visible; planning reads the latest COMPLETE one.
    await store.saveSnapshot(tenantKey, finalized.snapshot);
    const job: JobCheckpoint = {
      ...params.job,
      status: finalized.completeness === 'COMPLETE' ? 'COMPLETED' : finalized.completeness === 'PARTIAL_ACCESS' ? 'PARTIAL' : 'FAILED',
      snapshotId: finalized.snapshot.snapshotId,
      processedCount: finalized.populationCount,
      capture: {
        ...c,
        phase: 'DONE',
        completeness: finalized.emptyConfirmed ? 'EMPTY' : finalized.completeness,
        reasons: finalized.reasons,
      },
      updatedAt: nowIso,
    };
    await store.saveJobCheckpoint(tenantKey, job);
    let revision = head.revision;
    const participant = requireParticipant(config, actorId);
    if (!finalized.snapshot.activeStudy && finalized.completeness === 'COMPLETE' && hasRole(participant, 'COORDINATOR')) {
      const published = await this.publishVersion({
        store,
        tenantKey,
        head,
        draft: { ...config, subjects: finalized.subjects },
        actorId,
        nowIso,
        reason: `Captured ${finalized.populationCount} Jira item(s) and ${finalized.eventCount} change(s)`,
        correlationId,
        operation: 'CAPTURE',
        expectedRevision: head.revision,
      });
      revision = published.head.revision;
    }
    return { job, finalized, revision };
  }

  private captureResponse(job: JobCheckpoint, revision: number, nowIso: string, correlationId: string, finalized?: Awaited<ReturnType<typeof finalizeCapture>>) {
    const c = job.capture!;
    const done = c.phase === 'DONE';
    const completeness = finalized?.completeness ?? (done ? (c.completeness === 'EMPTY' ? 'COMPLETE' : c.completeness) : 'PENDING') ?? 'PENDING';
    return {
      data: {
        checkpoint: job,
        captureId: c.captureId,
        done,
        snapshotId: job.snapshotId ?? null,
        completeness,
        emptyConfirmed: c.completeness === 'EMPTY',
        processedCount: finalized?.populationCount ?? c.counts.issues,
        eventCount: finalized?.eventCount ?? c.counts.events,
        progress: { phase: c.phase, issuePages: c.issuePage, changelogPages: c.changelogPart, worklogPages: c.worklogPart, counts: c.counts, expectedTotal: c.expectedTotal },
        missingReasons: finalized?.reasons ?? c.reasons,
        warnings: finalized?.warnings ?? [],
        lastError: job.lastError ?? null,
      },
      meta: {
        revision,
        mode: 'LIVE' as const,
        evidenceStatus: (done ? (completeness as CommandResultMeta['evidenceStatus']) : 'PENDING') as CommandResultMeta['evidenceStatus'],
        nextActions: done ? ['rehearse'] : ['continueCapture', 'cancelCapture'],
        correlationId,
        now: nowIso,
        schemaReady: true,
      },
    };
  }

  async capturePage(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      const input = this.parseOrThrow(CapturePageInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, 'LIVE');
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, 'LIVE', input.reviewId, actorId);
      requireParticipant(config, actorId);

      if (!config.fieldMap.confirmed) {
        throw new AppError('FIELD_UNMAPPED', 'Confirm the Jira field mapping before capturing live history.', {
          retryable: false,
          nextAction: 'Map status, date, and scope fields and confirm the preview.',
        });
      }
      // Constrain the selection to the routine's authorized sources.
      const projectKeys = input.projectKeys ?? config.sourceProjectKeys;
      const outside = projectKeys.filter((k) => !config.sourceProjectKeys.includes(k));
      if (outside.length > 0) {
        throw new AppError('ACCESS_REQUIRED', 'Capture is limited to the projects this review covers.', { retryable: false });
      }
      const perms = await this.deps.workSource.checkPermissions({ actorId, projectKeys, permissions: ['BROWSE_PROJECTS'] });
      if (perms.denied.length > 0) {
        throw new AppError('ACCESS_REQUIRED', `Missing required Jira permission(s): ${perms.denied.join(', ')}.`, { retryable: false });
      }
      const fm = config.fieldMap;
      const fieldIds = [fm.statusFieldId, fm.trackedDateFieldId, fm.scopeFieldId, ...(fm.customerKeyFieldId ? [fm.customerKeyFieldId] : [])];
      const explicitIssueIds = input.explicitIssueIds ?? [];
      const historyWeeks = input.historyWeeks ?? 1;
      const captureId = makeOpaqueId('cap');
      const job: JobCheckpoint = {
        jobId: captureId,
        routineId: config.id,
        routineVersion: config.version,
        type: 'CAPTURE_HISTORY',
        ownerActorId: actorId,
        periodKey: input.periodKey,
        status: 'IN_PROGRESS',
        processedCount: 0,
        cursor: null,
        seenCursors: [],
        retryCount: 0,
        expiresAt: new Date(Date.parse(nowIso) + 24 * 3_600_000).toISOString(),
        updatedAt: nowIso,
        capture: {
          captureId,
          queryDigest: buildCaptureQueryDigest({ projectKeys, explicitIssueIds, fieldIds, historyWeeks }),
          projectKeys,
          explicitIssueIds,
          fieldIds,
          changelogFieldIds: [fm.statusFieldId, fm.trackedDateFieldId, fm.scopeFieldId],
          historyWeeks,
          boundaryAt: nowIso,
          includeWorklogs: false,
          phase: 'ISSUES',
          issuePage: 0,
          issueCursor: null,
          issuesDone: false,
          changelogPart: 0,
          changelogCursor: null,
          pendingChangelogIssueIds: [],
          worklogPart: 0,
          pendingWorklogIssueIds: [],
          seenChangelogCursors: [],
          expectedTotal: null,
          counts: { issues: 0, restricted: 0, managedExcluded: 0, events: 0, worklogs: 0 },
          reasons: [],
        },
      };
      await store.saveJobCheckpoint(tenantKey, job);
      const t0 = Date.now();
      let next = await runCaptureSteps({ store, workSource: this.deps.workSource, tenantKey, actorId, config, job, nowIso });
      let revision = head.revision;
      let finalized: Awaited<ReturnType<typeof finalizeCapture>> | undefined;
      if (next.capture?.phase === 'FINALIZE') {
        const done = await this.completeCapture({ store, tenantKey, head, config, actorId, job: next, nowIso, correlationId });
        next = done.job;
        revision = done.revision;
        finalized = done.finalized;
      }
      logOperation('capture.start', { correlationId, ms: Date.now() - t0, pages: next.capture?.issuePage ?? 0, items: next.capture?.counts.issues ?? 0, retries: next.retryCount });
      return this.captureResponse(next, revision, nowIso, correlationId, finalized);
    });
  }

  async continueCapture(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      const input = this.parseOrThrow(ContinueCaptureInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, 'LIVE');
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, 'LIVE', input.reviewId, actorId);
      requireParticipant(config, actorId);
      const job = await store.getJobCheckpoint(tenantKey, input.jobId);
      if (!job || job.routineId !== config.id || !job.capture) {
        throw new AppError('NOT_FOUND', 'Capture checkpoint not found.', { retryable: false });
      }
      if (job.ownerActorId !== actorId) {
        throw new AppError('ACCESS_REQUIRED', 'Only the person who started this capture can resume it.', { retryable: false });
      }
      // The original query must still be within the routine's authorized selection.
      if (job.capture.projectKeys.some((k) => !config.sourceProjectKeys.includes(k))) {
        throw new AppError('ACCESS_REQUIRED', 'This capture covers projects the review no longer includes. Start a new capture.', { retryable: false });
      }
      if (input.cancel) {
        const cancelled: JobCheckpoint = { ...job, status: 'STALE', capture: { ...job.capture, phase: 'CANCELLED', reasons: [...job.capture.reasons, 'Cancelled by the person who started it.'] }, updatedAt: nowIso };
        await store.saveJobCheckpoint(tenantKey, cancelled);
        return this.captureResponse(cancelled, head.revision, nowIso, correlationId);
      }
      if (job.capture.phase === 'DONE' || job.capture.phase === 'CANCELLED') {
        return this.captureResponse(job, head.revision, nowIso, correlationId);
      }
      const t0 = Date.now();
      let next = job.capture.phase === 'FINALIZE' ? job : await runCaptureSteps({ store, workSource: this.deps.workSource, tenantKey, actorId, config, job, nowIso });
      let revision = head.revision;
      let finalized: Awaited<ReturnType<typeof finalizeCapture>> | undefined;
      if (next.capture?.phase === 'FINALIZE') {
        const done = await this.completeCapture({ store, tenantKey, head, config, actorId, job: next, nowIso, correlationId });
        next = done.job;
        revision = done.revision;
        finalized = done.finalized;
      }
      logOperation('capture.resume', { correlationId, ms: Date.now() - t0, pages: next.capture?.issuePage ?? 0, items: next.capture?.counts.issues ?? 0, retries: next.retryCount });
      return this.captureResponse(next, revision, nowIso, correlationId, finalized);
    });
  }

  async rehearse(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(RehearseInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      if(input.mode==='LIVE' && hasRole(requireParticipant(loaded.config,actorId),'EVALUATOR')) throw new AppError('ACCESS_REQUIRED','Use your blind study workspace.',{retryable:false});
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId, overrides: input.overrides });

      let frozenRunId: string | undefined;
      if (input.freezeRun) {
        requireCoordinator(loaded.config,actorId);
        if(hasEffectiveOverrides(input.overrides)) throw new AppError('CONFLICT','Save the proposed configuration before freezing.',{retryable:false});
        const snapshot = await getPlanningSnapshot(loaded.store, loaded.tenantKey, loaded.config.id);
        const plan = view.planResult.chosenPlan ?? view.planResult.baselinePlan;
        const dates=expectedDates(loaded.config);
        const test=loaded.config.validationPlan;
        const live=input.mode==='LIVE';
        if (!snapshot || (live && (!currentEvidence(snapshot,loaded.nowIso) || !test?.heldOutPeriodKeys.length ||
          !test.manualAlternative?.minutesPerOccurrence.length || !test.evidenceRequirements.trim() || !sameSet(dates,[...new Set(dates)]))))
          throw new AppError('APPROVAL_BLOCKED','Agree on the manual alternative, evidence and holdout, then complete a fresh capture.',{retryable:false});
        const periods=snapshot.periods.filter(p=>!live || dates.includes(p.key));
        if(live && (!sameSet(periods.map(p=>p.key),dates) || periods.some(p=>Date.parse(p.cutoff)>Date.parse(loaded.nowIso) || Date.parse(p.cutoff)>Date.parse(snapshot.createdAt))))
          throw new AppError('APPROVAL_BLOCKED','Capture every agreed date through its cutoff before freezing.',{retryable:false});
        const policy=replayPolicy({config:loaded.config,baseline:snapshot.baseline,events:snapshot.events,periods:snapshot.periods,
          periodSpecs:snapshot.periodSpecs,responses:view.responses});
        if(!policy || policy.unresolvedPeriods.some(k=>dates.includes(k))) throw new AppError('APPROVAL_BLOCKED','Resolve the missing plans first.',{retryable:false});
        const predictions=policy.replay.periods.filter(p=>!live || dates.includes(p.periodKey));
        const rep={...policy.replay,periods:predictions,allEvidenceComplete:predictions.every(p=>p.evidenceComplete),predictionDigest:digestCanonical(predictions)};
        const previous=await loaded.store.listRuns(loaded.tenantKey,loaded.config.id);
        if(live && previous.some(r=>r.frozen && r.replayResult.periods.some(p=>test?.heldOutPeriodKeys.includes(p.periodKey))))
          throw new AppError('CONFLICT','Reserve a fresh holdout. This observation was already frozen.',{retryable:false});
        frozenRunId = makeOpaqueId('run');
        const run: RunRecord = {
          runId: frozenRunId,
          policyHash:digestCanonical(loaded.config),
          population:Object.fromEntries(snapshot.periodSpecs.map(p=>[p.key,p.frozenPopulation])),
          installationId: loaded.tenantKey,
          routineId: loaded.config.id,
          routineVersion: loaded.config.version,
          snapshotDigest: snapshot?.digest ?? 'none',
          engineVersion: ENGINE_VERSION,
          planKey: plan.planKey,
          planHash: plan.planHash,
          predictionDigest: rep.predictionDigest,
          proofStatus: view.planResult.proofStatus,
          hypothetical: view.planResult.hypothetical,
          frozen: true,
          createdBy: actorId,
          createdAt: loaded.nowIso,
          planResult: view.planResult,
          replayResult: rep,
        };
        if(view.evidencePaged) stripDetail(run.replayResult);
        await loaded.store.saveRun(run);
        view.runs.unshift({runId:run.runId,planKey:run.planKey,planHash:run.planHash,createdAt:run.createdAt,predictionDigest:run.predictionDigest,proofStatus:run.proofStatus,hypothetical:run.hypothetical,frozen:true});
        await this.recordAudit(loaded.store, loaded.tenantKey, loaded.config.id, loaded.head.revision, actorId, 'FREEZE_RUN', 'validation', 'Frozen predictions before scoring', [plan.planHash, rep.predictionDigest], 'OK', `Froze run ${frozenRunId}`, correlationId, loaded.nowIso);
      }

      return { data: { ...view, frozenRunId }, meta: this.buildMeta(view, correlationId) };
    });
  }

  async comparePrice(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ComparePriceInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireParticipant(config, actorId);
      if(input.mode==='LIVE' && hasRole(requireParticipant(config,actorId),'EVALUATOR')) throw new AppError('ACCESS_REQUIRED','Use your blind study workspace.',{retryable:false});
      const baseCfg = applyCadenceOverrides(config, input.baseOverrides);
      const propCfg = applyCadenceOverrides(config, input.proposedOverrides);
      const result = price({
        config: baseCfg,
        proposedConfig: propCfg,
        baseOptions: overridesToCompileOptions(input.baseOverrides),
        proposedOptions: overridesToCompileOptions(input.proposedOverrides),
        startDate: input.startDate,
        count: input.count,
      });
      return {
        data: result,
        meta: { revision: head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: ['openReview'], correlationId, now: nowIso, schemaReady: true },
      };
    });
  }

  async readRun(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ReadRunInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireParticipant(config, actorId);
      const run = await store.getRun(tenantKey, input.runId);
      if (!run || run.routineId !== config.id) {
        throw new AppError('NOT_FOUND', 'Run not found.', { retryable: false });
      }
      // Predictions stay hidden from an independent evaluator until their own answers are sealed.
      const me = requireParticipant(config, actorId);
      const sealedByMe=(await store.getReferenceSet(tenantKey,sealId(run.runId)))?.sealedBy===actorId;
      const hidden= !hasRole(me,'COORDINATOR') && !(hasRole(me,'EVALUATOR') && sealedByMe);
      return {
        data: hidden ? ({runId:run.runId,createdAt:run.createdAt,frozen:true,replayResult:{periods:[]},predictionsHidden:true}) : run,
        meta: { revision: head.revision, mode: input.mode, evidenceStatus: run.replayResult.allEvidenceComplete ? 'COMPLETE' : 'INCOMPLETE', nextActions: ['evaluateRun'], correlationId, now: nowIso, schemaReady: true },
      };
    });
  }

  async sealReference(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(SealReferenceInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireEvaluator(config, actorId);

      const run=await store.getRun(tenantKey,input.runId);
      const snapshot=(await store.listSnapshots(tenantKey,config.id))[0];
      const id=sealId(input.runId);
      if(!run?.frozen || run.createdBy===actorId || run.routineId!==config.id || run.routineVersion!==config.version ||
        run.policyHash!==digestCanonical(config) || run.snapshotDigest!==snapshot?.digest || !currentEvidence(snapshot,nowIso) ||
        run.comparison || await store.getReferenceSet(tenantKey,id)) throw new AppError('CONFLICT','Choose an unsealed frozen run for the current evidence.',{retryable:false});
      validateAnswers(config,run,input.entries);
      const ref: SealedReferenceSet = {
        id,
        routineId: config.id,
        sealedBy: actorId,
        sealedAt: nowIso,
        entries: input.entries.map(e=>({...e,adjudicatedBy:actorId,adjudicatedAt:nowIso})).sort((a,b)=>a.periodKey.localeCompare(b.periodKey)),
      };
      await store.saveReferenceSet(tenantKey, ref);
      await this.recordAudit(store, tenantKey, config.id, head.revision, actorId, 'SEAL_REFERENCE', 'evaluation', 'Sealed evaluator reference', [digestCanonical(ref.entries)], 'OK', `Sealed reference ${ref.id}`, correlationId, nowIso);
      // Do NOT return expected labels directly in confirmation response if no run is frozen yet (§12).
      return {
        data: { referenceSetId: ref.id, entryCount: ref.entries.length, sealedAt: ref.sealedAt },
        meta: { revision: head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: ['evaluateRun'], correlationId, now: nowIso, schemaReady: true },
      };
    });
  }

  async evaluateRun(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(EvaluateRunInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireEvaluator(config, actorId);

      const run = await store.getRun(tenantKey, input.runId);
      if (!run || run.routineId !== config.id) throw new AppError('NOT_FOUND', 'Run not found.', { retryable: false });
      if (!run.frozen) {
        throw new AppError('CONFLICT', 'Predictions must be frozen before revealing or scoring against a sealed reference.', {
          retryable: false,
          nextAction: 'Run rehearse with freezeRun: true first.',
        });
      }
      const ref=await store.getReferenceSet(tenantKey,sealId(run.runId));
      if(!ref || ref.routineId!==config.id || ref.sealedBy!==actorId || run.createdBy===actorId || run.comparison ||
        run.policyHash!==digestCanonical(config) || (input.referenceSetId && input.referenceSetId!==ref.id) ||
        run.snapshotDigest!==(await store.listSnapshots(tenantKey,config.id))[0]?.digest)
        throw new AppError('CONFLICT','Scoring requires this run’s current, unscored seal.',{retryable:false});
      validateAnswers(config,run,ref.entries);
      const comparison = score(run.replayResult.periods, ref);
      // A single person exploring alone gets a score, but it cannot certify independent validation.
      const independent = actorId !== run.createdBy && ref.sealedBy !== run.createdBy;
      const periodProblems: string[] = [];
      const runKeys = run.replayResult.periods.map((p) => p.periodKey);
      const refKeys = ref.entries.map((e) => e.periodKey);
      if (new Set(refKeys).size !== refKeys.length) periodProblems.push('The reference lists a period more than once.');
      for (const k of runKeys) if (!refKeys.includes(k)) periodProblems.push(`No reference answer for ${k}.`);
      for (const k of refKeys) if (!runKeys.includes(k)) periodProblems.push(`The reference includes ${k}, which was not predicted.`);
      const plan = config.validationPlan;
      if (plan && !run.runId.startsWith('outcome-')) {
        for (const k of plan.expectedPeriodKeys) if (!runKeys.includes(k)) periodProblems.push(`The agreed test expected ${k}.`);
      }
      const updatedRun: RunRecord = { ...run, comparison, referenceSetId: ref.id, evaluatedBy: actorId, independent: independent && periodProblems.length === 0, periodProblems };
      await store.saveRun(updatedRun);
      await this.recordAudit(store, tenantKey, config.id, head.revision, actorId, 'EVALUATE_RUN', 'evaluation', `Scored ${run.runId}`, [run.predictionDigest], comparison.allOverallPass ? 'OK' : 'CONFLICT', `Pass: ${comparison.passingOverallPeriods}/${comparison.totalPeriods}`, correlationId, nowIso);
      return {
        data: { run: updatedRun, comparison, independent: updatedRun.independent, periodProblems },
        meta: { revision: head.revision, mode: input.mode, evidenceStatus: run.replayResult.allEvidenceComplete ? 'COMPLETE' : 'INCOMPLETE', nextActions: ['proposeTrial'], correlationId, now: nowIso, schemaReady: true },
      };
    });
  }

  // ===================== TRIAL LIFECYCLE (§11) =====================

  async proposeTrial(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ProposeTrialInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireCoordinator(config, actorId);

      // Idempotent replay of accepted command.
      if (head.controlData?.acceptedCommandIds.includes(input.commandId)) {
        const view = await this.assembleReviewView({ ctx, store, tenantKey, head, config, actorId, nowIso });
        return { data: view, meta: this.buildMeta(view, correlationId) };
      }

      if (head.revision !== input.expectedRevision) {
        throw new AppError('STALE_REVISION', 'Review revision changed; reload before proposing a trial.', { retryable: true });
      }

      // At most one active trial per routine (§10).
      const allowedFrom: TrialState[] = ['DRAFT', 'NEEDS_REVIEW', 'CLOSED', 'RESTORED', 'EXPIRED'];
      if (!allowedFrom.includes(head.state)) {
        throw new AppError('INVALID_TRANSITION', `Cannot propose a new trial while routine is in state ${head.state}.`, {
          retryable: false,
          nextAction: 'Close or restore the active trial first.',
        });
      }

      const periodWin=scheduledWindow(config,input.cycleKey);
      if ((input.startDate && input.startDate!==input.cycleKey) || (input.isClose!==undefined && input.isClose!==periodWin.isClose) ||
        Date.parse(periodWin.deliveryDeadline)<=Date.parse(nowIso))
        throw new AppError('VALIDATION_ERROR','The date or close flag conflicts with the saved schedule or has expired.',{retryable:false});

      const compiled = compile(config, periodWin);
      if (!compiled.ok) throw new AppError('VALIDATION_ERROR', compiled.errors[0]?.message ?? 'Invalid model', { retryable: false });
      const planRes = choose(compiled.model);
      if (!planRes.chosenPlan) {
        throw new AppError('APPROVAL_BLOCKED', planRes.blockReasons.join(' ') || 'No feasible replacement plan exists.', { retryable: false });
      }
      const chosen = planRes.chosenPlan;
      if (input.planHash && input.planHash !== chosen.planHash) {
        throw new AppError('PLAN_HASH_MISMATCH', 'Approved plan hash does not match the current computed plan.', { retryable: true });
      }

      const unconfirmedLinks = config.discoveryLinks.filter((l) => l.status === 'SUGGESTED');
      if (unconfirmedLinks.length > 0 && !input.startInParallel) {
        throw new AppError('APPROVAL_BLOCKED', `Review ${unconfirmedLinks.length} unconfirmed discovered link(s) before requesting approval.`, { retryable: false });
      }

      const parallelPassed=input.mode==='SAMPLE' ? !input.startInParallel :
        await eligibleRun(store,tenantKey,config,input.parallelRunId,periodWin,chosen.planKey,nowIso,ENGINE_VERSION);
      if(input.parallelRunId && !parallelPassed) throw new AppError('APPROVAL_BLOCKED','Select a passing, independent run for this schedule and population.',{retryable:false});
      const rec = this.computeRecoveryForPlan(config, periodWin, chosen.modeByScope, chosen.deliveryOptionId, nowIso);
      const signatures = buildRequiredSignatures({ config, modeByScope: chosen.modeByScope, isClose: periodWin.isClose }).map((s) => ({
        ...s,
        signedBy: null,
        signedAt: null,
        planHash: chosen.planHash,
        cycleKey: input.cycleKey,
        withdrawnAt: null,
      }));

      // Instruction validity stays FALSE until activated with verified staged replacements!
      const instructionAcks = config.scopes
        .filter((s) => s.ownerId)
        .map((s) => {
          const m = chosen.modeByScope[s.id] ?? 'FULL';
          const step =
            m === 'CHECK'
              ? config.steps.find((st) => st.scope === s.id && st.kind === 'CHECK')
              : m === 'FULL'
                ? config.steps.find((st) => st.scope === s.id && st.kind === 'PREP')
                : undefined;
          return {
            actorId: s.ownerId!,
            role: 'PRODUCER' as const,
            scope: s.id,
            mode: m,
            acknowledgedAt: null,
            revokedAt: null,
            resumeAcknowledgedAt: null,
            instructionText:
              m === 'SKIP'
                ? `Skip the full ${s.label} pack for cycle ${input.cycleKey} once this trial is active.`
                : step?.instructionTemplate ?? `${m} ${s.label} for cycle ${input.cycleKey}.`,
          };
        });

      // Expiry is immediately at delivery deadline (no silent renewal!).
      const expiresAt = periodWin.deliveryDeadline;
      const needsParallel = input.startInParallel || !parallelPassed;
      const nextState: TrialState = needsParallel ? 'PARALLEL' : 'AWAITING_APPROVAL';

      const control: TrialControlData = {
        schemaVersion: 1,
        cycleKey: input.cycleKey,
        periodWindow: periodWin,
        routineVersion: config.version,
        planHash: chosen.planHash,
        planKey: chosen.planKey,
        planMinutes: chosen.recurringMinutes,
        baselineMinutes: planRes.baselinePlan.recurringMinutes,
        selectedChoices: chosen.selectedChoices,
        modeByScope: chosen.modeByScope,
        instructionsValid: false,
        instructionsRevokedScopes: [],
        proposedBy: actorId,
        proposedAt: nowIso,
        expiresAt,
        latestFallbackStart: rec.latestFallbackStart,
        checkGateAt: rec.checkGateAt,
        recoveryOwnerId: config.recoveryPolicy.backupOwnerId ?? config.coordinatorId,
        manualFallbackInstruction: rec.manualFallbackInstruction,
        signatures,
        instructionAcks,
        actionIntents: [],
        parallelRunId: input.parallelRunId,
        parallelPassed,
        confirmedCaseIds: {},
        restoredScopes: [],
        failedStepIds: [],
        recoveryLog: [],
        escalated: false,
        flaggedConcerns: [],
        acceptedCommandIds: [input.commandId],
        pendingAuditIds: [],
        blockReasons: [],
      };
      assertControlDataSize(control);

      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        expectedState: head.state,
        nextState,
        nextPlanHash: chosen.planHash,
        nextActiveCycleId: input.cycleKey,
        nextControlData: control,
        nextExpiresAt: expiresAt,
        nextDueAt: rec.checkGateAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });

      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'PROPOSE_TRIAL', input.cycleKey, `Proposed ${chosen.planKey} (${formatDuration(chosen.recurringMinutes)})`, [chosen.planHash], 'OK', `Transitioned to ${nextState}`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async completeParallel(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(CompleteParallelInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireCoordinator(config, actorId);
      if (head.state !== 'PARALLEL' || !head.controlData) {
        throw new AppError('INVALID_TRANSITION', 'Routine is not in PARALLEL validation.', { retryable: false });
      }
      const run = await store.getRun(tenantKey, input.runId);
      if (!run || !run.frozen || !run.comparison) {
        throw new AppError('APPROVAL_BLOCKED', 'Provide a frozen, evaluated parallel validation run.', { retryable: false });
      }
      const passed=input.mode==='LIVE' ? await eligibleRun(store,tenantKey,config,run.runId,head.controlData.periodWindow,head.controlData.planKey,nowIso,ENGINE_VERSION)
        : run.routineId===config.id && run.comparison.allOverallPass && !run.hypothetical && run.routineVersion===head.controlData.routineVersion;
      if(!passed) throw new AppError('APPROVAL_BLOCKED','This run cannot qualify the selected occurrence.',{retryable:false});
      const nextState: TrialState = passed ? 'AWAITING_APPROVAL' : 'NEEDS_REVIEW';
      const nextControl: TrialControlData = {
        ...head.controlData,
        parallelRunId: run.runId,
        parallelPassed: passed,
        blockReasons: passed ? [] : ['Parallel validation failed against sealed reference; revise and revalidate on a new period.'],
        acceptedCommandIds: compactAcceptedCommands(head.controlData.acceptedCommandIds, input.commandId),
      };
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        expectedState: 'PARALLEL',
        nextState,
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async signTrial(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(SignTrialInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireParticipant(config, actorId);

      const trial = head.controlData;
      if (!trial || head.state !== 'AWAITING_APPROVAL') {
        throw new AppError('INVALID_TRANSITION', `Cannot sign trial while state is ${head.state}.`, { retryable: false });
      }
      if (trial.acceptedCommandIds.includes(input.commandId)) {
        const view = await this.assembleReviewView({ ctx, store, tenantKey, head, config, actorId, nowIso });
        return { data: view, meta: this.buildMeta(view, correlationId) };
      }
      await this.assertTrialReadiness(store,config, head, nowIso, 'sign');
      if (trial.planHash !== input.planHash || trial.cycleKey !== input.cycleKey) {
        throw new AppError('PLAN_HASH_MISMATCH', 'Stale plan hash or cycle key. Reload and review the latest proposal before signing.', {
          retryable: false,
          nextAction: 'Reload the review and inspect the updated plan.',
        });
      }

      const idx = trial.signatures.findIndex(
        (s) => s.role === input.role && (s.scope ?? undefined) === (input.scope ?? undefined),
      );
      if (idx === -1) {
        throw new AppError('NOT_FOUND', `No signature slot found for role ${input.role}${input.scope ? ` (${input.scope})` : ''}.`, { retryable: false });
      }
      const slot = trial.signatures[idx]!;
      // Users cannot self-assign another person's identity (§11).
      if (slot.requiredActorId !== actorId) {
        throw new AppError('ACCESS_REQUIRED', 'You can only sign for a role explicitly assigned to your identity.', { retryable: false });
      }
      if (slot.signedAt && slot.signedBy === actorId) {
        const view = await this.assembleReviewView({ ctx, store, tenantKey, head, config, actorId, nowIso });
        return { data: view, meta: this.buildMeta(view, correlationId) };
      }

      const nextSigs = trial.signatures.map((s, i) =>
        i === idx ? { ...s, signedBy: actorId, signedAt: nowIso, commandId: input.commandId } : s,
      );
      const nextControl: TrialControlData = {
        ...trial,
        signatures: nextSigs,
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, input.commandId),
      };
      assertControlDataSize(nextControl);

      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        expectedPlanHash: input.planHash,
        expectedState: 'AWAITING_APPROVAL',
        nextState: 'AWAITING_APPROVAL',
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) {
        throw new AppError('STALE_REVISION', 'Another update was recorded simultaneously. Reload to preserve all signatures and retry.', {
          retryable: true,
        });
      }

      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'SIGN_TRIAL', `${input.role}${input.scope ? `:${input.scope}` : ''}`, 'Signed trial approval', [input.planHash], 'OK', `Signed ${input.role}`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  private buildStagingIntents(tenantKey: string, config: RoutineConfig, trial: TrialControlData): ActionIntent[] {
    const projectKey = config.targetProjectKey ?? config.sourceProjectKeys[0] ?? 'PROJ';
    const issueTypeId = config.targetIssueTypeId ?? '10001';
    const intents: ActionIntent[] = [];

    // 1. Replacement review task.
    const reviewEffect = buildEffectKey({
      installationId: tenantKey,
      routineId: config.id,
      cycleKey: trial.cycleKey,
      operation: 'STAGE_REVIEW_TASK',
      subjectOrScope: 'delivery',
    });
    intents.push({
      actionId: buildActionId(reviewEffect),
      effectKey: reviewEffect,
      kind: 'STAGE_REVIEW_TASK',
      scope: 'delivery',
      projectKey,
      issueTypeId,
      summary: `[SUBTRACT] Shared review for ${trial.cycleKey} (${config.title})`,
      description: `One-cycle trial ${trial.cycleKey}. Plan: ${trial.planKey} (${formatDuration(trial.planMinutes)}). Expires ${trial.expiresAt}. Review link: ?reviewId=${encodeURIComponent(config.id)}`,
      assigneeId: config.coordinatorId,
      dueDate: trial.periodWindow.localDate,
      correlationMarker: buildCorrelationMarker(config.correlationLabelPrefix, reviewEffect),
      disclosureLevel: 'SHARED_SUMMARY',
      status: 'PENDING',
      attempts: 0,
      candidateMatches: [],
    });

    // 2. Targeted check task per scope with mode === 'CHECK'.
    for (const scope of config.scopes) {
      if (trial.modeByScope[scope.id] !== 'CHECK') continue;
      const checkStep = config.steps.find((s) => s.scope === scope.id && s.kind === 'CHECK');
      const eff = buildEffectKey({
        installationId: tenantKey,
        routineId: config.id,
        cycleKey: trial.cycleKey,
        operation: 'STAGE_CHECK_TASK',
        subjectOrScope: scope.id,
      });
      intents.push({
        actionId: buildActionId(eff),
        effectKey: eff,
        kind: 'STAGE_CHECK_TASK',
        scope: scope.id,
        projectKey,
        issueTypeId,
        summary: `[SUBTRACT] Focused check: ${scope.label} (${trial.cycleKey})`,
        description: checkStep?.instructionTemplate ?? `Confirm changes for ${scope.label} for cycle ${trial.cycleKey}. Do not paste restricted notes; record permitted references inside SUBTRACT.`,
        assigneeId: scope.ownerId ?? config.coordinatorId,
        dueDate: trial.periodWindow.localDate,
        correlationMarker: buildCorrelationMarker(config.correlationLabelPrefix, eff),
        disclosureLevel: 'SCOPE_ONLY',
        status: 'PENDING',
        attempts: 0,
        candidateMatches: [],
      });
    }

    return intents;
  }

  private async dispatchAndVerifyIntent(params: {
    store: TrialStore;
    tenantKey: string;
    routineId: string;
    cycleKey: string;
    intent: ActionIntent;
    writer: WorkWriter;
    workSource: WorkSource;
    actorId: string;
    nowIso: string;
  }): Promise<ActionIntent> {
    const { store, tenantKey, routineId, cycleKey, intent, writer, workSource, actorId, nowIso } = params;

    // Validate current target state BEFORE reserving: project metadata and assignee eligibility.
    const meta = await workSource.getCreateMeta({
      actorId,
      projectKey: intent.projectKey,
      issueTypeId: intent.issueTypeId,
    });
    const supported = ['summary', 'issuetype', 'project', 'description', 'assignee', 'duedate', 'labels', 'reporter'];
    const unsupported = meta.requiredFields.filter((f) => !supported.includes(f.toLowerCase()));
    const assigneeBlocked =
      intent.assigneeId !== null &&
      Array.isArray(meta.assignableAccountIds) &&
      meta.assignableAccountIds.length > 0 &&
      !meta.assignableAccountIds.includes(intent.assigneeId);
    if (unsupported.length > 0 || assigneeBlocked) {
      const failed: ActionIntent = {
        ...intent,
        status: 'FAILED',
        attempts: intent.attempts,
        lastAttemptAt: nowIso,
        errorCode: unsupported.length > 0 ? 'FIELD_UNMAPPED' : 'ACCESS_REQUIRED',
        errorMessage:
          unsupported.length > 0
            ? `Target project requires field(s) SUBTRACT cannot set: ${unsupported.join(', ')}. Ask a Jira admin to add defaults or choose another issue type.`
            : 'The selected assignee cannot be assigned issues in the target project. Choose an assignable person.',
      };
      // Record the block without reserving the effect for creation.
      const claimFailed = await store.claimAction(tenantKey, routineId, cycleKey, failed, nowIso);
      if (!claimFailed.claimed && claimFailed.current.status === 'FAILED') {
        await store.transitionAction(tenantKey, routineId, cycleKey, 'FAILED', failed, nowIso);
        return failed;
      }
      return claimFailed.current;
    }

    // Durable reservation BEFORE dispatch (R09): only the winning claim may create work.
    const claimed: ActionIntent = {
      ...intent,
      status: 'DISPATCHED',
      attempts: intent.attempts + 1,
      lastAttemptAt: nowIso,
      errorCode: undefined,
      errorMessage: undefined,
    };
    const claim = await store.claimAction(tenantKey, routineId, cycleKey, claimed, nowIso);
    if (!claim.claimed) {
      const cur = claim.current;
      // A previously FAILED effect that the operator confirmed safe may be re-dispatched, guarded by status CAS.
      if (cur.status !== 'FAILED' || cur.externalIssueId) return cur;
      const reclaimed: ActionIntent = { ...cur, ...claimed, attempts: cur.attempts + 1, externalIssueId: undefined, externalIssueKey: undefined };
      const won = await store.transitionAction(tenantKey, routineId, cycleKey, 'FAILED', reclaimed, nowIso);
      if (!won) return (await store.getActionByEffectKey(tenantKey, intent.effectKey)) ?? cur;
    }

    let created: { id: string; key: string };
    try {
      created = await writer.createIssue({
        actorId,
        projectKey: intent.projectKey,
        // Use the project-valid type resolved by create metadata (team-managed projects have their own IDs).
        issueTypeId: meta.issueTypeId || intent.issueTypeId,
        summary: intent.summary,
        description: intent.description,
        assigneeId: meta.allowsAssignee ? intent.assigneeId : null,
        dueDate: meta.allowsDueDate ? intent.dueDate : undefined,
        labels: meta.allowsLabels ? [intent.correlationMarker, 'subtract-managed'] : [],
      });
    } catch (err) {
      // Timeout / lost response / crash after dispatch => UNCERTAIN (never auto-create a second time!).
      const msg = err instanceof Error ? err.message : 'Write outcome uncertain';
      const definite = err instanceof AppError && (err.code === 'ACCESS_REQUIRED' || err.code === 'VALIDATION_ERROR');
      const next: ActionIntent = {
        ...claimed,
        status: definite ? 'FAILED' : 'UNCERTAIN',
        errorCode: definite ? (err as AppError).code : 'WRITE_UNCERTAIN',
        errorMessage: definite
          ? msg
          : 'Jira did not confirm the write. Reconcile using the stored marker before retrying; SUBTRACT never issues a blind duplicate create.',
      };
      await store.upsertAction(tenantKey, routineId, cycleKey, next, nowIso);
      return next;
    }

    // Save the created issue ID immediately, before any further call can fail.
    const createdRec: ActionIntent = {
      ...claimed,
      status: 'UNCERTAIN',
      externalIssueId: created.id,
      externalIssueKey: created.key,
      creation: { createdAt: nowIso },
      errorCode: 'VERIFYING',
      errorMessage: 'Created; verifying project, marker, assignee, due date and link.',
    };
    await store.upsertAction(tenantKey, routineId, cycleKey, createdRec, nowIso);

    try {
      let linkResult: { linked: boolean; reason?: string } | null = null;
      if (intent.linkToIssueId) {
        linkResult = await writer.linkIssues({
          actorId,
          inwardIssueId: created.id,
          outwardIssueId: intent.linkToIssueId,
          linkType: 'Relates',
        });
      }
      // Read back required project, marker, assignee, deadline and relationship (§10).
      const readBack = await workSource.getIssue({ actorId, issueIdOrKey: created.id });
      const problems: string[] = [];
      if (!readBack) problems.push('the issue could not be read back');
      else {
        if (readBack.projectKey !== intent.projectKey) problems.push(`project is ${readBack.projectKey}, expected ${intent.projectKey}`);
        if (meta.allowsLabels && !readBack.labels.includes(intent.correlationMarker)) problems.push('correlation marker is missing');
        if (meta.allowsAssignee && intent.assigneeId && readBack.assigneeId !== intent.assigneeId) problems.push('assignee was not set');
        if (meta.allowsDueDate && intent.dueDate && readBack.fields.duedate !== undefined && readBack.fields.duedate !== intent.dueDate) problems.push('due date was not set');
        if (intent.linkToIssueId && (linkResult?.linked === false || !readBack.links.includes(intent.linkToIssueId))) {
          problems.push(`required link to the source issue was not created${linkResult?.reason ? ` (${linkResult.reason})` : ''}`);
        }
      }
      const linkState = intent.linkToIssueId
        ? { required: true, linked: Boolean(readBack?.links.includes(intent.linkToIssueId)) && linkResult?.linked !== false }
        : { required: false, linked: false };
      if (problems.length > 0) {
        const blocked: ActionIntent = {
          ...createdRec,
          status: 'UNCERTAIN',
          link: linkState,
          errorCode: 'READ_BACK_MISMATCH',
          errorMessage: `Created ${created.key}, but ${problems.join('; ')}. Fix it in Jira or reconcile before activation.`,
        };
        await store.upsertAction(tenantKey, routineId, cycleKey, blocked, nowIso);
        return blocked;
      }
      const verified: ActionIntent = {
        ...createdRec,
        status: 'VERIFIED',
        externalIssueId: readBack!.id,
        externalIssueKey: readBack!.key,
        verifiedAt: nowIso,
        link: linkState,
        errorCode: undefined,
        errorMessage: undefined,
      };
      await store.upsertAction(tenantKey, routineId, cycleKey, verified, nowIso);
      return verified;
    } catch {
      const uncertain: ActionIntent = {
        ...createdRec,
        status: 'UNCERTAIN',
        errorCode: 'WRITE_UNCERTAIN',
        errorMessage: `Created ${created.key}; link or read-back did not complete. Reconcile before activation.`,
      };
      await store.upsertAction(tenantKey, routineId, cycleKey, uncertain, nowIso);
      return uncertain;
    }
  }

  /**
   * The action store is the source of truth for external effects. Merges stored records for these
   * effect keys into the head's journal with a bounded CAS retry, so a lost head race can never hide
   * work that was actually created (R09).
   */
  private async mergeStoredActions(params: {
    store: TrialStore;
    tenantKey: string;
    routineId: string;
    effectKeys: string[];
    expectedRevision: number;
    expectedPlanHash: string;
    commandId: string;
    nextState: (current: RoutineHeadRow) => TrialState;
    allowedStates: TrialState[];
    nowIso: string;
  }): Promise<RoutineHeadRow> {
    const { store, tenantKey, routineId } = params;
    let expected = params.expectedRevision;
    for (let attempt = 0; attempt < 5; attempt++) {
      const head = await store.getHead(tenantKey, routineId);
      if (!head || !head.controlData) throw new AppError('NOT_FOUND', 'Trial disappeared while saving results.', { retryable: false });
      if (attempt > 0) {
        // Only retry against a head that is still the same plan and a compatible state.
        if (head.planHash !== params.expectedPlanHash || !params.allowedStates.includes(head.state)) break;
        expected = head.revision;
      }
      const byEffect = new Map(head.controlData.actionIntents.map((a) => [a.effectKey, a]));
      for (const k of params.effectKeys) {
        const rec = await store.getActionByEffectKey(tenantKey, k);
        if (rec) byEffect.set(k, rec);
      }
      const nextControl: TrialControlData = {
        ...head.controlData,
        actionIntents: [...byEffect.values()],
        acceptedCommandIds: compactAcceptedCommands(head.controlData.acceptedCommandIds, params.commandId),
      };
      assertControlDataSize(nextControl);
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId,
        expectedRevision: expected,
        expectedPlanHash: params.expectedPlanHash,
        nextState: params.nextState(head),
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: params.nowIso,
      });
      if (cas.updated && cas.current) return cas.current;
      if (attempt === 0 && cas.current && cas.current.revision !== params.expectedRevision) {
        // A concurrent command moved the head first; this command still owns its own effects.
        continue;
      }
    }
    throw new AppError('STALE_REVISION', 'Another update was recorded at the same time. Your Jira work was saved; reload to see it.', {
      retryable: true,
      nextAction: 'Reload the review. Created issues are kept and shown with their IDs.',
    });
  }

  async stageTrial(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap<{ preview: ActionPreviewItem[]; previewId:string } | ReviewViewPayload>(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(StageTrialInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireCoordinator(config, actorId);

      const trial = head.controlData;
      if (!trial || (head.state !== 'AWAITING_APPROVAL' && head.state !== 'STAGING')) {
        throw new AppError('INVALID_TRANSITION', `Cannot stage trial from state ${head.state}.`, { retryable: false });
      }
      if (trial.planHash !== input.planHash) {
        throw new AppError('PLAN_HASH_MISMATCH', 'Plan hash mismatch; reload before staging.', { retryable: false });
      }

      await this.assertTrialReadiness(store,config, head, nowIso, 'stage');
      const unsigned = trial.signatures.filter((s) => !s.signedAt || Boolean(s.withdrawnAt));
      if (unsigned.length > 0) {
        throw new AppError('APPROVAL_BLOCKED', `${unsigned.length} required signature(s) still missing.`, { retryable: false });
      }

      if(input.expectedRevision!==head.revision) throw new AppError('STALE_REVISION','Refresh the signed plan first.',{retryable:true});
      const planned = this.buildStagingIntents(tenantKey, config, trial);
      const previewId=digestCanonical([tenantKey,actorId,head.revision,trial.planHash,planned,Math.floor(Date.parse(nowIso)/600000)]);
      if (input.previewOnly) {
        const previews: ActionPreviewItem[] = [];
        for (const it of planned) {
          const ex = await store.getActionByEffectKey(tenantKey, it.effectKey);
          const assignee = config.participants.find((p) => p.actorId === it.assigneeId);
          previews.push({
            actionId: it.actionId,
            effectKey: it.effectKey,
            kind: it.kind,
            projectKey: it.projectKey,
            issueTypeId: it.issueTypeId,
            summary: it.summary,
            description: it.description,
            assigneeId: it.assigneeId,
            assigneeName: assignee?.displayName ?? it.assigneeId,
            audience: ['project-members'],
            disclosureLevel: it.disclosureLevel,
            dueDate: it.dueDate,
            correlationMarker: it.correlationMarker,
            alreadyExists: Boolean(ex?.status === 'VERIFIED'),
            existingIssueKey: ex?.externalIssueKey,
            scope: it.scope,
            warnings: [],
          });
        }
        return {
          data: { preview: previews, previewId },
          meta: { revision: head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: ['stageTrial'], correlationId, now: nowIso, schemaReady: true },
        };
      }

      if (trial.acceptedCommandIds.includes(input.commandId)) {
        const view = await this.assembleReviewView({ ctx, store, tenantKey, head, config, actorId, nowIso });
        return { data: view, meta: this.buildMeta(view, correlationId) };
      }

      if(input.previewId!==previewId || !sameSet(input.reviewedEffectKeys??[],planned.map(a=>a.effectKey)))
        throw new AppError('PREVIEW_STALE','Preview the complete task set again before staging.',{retryable:false});
      // Check Jira CREATE_ISSUES permission in live mode.
      const workSource = await this.getWorkSource(ctx, input.mode);
      const writer = await this.getWorkWriter(ctx, input.mode);
      if (input.mode === 'LIVE') {
        const perms = await workSource.checkPermissions({
          actorId,
          projectKeys: [config.targetProjectKey ?? config.sourceProjectKeys[0] ?? 'PROJ'],
          permissions: ['CREATE_ISSUES'],
        });
        if (perms.denied.length > 0) {
          throw new AppError('ACCESS_REQUIRED', 'Missing CREATE_ISSUES permission on the target Jira project.', { retryable: false });
        }
      }

      // Transition to STAGING first (instructionsValid stays false!).
      const results: ActionIntent[] = [];
      for (const intent of planned) {
        if (input.reviewedEffectKeys && !input.reviewedEffectKeys.includes(intent.effectKey)) continue;
        const res = await this.dispatchAndVerifyIntent({
          store,
          tenantKey,
          routineId: config.id,
          cycleKey: trial.cycleKey,
          intent,
          writer,
          workSource,
          actorId,
          nowIso,
        });
        results.push(res);
      }

      // Persist results by merging from the action store (source of truth) into the journal (R09).
      const merged = await this.mergeStoredActions({
        store,
        tenantKey,
        routineId: config.id,
        effectKeys: planned.map((p) => p.effectKey),
        expectedRevision: input.expectedRevision,
        expectedPlanHash: input.planHash,
        commandId: input.commandId,
        nextState: () => 'STAGING',
        allowedStates: ['AWAITING_APPROVAL', 'STAGING'],
        nowIso,
      });
      const cas = { current: merged };

      const anyUncertain = results.some((r) => r.status === 'UNCERTAIN');
      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'STAGE_TRIAL', trial.cycleKey, 'Staged replacement tasks', [input.planHash], anyUncertain ? 'UNCERTAIN' : 'OK', `Staged ${results.length} task(s)`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async activateTrial(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ActivateTrialInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireCoordinator(config, actorId);

      const trial = head.controlData;
      if (!trial || head.state !== 'STAGING') {
        throw new AppError('INVALID_TRANSITION', 'Trial must complete staging before activation.', { retryable: false });
      }
      if (trial.planHash !== input.planHash) {
        throw new AppError('PLAN_HASH_MISMATCH', 'Plan hash mismatch; reload before activating.', { retryable: false });
      }

      await this.assertTrialReadiness(store,config, head, nowIso, 'activate');
      const requiredStaged = this.buildStagingIntents(tenantKey, config, trial);
      for (const reqIntent of requiredStaged) {
        const rec = (await store.getActionByEffectKey(tenantKey, reqIntent.effectKey)) ?? trial.actionIntents.find((a) => a.effectKey === reqIntent.effectKey);
        if (!rec || rec.status !== 'VERIFIED') {
          throw new AppError(
            'APPROVAL_BLOCKED',
            `Cannot activate before every staged replacement task is verified (pending: ${reqIntent.summary}).`,
            { retryable: false, nextAction: 'Reconcile or verify staged tasks first.' },
          );
        }
      }

      // If activation cannot complete before recovery window closes, stay in PARALLEL (§11)!
      if (Date.parse(nowIso) >= Date.parse(trial.latestFallbackStart)) {
        const stayControl: TrialControlData = {
          ...trial,
          instructionsValid: false,
          blockReasons: [...trial.blockReasons, `Activation requested after latest fallback start (${trial.latestFallbackStart}); staying in parallel mode.`],
        };
        const cas = await store.casUpdateHead({
          installationId: tenantKey,
          routineId: config.id,
          expectedRevision: input.expectedRevision,
          nextState: 'PARALLEL',
          nextPlanHash: head.planHash,
          nextActiveCycleId: head.activeCycleId,
          nextControlData: stayControl,
          nextExpiresAt: head.expiresAt,
          nextDueAt: head.nextDueAt,
          updatedAt: nowIso,
        });
        if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });
        throw new AppError('RECOVERY_WINDOW_CLOSED', 'Fallback window has already closed; remaining in parallel mode for this cycle.', {
          retryable: false,
        });
      }

      const nextControl: TrialControlData = {
        ...trial,
        instructionsValid: true,
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, input.commandId),
      };
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        expectedPlanHash: input.planHash,
        expectedState: 'STAGING',
        nextState: 'ACTIVE',
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: trial.expiresAt,
        nextDueAt: trial.checkGateAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });

      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'ACTIVATE_TRIAL', trial.cycleKey, 'Activated verified one-cycle trial', [input.planHash], 'OK', `Trial ${trial.cycleKey} active until ${trial.expiresAt}`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async acknowledgeInstruction(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(AcknowledgeInstructionInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const trial = head.controlData;
      if (!trial) throw new AppError('NOT_FOUND', 'No active trial.', { retryable: false });

      const idx = trial.instructionAcks.findIndex(
        (a) => a.actorId === actorId && (!input.scope || a.scope === input.scope),
      );
      if (idx === -1) {
        throw new AppError('ACCESS_REQUIRED', 'No cycle instruction assigned to your identity for this scope.', { retryable: false });
      }
      const nextAcks = trial.instructionAcks.map((a, i) =>
        i === idx
          ? input.isResume
            ? { ...a, resumeAcknowledgedAt: nowIso }
            : { ...a, acknowledgedAt: nowIso }
          : a,
      );
      const ackScope = trial.instructionAcks[idx]!.scope;
      const nextControl: TrialControlData = {
        ...trial,
        instructionAcks: nextAcks,
        recoveryLog:
          input.isResume && ackScope
            ? [...trial.recoveryLog, { scope: ackScope, fact: 'WORK_RESUMED' as const, at: nowIso, by: actorId, reason: '' }]
            : trial.recoveryLog,
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, input.commandId),
      };
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState: head.state,
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async submitCheck(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(SubmitCheckInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const participant = requireParticipant(config, actorId);

      const scopeDef = config.scopes.find((s) => s.id === input.scope);
      if (!scopeDef) throw new AppError('NOT_FOUND', `Scope ${input.scope} not found.`, { retryable: false });

      // Cross-region reply rejected strictly! Only assigned producer (or explicit backup for that owner).
      const isOwner = scopeDef.ownerId === actorId;
      const isBackup = scopeDef.ownerId ? participant.isBackupFor.includes(scopeDef.ownerId) : false;
      if (!isOwner && !isBackup) {
        throw new AppError('ACCESS_REQUIRED', `Only the assigned respondent for ${scopeDef.label} may submit this scoped check.`, {
          retryable: false,
        });
      }

      if (input.kind === 'ITEMS') {
        if (input.subjectIds.length === 0) {
          throw new AppError('VALIDATION_ERROR', 'Select at least one permitted case reference, or choose "Confirm none".', {
            retryable: false,
          });
        }
        for (const sid of input.subjectIds) {
          const subj = config.subjects.find((s) => s.id === sid);
          if (!subj || subj.scope !== input.scope) {
            throw new AppError('ACCESS_REQUIRED', `Cross-scope or unknown subject reference (${sid}) rejected.`, { retryable: false });
          }
        }
      }

      const trial = head.controlData;
      // Bind to the active occurrence or an explicitly captured historical period — never implicitly to the newest snapshot.
      const snapshotForBinding = await getPlanningSnapshot(store, tenantKey, config.id);
      const knownPeriod =
        (trial && trial.cycleKey === input.periodKey ? trial.periodWindow : undefined) ??
        snapshotForBinding?.periods.find((p) => p.key === input.periodKey);
      if (!knownPeriod) {
        throw new AppError('VALIDATION_ERROR', `No active cycle or captured period ${input.periodKey} exists for this review.`, {
          retryable: false,
          nextAction: 'Answer for the current cycle shown in SUBTRACT.',
        });
      }
      // Coverage is bounded by what the server has observed: never past "now" (R11).
      const requestedThrough = input.coveredThrough ?? knownPeriod.cutoff;
      const coveredThrough = Date.parse(requestedThrough) > Date.parse(nowIso) ? nowIso : requestedThrough;
      const sourceEvidenceAt =
        input.sourceEvidenceAt && Date.parse(input.sourceEvidenceAt) <= Date.parse(nowIso) ? input.sourceEvidenceAt : coveredThrough;

      // A group confirmation requires an explicit review of the whole scoped list; otherwise it is an item draft.
      const scopedIds = config.subjects.filter((x) => x.scope === input.scope).map((x) => x.id);
      const reviewed = new Set(input.reviewedSubjectIds ?? []);
      const reviewedAll = scopedIds.every((id) => reviewed.has(id));
      const confirmation: TargetedResponse['confirmation'] =
        input.confirmation === 'ITEM_DRAFT' || (!reviewedAll && scopedIds.length > 0) ? 'ITEM_DRAFT' : 'GROUP_CONFIRMED';
      if (input.confirmation === 'GROUP_CONFIRMED' && confirmation === 'ITEM_DRAFT') {
        throw new AppError('VALIDATION_ERROR', `Review every ${scopeDef.label} case before confirming the whole list (${reviewed.size}/${scopedIds.length} reviewed).`, {
          retryable: false,
          nextAction: 'Open the scoped list, review each case, then confirm.',
        });
      }
      // Item drafts merge with earlier drafts so one click on a single issue never erases another case.
      const prior = (await store.listResponses(tenantKey, config.id, input.periodKey)).filter(
        (r) => r.scope === input.scope && (r.obligationId ?? '*') === (input.obligationId ?? '*'),
      );
      const latestPrior = prior[prior.length - 1];
      let subjectIds = input.kind === 'ITEMS' ? [...new Set(input.subjectIds)].sort() : [];
      let reviewedIds = [...reviewed].filter((id) => scopedIds.includes(id));
      if (confirmation === 'ITEM_DRAFT' && latestPrior?.confirmation === 'ITEM_DRAFT') {
        // Drafts accumulate: a click on one case updates only that case and never erases another.
        const touched = new Set([...reviewed, ...subjectIds]);
        const kept = latestPrior.subjectIds.filter((id) => !touched.has(id));
        subjectIds = [...new Set([...kept, ...subjectIds])].sort();
        reviewedIds = [...new Set([...latestPrior.reviewedSubjectIds, ...reviewedIds, ...subjectIds])].filter((id) => scopedIds.includes(id));
      } else if (confirmation === 'ITEM_DRAFT') {
        reviewedIds = [...new Set([...reviewedIds, ...subjectIds])];
      }
      const response: TargetedResponse = {
        id: `resp-${input.periodKey}-${input.scope}-${makeOpaqueId('r').slice(2, 10)}`,
        periodKey: input.periodKey,
        scope: input.scope,
        obligationId: input.obligationId,
        expectedRespondent: scopeDef.ownerId ?? actorId,
        submittedBy: actorId,
        kind: confirmation === 'ITEM_DRAFT' && subjectIds.length > 0 && input.kind !== 'CANNOT_VERIFY' ? 'ITEMS' : input.kind,
        subjectIds,
        coveredFrom: knownPeriod.previousCutoff,
        coveredThrough,
        submittedAt: nowIso,
        sourceEvidenceAt,
        evidencePointer: input.evidencePointer,
        isFixtureDefault: false,
        confirmation,
        reviewedSubjectIds: reviewedIds.sort(),
        supersedesId: latestPrior?.id,
      };
      await store.saveResponse(tenantKey, config.id, response);

      // If CANNOT_VERIFY while trial is active, transition to RECOVERING for that scope!
      let nextHead = head;
      if (trial && input.kind === 'CANNOT_VERIFY' && (head.state === 'ACTIVE' || head.state === 'EVALUATING') && trial.cycleKey === input.periodKey) {
        const rec = this.computeRecoveryForPlan(config, trial.periodWindow, trial.modeByScope, trial.selectedChoices.delivery, nowIso, [input.scope], {
          sourceUnavailable: /log|unavailable|outage/i.test(input.evidencePointer),
          sourceUnavailableReason: input.evidencePointer || undefined,
        });
        const nextControl: TrialControlData = {
          ...trial,
          instructionsValid: false,
          instructionsRevokedScopes: [...new Set([...trial.instructionsRevokedScopes, input.scope])],
          restoredScopes: [...new Set([...trial.restoredScopes, input.scope])],
          recoveryReason: `${scopeDef.label} reported "cannot verify". ${rec.reasons[0] ?? ''}`,
          escalated: rec.escalate,
          escalationReason: rec.escalate ? rec.reasons.join(' ') : undefined,
          instructionAcks: trial.instructionAcks.map((a) => (a.scope === input.scope ? { ...a, revokedAt: nowIso } : a)),
        };
        const cas = await store.casUpdateHead({
          installationId: tenantKey,
          routineId: config.id,
          expectedRevision: input.expectedRevision,
          nextState: 'RECOVERING',
          nextPlanHash: head.planHash,
          nextActiveCycleId: head.activeCycleId,
          nextControlData: nextControl,
          nextExpiresAt: head.expiresAt,
          nextDueAt: head.nextDueAt,
          updatedAt: nowIso,
        });
        if (cas.updated && cas.current) nextHead = cas.current;
      }

      await this.recordAudit(store, tenantKey, config.id, nextHead.revision, actorId, 'SUBMIT_CHECK', input.scope, `Kind: ${input.kind}`, [digestCanonical(response.subjectIds)], 'OK', `Submitted ${input.kind} for ${input.scope} (${input.periodKey})`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: nextHead, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async evaluateNow(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const body = raw as { reviewId: string; mode?: EnvironmentMode; expectedRevision: number; commandId: string; sampleActorId?: string };
      const actorId = resolveEffectiveActor(ctx, preMode, body.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, preMode, body.reviewId, actorId);
      requireCoordinatorOrBackup(config, actorId);
      const trial = head.controlData;
      if (!trial || (head.state !== 'ACTIVE' && head.state !== 'EVALUATING')) {
        throw new AppError('INVALID_TRANSITION', `Cannot evaluate trial in state ${head.state}.`, { retryable: false });
      }
      const nextControl: TrialControlData = {
        ...trial,
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, body.commandId),
      };
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: body.expectedRevision,
        nextState: 'EVALUATING',
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  /**
   * Builds the exact follow-up payloads for a cycle and a set of cases. Used for both preview and
   * commit so a commit can only dispatch what was previewed (same actor, revision, plan, cases, payload).
   */
  private async cycleCases(store:TrialStore,tenant:string,config:RoutineConfig,trial:TrialControlData|null,now:string) {
    if(!trial || !trial.instructionsValid || Date.parse(now)<Date.parse(trial.periodWindow.cutoff))
      throw new AppError('APPROVAL_BLOCKED','Wait for the cutoff and verify this cycle first.',{retryable:false});
    const snapshot=(await store.listSnapshots(tenant,config.id))[0];
    if(!snapshot || !currentEvidence(snapshot,now) || Date.parse(snapshot.createdAt)<Date.parse(trial.periodWindow.cutoff))
      throw new AppError('PARTIAL_SOURCE','Capture this occurrence through cutoff first.',{retryable:false});
    const responses=(await store.listResponses(tenant,config.id)).filter(r=>r.submittedAt && Date.parse(r.submittedAt)<=Date.parse(now));
    const policy=replayPolicy({config,baseline:snapshot.baseline,events:snapshot.events,periods:snapshot.periods,periodSpecs:snapshot.periodSpecs,responses});
    const match=policy?.replay.periods.find(p=>p.periodKey===trial.cycleKey);
    if(!match?.evidenceComplete || !match.coverageSatisfied || match.planKey!==trial.planKey)
      throw new AppError('APPROVAL_BLOCKED','Resolve incomplete evidence for this occurrence first.',{retryable:false});
    return {match, snapshot, replay:policy!.replay};
  }

  private async checkSelection(store:TrialStore,tenant:string,config:RoutineConfig,trial:TrialControlData|null,now:string,cycle:string,obligation:string,ids:string[]) {
    const {match:{predictedByObligation:cases}}=await this.cycleCases(store,tenant,config,trial,now);
    if(cycle!==trial?.cycleKey || !ids.length || ids.some(id=>!cases[obligation]?.includes(id)))
      throw new AppError('PREVIEW_STALE','Select only verified cases for this occurrence and action.',{retryable:false});
  }

  private buildFollowUpPreview(params: {
    tenantKey: string;
    config: RoutineConfig;
    head: RoutineHeadRow;
    actorId: string;
    cycleKey: string;
    obligationId: string;
    subjectIds: string[];
    assigneeBySubject?: Record<string, string>;
    mode: EnvironmentMode;
    nowIso: string;
    existing: Map<string, ActionIntent>;
  }): { previews: ActionPreviewItem[]; intents: ActionIntent[]; previewId: string } {
    const { tenantKey, config, head, cycleKey, obligationId, mode } = params;
    const projectKey = config.targetProjectKey ?? config.sourceProjectKeys[0] ?? 'PROJ';
    const issueTypeId = config.targetIssueTypeId ?? '10001';
    const defaultAssignee = config.participants.find((p) => p.roles.includes('RECIPIENT'))?.actorId ?? config.coordinatorId;
    const targetDisclosure = 'SHARED_SUMMARY' as const;
    const previews: ActionPreviewItem[] = [];
    const intents: ActionIntent[] = [];
    const ob = config.obligations.find((o) => o.id === obligationId);
    if (!ob) throw new AppError('NOT_FOUND', `Obligation ${obligationId} not found.`, { retryable: false });

    for (const sid of [...new Set(params.subjectIds)].sort()) {
      const subj = config.subjects.find((x) => x.id === sid);
      if (!subj) throw new AppError('NOT_FOUND', 'A selected case is not part of this review.', { retryable: false });
      const eff = buildEffectKey({
        installationId: tenantKey,
        routineId: config.id,
        cycleKey,
        operation: 'CREATE_FOLLOW_UP',
        obligationId,
        subjectOrScope: sid,
      });
      const existing = params.existing.get(eff);
      const assigneeId = params.assigneeBySubject?.[sid] ?? existing?.assigneeId ?? defaultAssignee;
      if (!config.participants.some((p) => p.actorId === assigneeId)) {
        throw new AppError('VALIDATION_ERROR', 'The selected assignee is not a participant in this review.', { retryable: false });
      }
      const assignee = config.participants.find((p) => p.actorId === assigneeId);
      const rule = config.sourceRules.find((r) => r.scope === subj.scope && r.isPrivateSource);
      const sourceDisc = rule ? ('SCOPE_ONLY' as const) : ('SHARED_SUMMARY' as const);
      const common = strictestDisclosure([sourceDisc, targetDisclosure]);
      const broader = isAudienceBroaderThanSource(sourceDisc, 'PUBLIC_PROJECT');
      const summary = broader
        ? `[SUBTRACT] Follow-up review: ${subj.permittedReference} (${cycleKey})`
        : `[SUBTRACT] Follow-up: ${subj.label} (${subj.permittedReference})`;
      const description = `${ob.label} for ${subj.permittedReference} in cycle ${cycleKey}. No private account notes are included. Contacting the customer is a separate human step; SUBTRACT never contacts customers. Open the review in SUBTRACT to see why this case needs action.`;
      const dueDate = head.controlData?.periodWindow.localDate ?? params.nowIso.slice(0, 10);
      const marker = buildCorrelationMarker(config.correlationLabelPrefix, eff);
      const linkToIssueId = isSampleIdentifier(subj.id) || mode === 'SAMPLE' ? undefined : subj.id;
      previews.push({
        actionId: buildActionId(eff),
        effectKey: eff,
        kind: 'CREATE_FOLLOW_UP',
        projectKey,
        issueTypeId,
        summary,
        description,
        assigneeId,
        assigneeName: assignee?.displayName ?? assigneeId,
        audience: [projectKey],
        disclosureLevel: common,
        dueDate,
        correlationMarker: marker,
        alreadyExists: Boolean(existing?.externalIssueId),
        existingIssueKey: existing?.externalIssueKey,
        subjectId: sid,
        scope: subj.scope,
        warnings: [
          ...(broader ? ['A neutral title is used because the target project audience may be broader than the source scope.'] : []),
          ...(linkToIssueId ? [`Will link to ${subj.permittedReference}.`] : []),
          'Customer contact is never automatic; the assignee acknowledges and confirms contact separately.',
        ],
      });
      intents.push(
        existing ?? {
          actionId: buildActionId(eff),
          effectKey: eff,
          kind: 'CREATE_FOLLOW_UP',
          obligationId,
          subjectId: subj.id,
          scope: subj.scope,
          projectKey,
          issueTypeId,
          summary,
          description,
          assigneeId,
          dueDate,
          correlationMarker: marker,
          disclosureLevel: common,
          linkToIssueId,
          status: 'PENDING',
          attempts: 0,
          candidateMatches: [],
        },
      );
    }
    const previewId = digestCanonical({
      actor: params.actorId,
      tenant: tenantKey,
      routine: config.id,
      revision: head.revision,
      cycleKey,
      planHash: head.controlData?.planHash ?? head.planHash,
      items: intents, expirySlot: Math.floor(Date.parse(params.nowIso)/600000),
    }).slice(0, 40);
    return { previews, intents, previewId };
  }

  async previewActions(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(PreviewActionsInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const participant = requireParticipant(config, actorId);
      if (!hasRole(participant, 'COORDINATOR', 'RECIPIENT')) {
        throw new AppError('ACCESS_REQUIRED', 'Only a coordinator or approved recipient can preview follow-up actions.', { retryable: false });
      }
      if(input.mode==='LIVE') await this.checkSelection(store,tenantKey,config,head.controlData,nowIso,input.cycleKey,input.obligationId,input.subjectIds);
      const existing = new Map((await store.listActions(tenantKey, config.id, input.cycleKey)).map((a) => [a.effectKey, a]));
      const built = this.buildFollowUpPreview({
        tenantKey, config, head, actorId, cycleKey: input.cycleKey, obligationId: input.obligationId,
        subjectIds: input.subjectIds, assigneeBySubject: input.assigneeBySubject, mode: input.mode, nowIso, existing,
      });
      return {
        data: { previews: built.previews, previewId: built.previewId, revision: head.revision },
        meta: { revision: head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: ['commitActions'], correlationId, now: nowIso, schemaReady: true },
      };
    });
  }

  async commitActions(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(CommitActionsInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const participant = requireParticipant(config, actorId);
      if (!hasRole(participant, 'COORDINATOR', 'RECIPIENT')) {
        throw new AppError('ACCESS_REQUIRED', 'Only an approved reviewer can create follow-up work.', { retryable: false });
      }
      const trial = head.controlData;
      if (!trial || (head.state !== 'EVALUATING' && head.state !== 'ACTIVE' && head.state !== 'REVIEWING_OUTCOME' && head.state !== 'RECOVERING' && head.state !== 'EXPIRED')) {
        throw new AppError('INVALID_TRANSITION', `Cannot commit follow-up actions in state ${head.state}.`, { retryable: false });
      }
      if (trial.planHash !== input.planHash) {
        throw new AppError('PLAN_HASH_MISMATCH', 'Plan hash mismatch; reload before committing follow-ups.', { retryable: false });
      }
      if (trial.cycleKey !== input.cycleKey) {
        throw new AppError('PREVIEW_STALE', 'The preview was for a different cycle. Preview again.', { retryable: false });
      }
      if (trial.acceptedCommandIds.includes(input.commandId)) {
        const view = await this.assembleReviewView({ ctx, store, tenantKey, head, config, actorId, nowIso });
        return { data: view, meta: this.buildMeta(view, correlationId) };
      }

      if(input.expectedRevision!==head.revision || input.previewRevision!==head.revision) throw new AppError('PREVIEW_STALE','Preview this revision before creating tasks.',{retryable:false});
      // Recompute the exact preview server-side; reject stale, missing, expanded or altered selections.
      const effectKeys = [...new Set(input.effectKeys)];
      const groups = new Map<string, string[]>();
      for (const effKey of effectKeys) {
        const parts = effKey.split('|');
        if (parts[0] !== tenantKey || parts[1] !== config.id || parts[2] !== trial.cycleKey || parts[3] !== 'CREATE_FOLLOW_UP') {
          throw new AppError('VALIDATION_ERROR', 'A selected follow-up does not belong to this review cycle.', { retryable: false });
        }
        const ob = parts[4] ?? 'none';
        groups.set(ob, [...(groups.get(ob) ?? []), parts[5] ?? '']);
      }
      if (groups.size !== 1) {
        throw new AppError('VALIDATION_ERROR', 'Commit one obligation at a time, exactly as previewed.', { retryable: false });
      }
      const [[obligationId, subjectIds]] = [...groups.entries()] as [[string, string[]]];
      if(input.mode==='LIVE') await this.checkSelection(store,tenantKey,config,trial,nowIso,input.cycleKey,obligationId,subjectIds);
      const existing = new Map((await store.listActions(tenantKey, config.id, trial.cycleKey)).map((a) => [a.effectKey, a]));
      const built = this.buildFollowUpPreview({
        tenantKey, config, head, actorId, cycleKey: trial.cycleKey, obligationId,
        subjectIds, assigneeBySubject: input.assigneeBySubject, mode: input.mode, nowIso, existing,
      });
      if (input.previewId && input.previewId !== built.previewId) {
        throw new AppError('PREVIEW_STALE', 'Something changed since the preview (assignee, wording, cases or revision). Review the new preview before creating work.', {
          retryable: false,
          nextAction: 'Preview again and confirm the exact items.',
        });
      }
      if (input.mode === 'LIVE' && !input.previewId) {
        throw new AppError('PREVIEW_REQUIRED', 'Preview the exact follow-ups before creating Jira work.', { retryable: false });
      }

      const workSource = await this.getWorkSource(ctx, input.mode);
      const writer = await this.getWorkWriter(ctx, input.mode);
      for (const intent of built.intents) {
        await this.dispatchAndVerifyIntent({
          store, tenantKey, routineId: config.id, cycleKey: trial.cycleKey,
          intent: { ...intent, previewId: built.previewId }, writer, workSource, actorId, nowIso,
        });
      }
      const merged = await this.mergeStoredActions({
        store,
        tenantKey,
        routineId: config.id,
        effectKeys,
        expectedRevision: input.expectedRevision,
        expectedPlanHash: input.planHash,
        commandId: input.commandId,
        nextState: (cur) => (cur.state === 'EVALUATING' || cur.state === 'ACTIVE' ? 'REVIEWING_OUTCOME' : cur.state),
        allowedStates: ['EVALUATING', 'ACTIVE', 'REVIEWING_OUTCOME', 'RECOVERING', 'EXPIRED'],
        nowIso,
      });
      await this.recordAudit(store, tenantKey, config.id, merged.revision, actorId, 'COMMIT_ACTIONS', trial.cycleKey, `Committed ${effectKeys.length} follow-up(s)`, [input.planHash, built.previewId], 'OK', 'Created/verified follow-ups', correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: merged, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async acknowledge(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(AcknowledgeActionInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const participant = requireParticipant(config, actorId);
      const trial = head.controlData;
      if (!trial) throw new AppError('NOT_FOUND', 'No active trial.', { retryable: false });

      const idx = trial.actionIntents.findIndex((a) => a.actionId === input.actionId);
      if (idx === -1) throw new AppError('NOT_FOUND', 'Action not found.', { retryable: false });
      const action = trial.actionIntents[idx]!;
      if (action.assigneeId && action.assigneeId !== actorId && !hasRole(participant, 'COORDINATOR')) {
        throw new AppError('ACCESS_REQUIRED', 'Only the assigned recipient (or coordinator) can acknowledge this follow-up.', { retryable: false });
      }
      const updated: ActionIntent = {
        ...action,
        acknowledgedBy: action.acknowledgedBy ?? actorId,
        acknowledgedAt: action.acknowledgedAt ?? nowIso,
        contactedAt: input.markContacted ? nowIso : action.contactedAt,
      };
      await store.upsertAction(tenantKey, config.id, trial.cycleKey, updated, nowIso);
      const nextIntents = trial.actionIntents.map((a, i) => (i === idx ? updated : a));
      const nextControl: TrialControlData = {
        ...trial,
        actionIntents: nextIntents,
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, input.commandId),
      };
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState: head.state,
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async flagMissingUse(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(FlagMissingUseInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireParticipant(config, actorId);
      const trial = head.controlData;
      if (!trial) throw new AppError('NOT_FOUND', 'No active trial to flag.', { retryable: false });
      const nextControl: TrialControlData = {
        ...trial,
        instructionsValid: false,
        flaggedConcerns: [...trial.flaggedConcerns, { id: makeOpaqueId('flag'), actorId, scope: input.scope, message: input.message, raisedAt: nowIso }],
        recoveryReason: `Missing use flagged: ${input.message}`,
      };
      const nextState: TrialState = head.state === 'ACTIVE' ? 'RECOVERING' : 'NEEDS_REVIEW';
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState,
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async withdraw(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(WithdrawInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const trial = head.controlData;
      if (!trial) throw new AppError('NOT_FOUND', 'No active trial.', { retryable: false });

      const idx = trial.signatures.findIndex(
        (s) => s.requiredActorId === actorId && s.role === input.role && (!input.scope || s.scope === input.scope),
      );
      if (idx === -1) {
        throw new AppError('ACCESS_REQUIRED', 'You can only withdraw your own assigned approval.', { retryable: false });
      }
      const nextSigs = trial.signatures.map((s, i) =>
        i === idx ? { ...s, withdrawnAt: nowIso, withdrawalReason: input.reason } : s,
      );
      const nextState: TrialState = ['ACTIVE', 'EVALUATING', 'STAGING'].includes(head.state) ? 'RECOVERING' : 'NEEDS_REVIEW';
      const nextControl: TrialControlData = {
        ...trial,
        signatures: nextSigs,
        instructionsValid: false,
        instructionsRevokedScopes: [...config.scopes.map((s) => s.id)],
        recoveryReason: `Approval withdrawn by ${input.role}: ${input.reason}`,
        instructionAcks: trial.instructionAcks.map((a) => ({ ...a, revokedAt: a.revokedAt ?? nowIso })),
      };
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState,
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });
      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'WITHDRAW', input.role, input.reason, [trial.planHash], 'OK', `Withdrew approval; state -> ${nextState}`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async restore(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(RestoreInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireCoordinatorOrBackup(config, actorId);
      const trial = head.controlData;
      if (!trial) throw new AppError('NOT_FOUND', 'No trial to restore.', { retryable: false });

      // A failed shared dependency revokes every group that relied on it; a local failure keeps independent groups.
      const failedStepIds = [...new Set([...trial.failedStepIds, ...(input.failedStepIds ?? [])])];
      for (const sid of input.failedStepIds ?? []) {
        if (!config.steps.some((st) => st.id === sid)) throw new AppError('NOT_FOUND', 'Unknown step reported as failed.', { retryable: false });
      }
      const sharedAffected = [...scopesAffectedByFailedSteps(config, { ...trial, failedStepIds })];
      const explicit = input.scopes ?? [];
      for (const sc of explicit) {
        if (!config.scopes.some((x) => x.id === sc)) throw new AppError('NOT_FOUND', 'Unknown group.', { retryable: false });
      }
      const targetScopes =
        explicit.length > 0 || sharedAffected.length > 0
          ? [...new Set([...explicit, ...sharedAffected])]
          : config.scopes.map((s) => s.id);
      const isFullRestore = targetScopes.length >= config.scopes.length;
      const rec = this.computeRecoveryForPlan(config, trial.periodWindow, trial.modeByScope, trial.selectedChoices.delivery, nowIso, targetScopes);

      // Revoke app instructions first (§11). Never reverse workflow transitions unless explicitly enabled & state unchanged!
      const transitionWarnings: string[] = [];
      if (input.reverseTransitions && config.allowWorkflowTransitions && input.mode === 'LIVE') {
        const workSource = await this.getWorkSource(ctx, input.mode);
        const writer = await this.getWorkWriter(ctx, input.mode);
        for (const act of trial.actionIntents) {
          if (act.kind !== 'HOLD_INSTRUCTION' || !act.externalIssueId || !act.priorWorkflowState) continue;
          const fresh = await workSource.getIssue({ actorId, issueIdOrKey: act.externalIssueId });
          if (!fresh || fresh.status === 'Done' || fresh.status === 'Closed' || fresh.status !== 'On Hold') {
            transitionWarnings.push(`Preserved manually edited/completed issue ${act.externalIssueKey ?? act.externalIssueId}.`);
            continue;
          }
          const transitions = await workSource.getTransitions({ actorId, issueId: fresh.id });
          const rev = transitions.find((t) => t.toStatus === act.priorWorkflowState);
          if (rev) {
            await writer.transitionIssue({ actorId, issueId: fresh.id, transitionId: rev.id });
          } else {
            transitionWarnings.push(`No reverse transition available for ${fresh.key}.`);
          }
        }
      }

      const nextRevoked = [...new Set([...trial.instructionsRevokedScopes, ...targetScopes])];
      const nextRestored = [...new Set([...trial.restoredScopes, ...targetScopes])];
      const nextState: TrialState = isFullRestore ? 'RESTORED' : 'RECOVERING';
      const nextControl: TrialControlData = {
        ...trial,
        instructionsValid: !isFullRestore && nextRevoked.length < config.scopes.length,
        instructionsRevokedScopes: nextRevoked,
        restoredScopes: nextRestored,
        failedStepIds,
        recoveryLog: [
          ...trial.recoveryLog,
          ...targetScopes
            .filter((sc) => !trial.restoredScopes.includes(sc))
            .map((sc) => ({ scope: sc, fact: 'INSTRUCTION_REVOKED' as const, at: nowIso, by: actorId, reason: input.reason.slice(0, 500) })),
        ],
        recoveryReason: `${input.reason}${transitionWarnings.length ? ` (${transitionWarnings.join(' ')})` : ''}`,
        escalated: rec.escalate,
        escalationReason: rec.escalate ? rec.reasons.join(' ') : undefined,
        disposition: isFullRestore ? 'RESTORED' : trial.disposition,
        closedAt: isFullRestore ? nowIso : undefined,
        instructionAcks: trial.instructionAcks.map((a) =>
          a.scope && targetScopes.includes(a.scope)
            ? { ...a, revokedAt: a.revokedAt ?? nowIso, mode: 'FULL' as const }
            : a,
        ),
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, input.commandId),
      };

      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState,
        nextPlanHash: head.planHash,
        nextActiveCycleId: isFullRestore ? null : head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: isFullRestore ? null : head.expiresAt,
        nextDueAt: isFullRestore ? null : head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });

      if (isFullRestore) {
        await store.saveCycleRecord({
          installationId: tenantKey,
          routineId: config.id,
          cycleKey: trial.cycleKey,
          revision: cas.current.revision,
          planHash: trial.planHash,
          disposition: 'RESTORED',
          controlData: nextControl,
          recordedAt: nowIso,
        });
      }

      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'RESTORE', targetScopes.join(','), input.reason, [trial.planHash], 'OK', `Restored ${isFullRestore ? 'all scopes' : targetScopes.join(', ')}`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async reconcileAction(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ReconcileActionInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireCoordinatorOrBackup(config, actorId);
      const trial = head.controlData;
      if (!trial) throw new AppError('NOT_FOUND', 'No active trial.', { retryable: false });

      const idx = trial.actionIntents.findIndex((a) => a.actionId === input.actionId);
      if (idx === -1) throw new AppError('NOT_FOUND', 'Action record not found.', { retryable: false });
      const action = trial.actionIntents[idx]!;
      const workSource = await this.getWorkSource(ctx, input.mode);

      let updated = { ...action };
      if (input.manualIssueKey) {
        const issue = await workSource.getIssue({ actorId, issueIdOrKey: input.manualIssueKey });
        if (!issue) {
          throw new AppError('NOT_FOUND', `Issue ${input.manualIssueKey} could not be read back for verification.`, { retryable: true });
        }
        updated = { ...action, status: 'VERIFIED', externalIssueId: issue.id, externalIssueKey: issue.key, verifiedAt: nowIso, errorCode: undefined, errorMessage: undefined, candidateMatches: [] };
      } else if (input.confirmFailed) {
        updated = { ...action, status: 'FAILED', errorMessage: 'Operator confirmed prior write failed; safe to re-dispatch.' };
      } else {
        // Search by opaque correlation marker (§10). NEVER issue a second create just because search is empty!
        const matches = await workSource.searchByCorrelationMarker({
          actorId,
          projectKey: action.projectKey,
          marker: action.correlationMarker,
        });
        if (matches.length === 1) {
          const m = matches[0]!;
          updated = { ...action, status: 'VERIFIED', externalIssueId: m.id, externalIssueKey: m.key, verifiedAt: nowIso, errorCode: undefined, errorMessage: undefined, candidateMatches: [] };
        } else if (matches.length > 1) {
          updated = {
            ...action,
            status: 'UNCERTAIN',
            candidateMatches: matches.map((m) => ({ id: m.id, key: m.key, summary: m.summary })),
            errorCode: 'WRITE_UNCERTAIN',
            errorMessage: `Multiple matching issues (${matches.map((m) => m.key).join(', ')}) found; select one manually.`,
          };
        } else {
          updated = {
            ...action,
            status: 'UNCERTAIN',
            errorCode: 'WRITE_UNCERTAIN',
            errorMessage: 'No issue matched the correlation marker yet (search indexing can lag). Wait and reconcile again, or link manually — never auto-duplicate.',
          };
        }
      }

      await store.upsertAction(tenantKey, config.id, trial.cycleKey, updated, nowIso);
      const nextIntents = trial.actionIntents.map((a, i) => (i === idx ? updated : a));
      const nextControl: TrialControlData = {
        ...trial,
        actionIntents: nextIntents,
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, input.commandId),
      };
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState: head.state,
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async closeTrial(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(CloseTrialInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireCoordinator(config, actorId);
      const trial = head.controlData;
      if (!trial) throw new AppError('NOT_FOUND', 'No active trial to close.', { retryable: false });
      if (trial.closedAt || (input.disposition==='COMPLETED' && (!['EVALUATING','REVIEWING_OUTCOME'].includes(head.state) ||
        !trial.instructionsValid || trial.restoredScopes.length || trial.failedStepIds.length || trial.flaggedConcerns.length ||
        Date.parse(nowIso)<Date.parse(trial.periodWindow.cutoff) ||
        trial.actionIntents.some(a=>a.status!=='VERIFIED' || (a.kind==='CREATE_FOLLOW_UP' && !a.acknowledgedAt)))))
        throw new AppError('INVALID_TRANSITION','Only an executed, evaluated cycle with reconciled actions can be completed.',{retryable:false});

      if(input.mode==='LIVE' && input.disposition==='COMPLETED'){
        const {match,snapshot,replay}=await this.cycleCases(store,tenantKey,config,trial,nowIso);
        const cases=match.predictedByObligation;
        const signed=trial.parallelRunId && await store.getRun(tenantKey,trial.parallelRunId);
        if(!signed || signed.routineId!==config.id || signed.policyHash!==digestCanonical(config) ||
          !await authorityCurrent(store,tenantKey,config,trial,nowIso,ENGINE_VERSION))
          throw new AppError('APPROVAL_BLOCKED','The signed plan is no longer current.',{retryable:false});
        const actions=await store.listActions(tenantKey,config.id,trial.cycleKey);
        for(const [obligation,ids] of Object.entries(cases)){
          if(ids.some(id=>!actions.some(a=>a.kind==='CREATE_FOLLOW_UP' && a.obligationId===obligation && a.subjectId===id && a.status==='VERIFIED' && a.acknowledgedAt)))
            throw new AppError('APPROVAL_BLOCKED','Assign and acknowledge every required follow-up before completing this cycle.',{retryable:false});
        }
        // Freeze this occurrence separately. A closing study can never authorize a later trial.
        const runId=makeOpaqueId('outcome');
        const predictionDigest=digestCanonical([match]);
        const outcome:RunRecord={
          runId, installationId:tenantKey, routineId:config.id, routineVersion:config.version,
          snapshotDigest:snapshot.digest, engineVersion:ENGINE_VERSION, policyHash:digestCanonical(config),
          planKey:trial.planKey,planHash:trial.planHash,planResult:signed.planResult,proofStatus:signed.proofStatus,
          frozen:true,hypothetical:false,createdBy:actorId,createdAt:nowIso,predictionDigest,
          population:Object.fromEntries(snapshot.periodSpecs.filter(p=>p.key===trial.cycleKey).map(p=>[p.key,p.frozenPopulation])),
          replayResult:{...replay,periods:[match],predictionDigest,allEvidenceComplete:true},
        };
        await store.saveRun(outcome);
        trial.evaluationRunId=runId;
        trial.confirmedCaseIds=cases;
        trial.actionIntents=actions;
      }
      const nextState: TrialState =
        input.disposition === 'RESTORED' ? 'RESTORED' : input.disposition === 'EXPIRED' ? 'EXPIRED' : 'CLOSED';
      const nextControl: TrialControlData = {
        ...trial,
        instructionsValid: false, // Original instructions always apply next cycle (no silent renewal!).
        disposition: input.disposition,
        closedAt: nowIso,
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, input.commandId),
      };
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState,
        nextPlanHash: head.planHash,
        nextActiveCycleId: null,
        nextControlData: nextControl,
        nextExpiresAt: null,
        nextDueAt: null,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });

      await store.saveCycleRecord({
        installationId: tenantKey,
        routineId: config.id,
        cycleKey: trial.cycleKey,
        revision: cas.current.revision,
        planHash: trial.planHash,
        disposition: input.disposition,
        controlData: nextControl,
        recordedAt: nowIso,
      });
      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'CLOSE_TRIAL', trial.cycleKey, input.summary || input.disposition, [trial.planHash], 'OK', `Closed trial ${trial.cycleKey} (${input.disposition})`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async recordEffort(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(RecordEffortInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireParticipant(loaded.config, actorId);

      if (/^jira-worklog:/i.test(input.sourceKey.trim())) throw new AppError('VALIDATION_ERROR', 'Jira worklog identifiers are reserved for imports.', {retryable:false});
      const entry: EffortEntry = {
        id: makeOpaqueId('eff'),
        routineId: loaded.config.id,
        cycleKey: input.cycleKey,
        sourceKey: input.sourceKey,
        actorId,
        role: input.role,
        scope: input.scope,
        phase: input.phase,
        category: input.category,
        minutes: input.minutes,
        // Only the authenticated Jira adapter can assign VERIFIED_WORKLOG; a person's entry is a self-report.
        evidenceQuality: input.evidenceQuality === 'VERIFIED_WORKLOG' ? 'SELF_REPORTED' : input.evidenceQuality,
        note: input.note,
        recordedAt: loaded.nowIso,
      };
      const inserted = await loaded.store.saveEffortEntry(loaded.tenantKey, entry);
      if (inserted) {
        await this.recordAudit(loaded.store, loaded.tenantKey, loaded.config.id, loaded.head.revision, actorId, 'RECORD_EFFORT', input.cycleKey, `${input.phase} (${input.category})`, [], 'OK', `Recorded ${input.minutes} min`, correlationId, loaded.nowIso);
      }
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId });
      return { data: { view, deduplicated: !inserted }, meta: this.buildMeta(view, correlationId) };
    });
  }

  async resetSample(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'SAMPLE', async (correlationId) => {
      const input = this.parseOrThrow(ResetSampleInputSchema, raw ?? {});
      const { store, tenantKey } = this.resolveStore(ctx, 'SAMPLE');
      const defaultNow = input.scenarioKey === 'hr' ? DEFAULT_HR_SAMPLE_NOW_ISO : DEFAULT_SAMPLE_NOW_ISO;
      const clock = new SampleVirtualClock(defaultNow);
      this.sampleClocks.set(tenantKey, clock);
      this.sampleWriters.delete(tenantKey);
      const reviewId = await resetSampleWorkspace({
        store,
        namespace: tenantKey,
        scenarioKey: input.scenarioKey,
        nowIso: clock.now(),
      });
      const actorId = input.scenarioKey === 'hr' ? 'sample:hr:coord' : 'sample:actor:coord-ops';
      const loaded = await this.loadRoutine(ctx, 'SAMPLE', reviewId, actorId);
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async advanceSampleClock(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'SAMPLE', async (correlationId) => {
      const input = this.parseOrThrow(SampleClockInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, 'SAMPLE', (raw as { sampleActorId?: string }).sampleActorId);
      const clock = this.resolveClock(ctx, 'SAMPLE') as SampleVirtualClock;
      if (input.setIso) clock.setIso(input.setIso);
      if (typeof input.advanceMinutes === 'number') clock.advanceMinutes(input.advanceMinutes);
      const loaded = await this.loadRoutine(ctx, 'SAMPLE', input.reviewId, actorId);
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  async purgeReview(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(PurgeReviewInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode);
      const { store, tenantKey, config, nowIso } = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireCoordinator(config, actorId);
      if (input.confirmTitle.trim() !== config.title.trim()) {
        throw new AppError('VALIDATION_ERROR', 'Confirmation title does not match the routine title.', { retryable: false });
      }
      const head = await store.getHead(tenantKey, config.id);
      if (head && ['ACTIVE', 'EVALUATING', 'STAGING', 'RECOVERING', 'REVIEWING_OUTCOME', 'AWAITING_APPROVAL', 'PARALLEL'].includes(head.state)) {
        throw new AppError('RETENTION_BLOCKED', 'Resolve the current cycle first: restore original work or close the cycle, then purge.', { retryable: false, nextAction: 'Restore or close the cycle.' });
      }
      await Ext.purgeRoutineData(store, tenantKey, config.id, actorId, nowIso);
      return {
        data: { purged: true, reviewId: config.id },
        meta: { revision: 0, mode: input.mode, evidenceStatus: 'PENDING', nextActions: ['listRoutines'], correlationId, now: nowIso, schemaReady: true },
      };
    });
  }

  async rovoPriceRequest(ctx: TrustedContext, raw: unknown) {
    const isSample = ctx.environment === 'SAMPLE' || isSampleIdentifier((raw as { reviewId?: string } | null)?.reviewId);
    return this.wrap(ctx, ctx.environment, async (correlationId) => {
      const scopedCtx =
        isSample && !ctx.isForgeHosted
          ? {
              ...ctx,
              installationId: resolveSampleNamespace(ctx),
              actorId: resolveEffectiveActor(ctx, 'SAMPLE', (raw as { sampleActorId?: string })?.sampleActorId),
              isAuthenticated: true,
            }
          : ctx;
      const data = await handleRovoPriceRequest(this.deps, scopedCtx, raw, { allowSample: !ctx.isForgeHosted && isSample });
      return {
        data,
        meta: { revision: 0, mode: ctx.environment, evidenceStatus: 'COMPLETE', nextActions: [], correlationId, now: this.deps.clock.now(), schemaReady: true },
      };
    });
  }

  async rovoExplainGap(ctx: TrustedContext, raw: unknown) {
    const isSample = ctx.environment === 'SAMPLE' || isSampleIdentifier((raw as { reviewId?: string } | null)?.reviewId);
    return this.wrap(ctx, ctx.environment, async (correlationId) => {
      const scopedCtx =
        isSample && !ctx.isForgeHosted
          ? {
              ...ctx,
              installationId: resolveSampleNamespace(ctx),
              actorId: resolveEffectiveActor(ctx, 'SAMPLE', (raw as { sampleActorId?: string })?.sampleActorId),
              isAuthenticated: true,
            }
          : ctx;
      const data = await handleRovoExplainGap(this.deps, scopedCtx, raw, { allowSample: !ctx.isForgeHosted && isSample });
      return {
        data,
        meta: { revision: 0, mode: ctx.environment, evidenceStatus: 'COMPLETE', nextActions: [], correlationId, now: this.deps.clock.now(), schemaReady: true },
      };
    });
  }

  async checkAutomationMode(ctx: TrustedContext, raw: unknown) {
    const isSample = ctx.environment === 'SAMPLE' && !ctx.isForgeHosted;
    const scopedCtx = isSample ? { ...ctx, installationId: resolveSampleNamespace(ctx), isAuthenticated: true } : ctx;
    const depsWithClock = isSample
      ? { ...this.deps, clock: this.resolveClock(ctx, 'SAMPLE') }
      : this.deps;
    return handleCheckAutomationMode(depsWithClock, scopedCtx, raw, { allowSample: isSample });
  }

  /** Creates a reopenable, immutable occurrence decision record (permission-checked on every read). */
  async createDecisionRecord(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(CreateDecisionRecordInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const participant = requireParticipant(loaded.config, actorId);
      if (input.mode === 'LIVE' && hasRole(participant, 'EVALUATOR')) {
        throw new AppError('ACCESS_REQUIRED', 'Evaluators cannot snapshot predictions before sealing.', { retryable: false });
      }
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId });
      const period = view.periods.find((p) => p.key === input.periodKey || p.localDate === input.periodKey) ?? view.periods.at(-1);
      if (!period) throw new AppError('NOT_FOUND', 'Occurrence not found in this review.', { retryable: false });
      const policyPlan = view.policyPlanByPeriod?.[period.key];
      const chosenPlan =
        input.selectedPlanKind === 'current'
          ? view.planResult.baselinePlan
          : input.selectedPlanKind === 'cheapest'
            ? (view.planResult.bestRejectedShortcut ?? view.planResult.baselinePlan)
            : policyPlan ?? view.planResult.chosenPlan ?? view.planResult.baselinePlan;
      const rec = view.resilienceByPeriod?.[period.key] ?? null;
      const inForce = Object.values(view.instructions);
      const authorizedCount = inForce.filter((i) => i.verified && i.code === 'IN_FORCE').length;
      const recordId = makeOpaqueId('dec');
      const record: DecisionRecordRow = {
        recordId,
        routineId: loaded.config.id,
        periodKey: period.key,
        configVersion: loaded.config.version,
        createdBy: actorId,
        createdAt: loaded.nowIso,
        payload: {
          title: loaded.config.title,
          occurrenceDate: period.localDate,
          isClose: period.isClose,
          zone: loaded.config.zone,
          selectedPlanKind: input.selectedPlanKind,
          planKey: chosenPlan.planKey,
          planMinutes: chosenPlan.recurringMinutes,
          baselineMinutes: view.planResult.baselinePlan.recurringMinutes,
          modeByScope: chosenPlan.modeByScope,
          planHash: 'planHash' in chosenPlan ? chosenPlan.planHash : loaded.head.planHash,
          routinePlanHash: loaded.head.planHash,
          summaryNote: input.summaryNote,
          evidenceStatus: view.latestSnapshotCompleteness,
          unknownAssumptions: view.planResult.unconfirmedAssumptions,
          openQuestionsCount: view.questions.length,
          topQuestion: view.questions[0]?.prompt ?? null,
          resilience: rec
            ? {
                fragile: rec.fragile,
                fallbackTooLate: rec.fallbackTooLate,
                resilienceNote: rec.resilienceNote,
                cheapestResilientMinutes: rec.cheapestResilientMinutes,
                checkGateAt: rec.recoveryTiming.checkGateAt,
                latestFallbackStart: rec.recoveryTiming.latestFallbackStart,
                backupOwnerName: rec.recoveryTiming.backupOwnerName,
              }
            : null,
          owners: loaded.config.scopes.map((s) => ({
            scope: s.id,
            label: s.label,
            ownerName: loaded.config.participants.find((p) => p.actorId === s.ownerId)?.displayName ?? 'Unassigned',
          })),
          authorityAtSnapshot: {
            state: view.state,
            authorizedGroupCount: authorizedCount,
            cycleKey: view.trial?.cycleKey ?? null,
          },
          calendarTotals: {
            originalMinutes: view.calendarPricing.strategies.find((s) => s.strategyId === 'original')?.totalMinutes ?? null,
            manualMinutes: view.calendarPricing.strategies.find((s) => s.strategyId === 'checks-everywhere')?.totalMinutes ?? null,
            targetedMinutes: view.calendarPricing.proposedTotalMinutes,
          },
          environment: view.environment,
        },
      };
      await loaded.store.saveDecisionRecord(loaded.tenantKey, record);
      await this.recordAudit(loaded.store, loaded.tenantKey, loaded.config.id, loaded.head.revision, actorId, 'CREATE_DECISION_RECORD', period.key, input.summaryNote || 'Created reopenable decision record', [loaded.head.planHash], 'OK', `Decision record ${recordId}`, correlationId, loaded.nowIso);
      return { data: { record }, meta: this.buildMeta(view, correlationId) };
    });
  }

  async getDecisionRecord(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(GetDecisionRecordInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const participant = requireParticipant(loaded.config, actorId);
      const record = await loaded.store.getDecisionRecord(loaded.tenantKey, input.recordId);
      if (!record || record.routineId !== loaded.config.id) {
        throw new AppError('NOT_FOUND', 'Decision record not found or inaccessible.', { retryable: false });
      }
      if (input.mode === 'LIVE' && hasRole(participant, 'EVALUATOR')) {
        throw new AppError('ACCESS_REQUIRED', 'Decision records are hidden from evaluators.', { retryable: false });
      }
      const storedActions = loaded.head.controlData
        ? await loaded.store.listActions(loaded.tenantKey, loaded.config.id, loaded.head.controlData.cycleKey)
        : [];
      const currentInstructions = projectInstructionsForActor(
        resolveAllInstructions({ head: loaded.head, config: loaded.config, nowIso: loaded.nowIso, storedActions }),
        participant,
      );
      const activeNowCount = Object.values(currentInstructions).filter((i) => i.verified && i.code === 'IN_FORCE').length;
      const snapshotRoutineHash =
        typeof record.payload.routinePlanHash === 'string'
          ? record.payload.routinePlanHash
          : typeof record.payload.planHash === 'string'
            ? record.payload.planHash
            : '';
      const status =
        (snapshotRoutineHash && snapshotRoutineHash !== loaded.head.planHash) ||
        record.configVersion !== loaded.config.version
          ? 'SUPERSEDED'
          : loaded.head.state === 'EXPIRED'
            ? 'EXPIRED'
            : activeNowCount > 0
              ? 'STILL_IN_FORCE'
              : 'NOT_IN_FORCE';
      const isBroad = hasRole(participant, 'COORDINATOR', 'RECIPIENT', 'FINANCE', 'BACKUP');
      const allowedScopes = isBroad ? null : new Set(participant.scopes);
      const rawModes = (record.payload.modeByScope ?? {}) as Record<string, string>;
      const redactedModes = allowedScopes
        ? Object.fromEntries(Object.entries(rawModes).filter(([sc]) => allowedScopes.has(sc)))
        : rawModes;
      return {
        data: {
          record: {
            ...record,
            payload: { ...record.payload, modeByScope: redactedModes },
          },
          currentAuthority: {
            status,
            state: loaded.head.state,
            currentConfigVersion: loaded.config.version,
            currentPlanHash: loaded.head.planHash,
            authorizedGroupCount: activeNowCount,
            checkedAt: loaded.nowIso,
            note:
              status === 'SUPERSEDED'
                ? 'This older link reflects a previous version of the plan. Current authority differs.'
                : status === 'EXPIRED'
                  ? 'Authority from that cycle has expired; teams are back on the original work.'
                  : status === 'STILL_IN_FORCE'
                    ? 'An authorized reduction is currently in force for this routine.'
                    : 'No reduction is currently authorized; this record is a proposal/historical snapshot.',
          },
        },
        meta: { revision: loaded.head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: ['openReview'], correlationId, now: loaded.nowIso, schemaReady: true },
      };
    });
  }

  async listDecisionRecords(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ListDecisionRecordsInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const participant = requireParticipant(loaded.config, actorId);
      if (input.mode === 'LIVE' && hasRole(participant, 'EVALUATOR')) {
        return { data: { records: [] }, meta: { revision: loaded.head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: [], correlationId, now: loaded.nowIso, schemaReady: true } };
      }
      const records = await loaded.store.listDecisionRecords(loaded.tenantKey, loaded.config.id);
      return {
        data: {
          records: records.map((r) => ({
            recordId: r.recordId,
            periodKey: r.periodKey,
            configVersion: r.configVersion,
            createdAt: r.createdAt,
            createdBy: r.createdBy,
            occurrenceDate: r.payload.occurrenceDate,
            planMinutes: r.payload.planMinutes,
            selectedPlanKind: r.payload.selectedPlanKind,
          })),
        },
        meta: { revision: loaded.head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: [], correlationId, now: loaded.nowIso, schemaReady: true },
      };
    });
  }

  /** Append-only run-specific correction and adjudication log (migration 019). */
  async recordAdjudication(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(RecordAdjudicationInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const participant = requireParticipant(loaded.config, actorId);
      const run = await loaded.store.getRun(loaded.tenantKey, input.runId);
      if (!run || run.routineId !== loaded.config.id) {
        throw new AppError('NOT_FOUND', 'Validation run not found in this review.', { retryable: false });
      }
      if ((input.kind === 'DISCREPANCY_RESOLVED' || input.kind === 'CONFIRM_MISS' || input.kind === 'CONFIRM_EXTRA') && actorId === run.createdBy) {
        throw new AppError('ACCESS_REQUIRED', 'The run author cannot self-adjudicate a discrepancy on their own run. An independent evaluator must record it.', { retryable: false });
      }
      if (!hasRole(participant, 'EVALUATOR', 'COORDINATOR')) {
        throw new AppError('ACCESS_REQUIRED', 'Only an evaluator or coordinator can record an adjudication entry.', { retryable: false });
      }
      const row: AdjudicationRecordRow = {
        adjudicationId: makeOpaqueId('adj'),
        routineId: loaded.config.id,
        runId: input.runId,
        periodKey: input.periodKey,
        obligationId: input.obligationId,
        subjectId: input.subjectId ?? null,
        kind: input.kind,
        authorId: actorId,
        createdAt: loaded.nowIso,
        supersedesId: input.supersedesId ?? null,
        rationale: input.rationale,
        evidenceRef: input.evidenceRef,
      };
      await loaded.store.saveAdjudication(loaded.tenantKey, row);
      await this.recordAudit(loaded.store, loaded.tenantKey, loaded.config.id, loaded.head.revision, actorId, 'RECORD_ADJUDICATION', `${input.runId}:${input.periodKey}`, input.rationale, [], 'OK', `${input.kind} recorded`, correlationId, loaded.nowIso);
      return {
        data: { adjudication: row },
        meta: { revision: loaded.head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: [], correlationId, now: loaded.nowIso, schemaReady: true },
      };
    });
  }

  async listAdjudications(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(ListAdjudicationsInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      requireParticipant(loaded.config, actorId);
      const items = await loaded.store.listAdjudications(loaded.tenantKey, loaded.config.id, input.runId);
      return {
        data: { adjudications: items },
        meta: { revision: loaded.head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: [], correlationId, now: loaded.nowIso, schemaReady: true },
      };
    });
  }

  /** Builds a blank-state unfamiliar routine strictly inside the isolated sample workspace (zero Jira writes). */
  async createSandboxRoutine(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'SAMPLE', async (correlationId) => {
      assertContextMatchesMode(ctx, 'SAMPLE');
      const input = this.parseOrThrow(CustomSandboxRoutineSchema, raw);
      const { store, tenantKey } = this.resolveStore(ctx, 'SAMPLE');
      const routineId = `sample:custom:${makeOpaqueId('rt')}`;
      const bundle = buildSandboxBundle(input, routineId);
      const clock = this.resolveClock(ctx, 'SAMPLE');
      const nowIso = clock.now();
      const latestPeriod = bundle.periods[bundle.periods.length - 1]!;
      const compiled = compile(bundle.config, latestPeriod);
      const planHash = compiled.ok
        ? (choose(compiled.model, { maxAlternatives: 1 }).chosenPlan?.planHash ?? choose(compiled.model, { maxAlternatives: 1 }).baselinePlan.planHash)
        : digestCanonical(bundle.config);

      await store.createRoutine(
        {
          installationId: tenantKey,
          routineId,
          environment: 'SAMPLE',
          revision: 1,
          coordinatorId: bundle.config.coordinatorId,
          activeConfigVersion: 1,
          planHash,
          activeCycleId: null,
          state: 'DRAFT',
          controlData: null,
          expiresAt: null,
          nextDueAt: null,
          anchorKind: 'SAMPLE',
          anchorId: routineId,
          retentionDays: 90,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          installationId: tenantKey,
          routineId,
          versionId: 1,
          configHash: digestCanonical(bundle.config),
          schemaVersion: 1,
          config: bundle.config,
          createdBy: bundle.config.coordinatorId,
          createdAt: nowIso,
          reason: 'Created isolated custom sandbox routine',
        },
      );
      await store.saveSnapshot(tenantKey, {
        snapshotId: `sample:snap:${routineId}`,
        routineId,
        periodKey: latestPeriod.key,
        sourceRevision: 'sandbox-v1',
        accessScope: 'sample-all',
        completeness: 'COMPLETE',
        digest: digestCanonical({ baseline: bundle.baseline, events: bundle.events.map((e) => e.id), periods: bundle.periods.map((p) => p.key) }),
        baseline: bundle.baseline,
        events: bundle.events,
        responses: bundle.responses,
        periods: bundle.periods,
        periodSpecs: bundle.periodSpecs,
        createdAt: nowIso,
      });
      for (const r of bundle.responses) await store.saveResponse(tenantKey, routineId, r);
      const loaded = await this.loadRoutine(ctx, 'SAMPLE', routineId, bundle.config.coordinatorId);
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId: bundle.config.coordinatorId });
      return { data: view, meta: this.buildMeta(view, correlationId) };
    });
  }

  /** Bounded live cold-start preview: inspects exact Jira facts without writes or invented origins. */
  async previewColdStart(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      assertContextMatchesMode(ctx, 'LIVE');
      const input = this.parseOrThrow(PreviewColdStartInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, 'LIVE');
      const perms = await this.deps.workSource.checkPermissions({ actorId, projectKeys: input.projectKeys, permissions: ['BROWSE_PROJECTS'] });
      if (perms.denied.length > 0) {
        throw new AppError('ACCESS_REQUIRED', `Missing Jira permission(s): ${perms.denied.join(', ')}.`, { retryable: false });
      }
      const page = await this.deps.workSource.searchIssuesPage({
        actorId,
        projectKeys: input.projectKeys,
        explicitIssueIds: input.explicitIssueIds,
        fields: [input.groupFieldId, input.dateFieldId, input.statusFieldId],
        nextPageToken: null,
        maxResults: input.maxResults,
      });
      const visible = page.issues.filter((i) => !i.restricted && !(i.labels ?? []).includes('subtract-managed'));
      const restrictedCount = page.issues.filter((i) => i.restricted).length;
      const groups = new Map<string, number>();
      for (const iss of visible) {
        const rawGroup = iss.fields[input.groupFieldId];
        const names = rawGroup ? rawGroup.split('|').map((v) => v.trim()).filter(Boolean) : ['Unassigned'];
        for (const n of names) groups.set(n, (groups.get(n) ?? 0) + 1);
      }
      const groupList = [...groups.entries()].sort((a, b) => b[1] - a[1]);
      // Provisional comparison keeps every origin strictly UNKNOWN (Jira alone cannot prove origin).
      const provSetup = buildSandboxBundle(
        {
          title: 'Provisional Jira cold start',
          description: 'Read-only preview from permitted Jira issues.',
          zone: 'UTC',
          dayOfWeek: 5,
          cutoff: '13:00',
          delivery: '17:00',
          closeRule: 'LAST_OCCURRENCE_OF_MONTH',
          explicitCloseDates: [],
          periodDates: [resolveOccurrenceDate(localDateInZone(this.deps.clock.now(), 'UTC'), 5)],
          outputLabel: 'Weekly summary',
          outputMinutes: 15,
          historyMinutes: 15,
          snapshotMinutes: 10,
          includeCloseControl: false,
          decisionKind: 'DATE_AND_STATUS',
          statusFieldLabel: 'Blocked items',
          dateFieldLabel: 'Promised dates',
          groups: (groupList.length > 0 ? groupList.slice(0, 6) : [['Unassigned', 0] as [string, number]]).map(([label], i) => ({
            id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || `group-${i + 1}`,
            label,
            ownerName: `${label} owner`,
            packMinutes: 60,
            checkMinutes: 15,
            dateOrigin: 'UNKNOWN',
            statusOrigin: 'INDEPENDENT',
            privateDateSource: false,
          })),
          subjects: [],
          events: [],
          replies: [],
          jiraDateDeliverableGroups: [],
        },
        'sample:cold-start-preview',
      );
      const latestPeriod = provSetup.periods[0]!;
      const compiled = compile(provSetup.config, latestPeriod);
      const planRes = compiled.ok ? choose(compiled.model, { maxAlternatives: 1 }) : null;
      const topQuestion = prioritizeQuestions(provSetup.config, latestPeriod)[0] ?? null;
      return {
        data: {
          factsRead: visible.slice(0, 25).map((i) => ({
            id: i.id,
            key: i.key,
            summary: i.summary,
            groupValue: i.fields[input.groupFieldId] ?? 'Unassigned',
            dateValue: i.fields[input.dateFieldId] ?? null,
            statusValue: i.fields[input.statusFieldId] ?? null,
          })),
          totalVisible: visible.length,
          restrictedCount,
          complete: page.isLast || !page.nextPageToken,
          provisional: {
            baselineMinutes: planRes?.baselinePlan.recurringMinutes ?? null,
            smallestKnownMinutes: planRes?.chosenPlan?.recurringMinutes ?? null,
            unknownOriginCount: provSetup.config.sourceRules.filter((r) => r.origin === 'UNKNOWN').length,
            note: 'Origins stay UNKNOWN until each group owner confirms where edits happen. No Jira write occurred.',
          },
          highestValueQuestion: topQuestion
            ? {
                prompt: topQuestion.prompt,
                explanation: topQuestion.explanation,
                branches: topQuestion.branches.map((b) => ({ label: b.answerLabel, minutes: b.minutes, planSummary: b.planSummary })),
              }
            : null,
        },
        meta: { revision: 0, mode: 'LIVE', evidenceStatus: 'INCOMPLETE', nextActions: ['createRoutine'], correlationId, now: this.deps.clock.now(), schemaReady: true },
      };
    });
  }

  /** Isolated sample-only failure & recovery rehearsal. Never writes to Jira or grants live authority. */
  async rehearseFailure(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'SAMPLE', async (correlationId) => {
      assertContextMatchesMode(ctx, 'SAMPLE');
      const input = this.parseOrThrow(RehearseFailureInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, 'SAMPLE', input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, 'SAMPLE', input.reviewId, actorId);
      const config = loaded.config;
      const scope = input.scope ?? config.scopes.find((s) => s.id === 'west')?.id ?? config.scopes[0]!.id;
      const scopeLabel = config.scopes.find((s) => s.id === scope)?.label ?? scope;
      const baseTime = new Date(Date.parse(loaded.nowIso) + input.advanceMinutes * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
      const period = upcoming(config, loaded.nowIso);
      const compiled = compile(config, period, { isClose: false });
      const plan = compiled.ok ? (choose(compiled.model, { maxAlternatives: 1 }).chosenPlan ?? choose(compiled.model, { maxAlternatives: 1 }).baselinePlan) : null;
      const modeByScope = plan?.modeByScope ?? {};
      const affectedScopes =
        input.scenario === 'SHARED_STEP_FAILED'
          ? config.scopes.map((s) => s.id)
          : [scope];
      const unchangedScopes = config.scopes.map((s) => s.id).filter((id) => !affectedScopes.includes(id));
      const rec = this.computeRecoveryForPlan(
        input.scenario === 'OWNER_UNAVAILABLE'
          ? {
              ...config,
              participants: config.participants.map((p) =>
                p.actorId === (config.scopes.find((s) => s.id === scope)?.ownerId ?? config.recoveryPolicy.backupOwnerId)
                  ? { ...p, available: false }
                  : p,
              ),
            }
          : config,
        period,
        modeByScope,
        plan?.deliveryOptionId,
        input.scenario === 'MISSED_FALLBACK_DEADLINE'
          ? new Date(Date.parse(period.deliveryDeadline) - 5 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
          : baseTime,
        affectedScopes,
      );
      const unsafeAt =
        input.scenario === 'MISSED_FALLBACK_DEADLINE'
          ? rec.latestFallbackStart
          : input.scenario === 'MISSING_REPLY' || input.scenario === 'CANNOT_VERIFY'
            ? rec.checkGateAt
            : baseTime;
      const fallbackIssued = true;
      const ownerNotified = true;
      const acknowledged = input.ownerAcknowledged;
      const recoveryFinished = acknowledged && rec.canRecover;
      return {
        data: {
          simulated: true,
          jiraWrites: 0,
          grantsLiveAuthority: false,
          claimsVerifiedSavings: false,
          scenario: input.scenario,
          simulatedClock: input.scenario === 'MISSED_FALLBACK_DEADLINE' ? new Date(Date.parse(period.deliveryDeadline) - 5 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z') : baseTime,
          unsafeAt,
          timeRemainingMinutes: rec.marginMinutes,
          status: rec.status,
          affectedGroups: affectedScopes.map((id) => ({
            scope: id,
            label: config.scopes.find((s) => s.id === id)?.label ?? id,
            ownerName: config.participants.find((p) => p.actorId === config.scopes.find((s) => s.id === id)?.ownerId)?.displayName ?? 'Owner',
            mustResume: config.steps.find((st) => st.scope === id && st.kind === 'PREP')?.label ?? 'Full preparation',
          })),
          unchangedGroups: unchangedScopes.map((id) => ({
            scope: id,
            label: config.scopes.find((s) => s.id === id)?.label ?? id,
            keptMode: modeByScope[id] ?? 'FULL',
          })),
          stages: {
            fallbackIssued,
            ownerNotified,
            restorationAcknowledged: acknowledged,
            recoveryVerified: recoveryFinished,
          },
          summary: recoveryFinished
            ? `Recovery verified for ${affectedScopes.length} group(s); ${unchangedScopes.length} independent group(s) remained unchanged.`
            : !rec.canRecover
              ? `Fallback issued, but recovery window closed or owner unavailable (${rec.reasons[0] ?? 'escalate manually'}). Restoration is NOT verified.`
              : `Fallback issued for ${scopeLabel}. Waiting for the affected owner to acknowledge resumption before marking recovery finished.`,
        },
        meta: { revision: loaded.head.revision, mode: 'SAMPLE', evidenceStatus: 'HYPOTHETICAL', nextActions: [], correlationId, now: baseTime, schemaReady: true },
      };
    });
  }
}
