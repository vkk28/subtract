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
  RestoreInputSchema,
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
  type Subject,
  type TargetedResponse,
  type TrialControlData,
  type TrialState,
  type WhatIfOverride,
} from '@subtract/contracts';
import {
  addDaysLocal,
  buildPeriodWindow,
  choose,
  compile,
  computeImpact,
  constructCounterfactual,
  deriveBaselineFromChangelog,
  evaluateCandidate,
  explain,
  price,
  prioritizeQuestions,
  recovery,
  replay,
  score,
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
} from '@subtract/engine';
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
import { AppError, describeUnexpectedError, makeCorrelationId, makeOpaqueId, redactError } from './errors';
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

export interface ReviewViewPayload {
  reviewId: string;
  revision: number;
  state: TrialState;
  environment: EnvironmentMode;
  actorId: string;
  actorDisplayName: string;
  actorRoles: string[];
  config: RoutineConfig;
  periods: PeriodWindow[];
  periodSpecs: PeriodSpec[];
  planResult: PlanResult;
  hypotheticalPlanResult: PlanResult;
  baselineReplay: ReplayResult;
  naiveReplay: ReplayResult;
  chosenReplay: ReplayResult | null;
  naiveComparison: ComparisonResult | null;
  chosenComparison: ComparisonResult | null;
  hypotheticalComparison: ComparisonResult | null;
  calendarPricing: PriceComparison;
  counterfactual: CounterfactualComparison | null;
  explanation: ExplanationResult | null;
  questions: QuestionPriority[];
  responses: TargetedResponse[];
  trial: TrialControlData | null;
  recoveryDecision: RecoveryDecision | null;
  impact: ImpactSummary;
  effortEntries: EffortEntry[];
  runs: Array<{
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
  }>;
  auditEvents: AuditEvent[];
  cycleHistory: Array<{ cycleKey: string; revision: number; disposition: string; planHash: string; recordedAt: string }>;
  canApprove: boolean;
  approvalBlockReasons: string[];
  capabilities: TrustedContext['capabilities'];
  hasSealedReference: boolean;
  latestSnapshotCompleteness: SnapshotPayload['completeness'] | 'NONE';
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
  if (!ov?.requirementCadence || Object.keys(ov.requirementCadence).length === 0) return config;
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
    const ok = await this.deps.workSource.canAccessAnchor({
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
    const expirable: TrialState[] = ['ACTIVE', 'EVALUATING', 'STAGING', 'AWAITING_APPROVAL', 'RECOVERING'];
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
    const scenarioKey = version.config.domain === 'HR' ? 'hr' : 'commercial';
    const nowIso = this.resolveClock(ctx, mode, scenarioKey).now();
    head = await this.enforceLazyExpiry(store, head, nowIso);
    await this.verifyLiveAnchor(mode, version.config, actorId);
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
    overrides?: WhatIfOverride;
  }): Promise<ReviewViewPayload> {
    const { ctx, store, tenantKey, head, config, actorId, nowIso, overrides } = params;
    const participant = requireParticipant(config, actorId);
    const visibility = buildVisibility(config, participant);

    const effectiveConfig = applyCadenceOverrides(config, overrides);
    const snapshot = await store.getLatestSnapshot(tenantKey, config.id);
    const periods: PeriodWindow[] =
      snapshot && snapshot.periods.length > 0
        ? snapshot.periods
        : [
            buildPeriodWindow(
              nowIso.slice(0, 10),
              addDaysLocal(nowIso.slice(0, 10), -7),
              { zone: config.zone, cutoff: config.cutoff, delivery: config.delivery, closeRule: config.closeRule },
            ),
          ];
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
    const events: EventRecord[] = snapshot?.events ?? [];
    let responses: TargetedResponse[] = await store.listResponses(tenantKey, config.id);
    if (responses.length === 0 && snapshot?.responses.length) {
      responses = snapshot.responses;
    }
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
        : latestPeriod.localDate;
    const calendarPricing = price({
      config: effectiveConfig,
      startDate: calendarStart,
      count: config.domain === 'HR' ? 1 : 4,
    });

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

    const activeTrial = head.controlData;
    const recPlan = activeTrial
      ? { modeByScope: activeTrial.modeByScope, deliveryOptionId: activeTrial.selectedChoices.delivery, period: activeTrial.periodWindow }
      : planResult.chosenPlan
        ? { modeByScope: planResult.chosenPlan.modeByScope, deliveryOptionId: planResult.chosenPlan.deliveryOptionId, period: latestPeriod }
        : null;
    const recoveryDecision = recPlan
      ? this.computeRecoveryForPlan(effectiveConfig, recPlan.period, recPlan.modeByScope, recPlan.deliveryOptionId, nowIso)
      : null;

    const effortEntries = await store.listEffortEntries(tenantKey, config.id);
    const runs = await store.listRuns(tenantKey, config.id);
    const auditEvents = await store.listAuditEvents(tenantKey, config.id, 100);
    const cycleHistory = await store.listCycleRecords(tenantKey, config.id);

    // Impact summary separating estimates, replay, and observed outcomes.
    const origCost = calendarPricing.strategies.find((s) => s.strategyId === 'original')?.totalMinutes ?? planResult.baselinePlan.recurringMinutes;
    const manualCost =
      calendarPricing.strategies.find((s) => s.strategyId === 'checks-everywhere')?.totalMinutes ?? origCost;

    const expectedCases =
      refSet?.entries.flatMap((entry) =>
        Object.entries(entry.expectedByObligation).flatMap(([ob, ids]) =>
          ids.map((sid) => ({ subjectId: sid, action: `${entry.periodKey}:${ob}` })),
        ),
      ) ?? [];
    const ackedMap = new Map<string, ActionIntent>();
    for (const act of activeTrial?.actionIntents ?? []) {
      if (act.subjectId && act.obligationId) {
        ackedMap.set(`${act.subjectId}:${activeTrial?.cycleKey}:${act.obligationId}`, act);
      }
    }
    const predictedCases =
      chosenReplay?.periods.flatMap((p) =>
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

    const impact = computeImpact({
      originalCostMinutes: origCost,
      bestManualCostMinutes: manualCost,
      effortEntries,
      expectedCases,
      predictedCases,
      evidenceComplete: Boolean(chosenReplay?.allEvidenceComplete),
      unresolvedWorkReasons: chosenReplay
        ? chosenReplay.periods.flatMap((p) => p.dataQualityIssues)
        : ['No feasible replay plan available.'],
    });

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
    const unconfirmedLinks = config.discoveryLinks.filter((l) => l.status === 'SUGGESTED');
    if (unconfirmedLinks.length > 0) {
      approvalBlockReasons.push(`${unconfirmedLinks.length} discovered dependency link(s) still need owner review.`);
    }
    if (overrides && Object.keys(overrides.sourceOrigins).length + Object.keys(overrides.stepMinutes).length + Object.keys(overrides.stepAvailable).length > 0) {
      approvalBlockReasons.push('Unsaved what-if preview active. Save the version before proposing a trial.');
    }

    const canApprove = approvalBlockReasons.length === 0 && Boolean(planResult.chosenPlan) && !planResult.hypothetical;
    const schemaStatus = head.environment === 'LIVE' ? await store.getSchemaStatus() : { ready: true };

    return {
      reviewId: config.id,
      revision: head.revision,
      state: head.state,
      environment: head.environment,
      actorId: participant.actorId,
      actorDisplayName: participant.displayName,
      actorRoles: participant.roles,
      config: projectConfigForActor(config, participant),
      periods,
      periodSpecs: snapshot?.periodSpecs ?? [],
      planResult,
      hypotheticalPlanResult,
      baselineReplay,
      naiveReplay,
      chosenReplay,
      naiveComparison,
      chosenComparison,
      hypotheticalComparison,
      calendarPricing,
      counterfactual,
      explanation,
      questions,
      responses: projectResponsesForActor(responses, participant, visibility),
      trial: projectTrialForActor(activeTrial, participant),
      recoveryDecision,
      impact,
      effortEntries,
      runs: runs.map((r) => ({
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
      })),
      auditEvents,
      cycleHistory: cycleHistory.map((c) => ({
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
      schemaReady: schemaStatus.ready,
      now: nowIso,
    };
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

  private parseOrThrow<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: Array<{ path: Array<string | number>; message: string }> } } }, raw: unknown): T {
    const res = schema.safeParse(raw);
    if (!res.success) {
      const first = res.error.issues[0];
      throw new AppError(
        'VALIDATION_ERROR',
        `Invalid request${first?.path.length ? ` at ${first.path.join('.')}` : ''}: ${first?.message ?? 'validation failed'}`,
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

      // LIVE mode: look up by reviewId or anchor.
      await this.ensureSchemaReadyForLive('LIVE');
      if (!reviewId && input.anchor) {
        assertNoSampleIdInLive('LIVE', [input.anchor.id], 'anchor ID');
        const found = await store.findHeadByAnchor(tenantKey, input.anchor.kind, input.anchor.id);
        reviewId = found?.routineId;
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

  async createRoutine(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'SAMPLE' ? 'SAMPLE' : 'LIVE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(CreateRoutineInputSchema, raw);
      assertContextMatchesMode(ctx, input.mode);
      const actorId = resolveEffectiveActor(ctx, input.mode);
      if (input.mode === 'LIVE') {
        assertNoSampleIdInLive('LIVE', [input.config.id, input.config.anchor?.id, input.config.coordinatorId], 'routine identifier');
        await this.ensureSchemaReadyForLive('LIVE');
        if (!input.config.anchor || input.config.anchor.kind === 'SAMPLE') {
          throw new AppError('VALIDATION_ERROR', 'Live routines require a concrete authorized Jira or Confluence anchor.', {
            retryable: false,
          });
        }
        const ok = await this.deps.workSource.canAccessAnchor({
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

      const snapshot = await store.getLatestSnapshot(tenantKey, config.id);
      const refPeriod = snapshot?.periods[0] ?? buildPeriodWindow(nowIso.slice(0, 10), addDaysLocal(nowIso.slice(0, 10), -7), { zone: nextConfig.zone, cutoff: nextConfig.cutoff, delivery: nextConfig.delivery });
      const compiled = compile(nextConfig, refPeriod, { isClose: false });
      if (!compiled.ok) {
        throw new AppError('VALIDATION_ERROR', compiled.errors.map((e) => e.message).join('; '), { retryable: false });
      }
      const nextPlanRes = choose(compiled.model, { maxAlternatives: 1 });
      const nextPlanHash = nextPlanRes.chosenPlan?.planHash ?? nextPlanRes.baselinePlan.planHash;

      // Store immutable version first, then publish with one guarded CAS update (§10).
      await store.saveVersion({
        installationId: tenantKey,
        routineId: config.id,
        versionId: nextConfig.version,
        configHash: digestCanonical(nextConfig),
        schemaVersion: 1,
        config: nextConfig,
        createdBy: actorId,
        createdAt: nowIso,
        reason: input.reason,
      });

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
      assertControlDataSize(nextControl);

      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState,
        nextPlanHash,
        nextActiveCycleId: nextState === 'NEEDS_REVIEW' ? head.activeCycleId : head.activeCycleId,
        nextActiveConfigVersion: nextConfig.version,
        nextControlData: nextControl,
        nextExpiresAt: nextControl?.expiresAt ?? null,
        nextDueAt: nextControl?.checkGateAt ?? null,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) {
        throw new AppError('STALE_REVISION', 'Concurrent update detected. Reload and retry.', { retryable: true });
      }

      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'SAVE_VERSION', 'routine', input.reason, [nextPlanHash], 'OK', `Saved version ${nextConfig.version}`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config: nextConfig, actorId, nowIso });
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

      const snapshot = await store.getLatestSnapshot(tenantKey, config.id);
      const refPeriod = snapshot?.periods[0] ?? buildPeriodWindow(nowIso.slice(0, 10), addDaysLocal(nowIso.slice(0, 10), -7), { zone: nextConfig.zone, cutoff: nextConfig.cutoff, delivery: nextConfig.delivery });
      const compiled = compile(nextConfig, refPeriod, { isClose: false });
      if (!compiled.ok) throw new AppError('VALIDATION_ERROR', compiled.errors[0]?.message ?? 'Invalid config', { retryable: false });
      const nextPlanRes = choose(compiled.model, { maxAlternatives: 1 });
      const nextPlanHash = nextPlanRes.chosenPlan?.planHash ?? nextPlanRes.baselinePlan.planHash;

      await store.saveVersion({
        installationId: tenantKey,
        routineId: config.id,
        versionId: nextConfig.version,
        configHash: digestCanonical(nextConfig),
        schemaVersion: 1,
        config: nextConfig,
        createdBy: actorId,
        createdAt: nowIso,
        reason: `Confirmed origin of ${rule.field} (${rule.scope}) as ${input.origin}`,
      });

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

      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState,
        nextPlanHash,
        nextActiveCycleId: head.activeCycleId,
        nextActiveConfigVersion: nextConfig.version,
        nextControlData: nextControl,
        nextExpiresAt: nextControl?.expiresAt ?? null,
        nextDueAt: nextControl?.checkGateAt ?? null,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });

      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'CONFIRM_ORIGIN', rule.scope, `${rule.field} -> ${input.origin}`, [nextPlanHash], 'OK', `Origin confirmed: ${rule.scope}.${rule.field} = ${input.origin}`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config: nextConfig, actorId, nowIso });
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
        if (link.ownerActorId && link.ownerActorId !== actorId) {
          throw new AppError(
            'ACCESS_REQUIRED',
            `Only the linked checklist/page owner can confirm or dismiss this requirement.`,
            { retryable: false, nextAction: `Ask ${link.ownerDisplayName ?? link.ownerActorId} to answer the cadence question.` },
          );
        }
        const statusMap = {
          BINDING_WEEKLY: 'CONFIRMED_BINDING' as const,
          BINDING_CLOSE_ONLY: 'CONFIRMED_CLOSE_ONLY' as const,
          DISMISS: 'DISMISSED' as const,
          APPROVE_ROUTE: 'CONFIRMED_BINDING' as const,
          REJECT_ROUTE: 'DISMISSED' as const,
        };
        nextConfig = {
          ...nextConfig,
          discoveryLinks: config.discoveryLinks.map((l) =>
            l.id === input.discoveryLinkId
              ? { ...l, status: statusMap[input.decision], confirmedBy: actorId, confirmedAt: nowIso }
              : l,
          ),
          requirements: config.requirements.map((r) => {
            if (r.sourceRef && (link.toAri.includes(r.sourceRef) || r.sourceRef === link.id || r.recipientActorId === link.ownerActorId)) {
              if (input.decision === 'BINDING_WEEKLY') return { ...r, active: true, cadence: 'WEEKLY', closeOnly: false, confirmed: true, confirmedBy: actorId, confirmedAt: nowIso };
              if (input.decision === 'BINDING_CLOSE_ONLY') return { ...r, active: true, cadence: 'MONTHLY_CLOSE', closeOnly: true, confirmed: true, confirmedBy: actorId, confirmedAt: nowIso };
              if (input.decision === 'DISMISS') return { ...r, active: false, confirmed: true, confirmedBy: actorId, confirmedAt: nowIso };
            }
            return r;
          }),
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

      const snapshot = await store.getLatestSnapshot(tenantKey, config.id);
      const refPeriod = snapshot?.periods[0] ?? buildPeriodWindow(nowIso.slice(0, 10), addDaysLocal(nowIso.slice(0, 10), -7), { zone: nextConfig.zone, cutoff: nextConfig.cutoff, delivery: nextConfig.delivery });
      const compiled = compile(nextConfig, refPeriod, { isClose: false });
      if (!compiled.ok) throw new AppError('VALIDATION_ERROR', compiled.errors[0]?.message ?? 'Invalid config', { retryable: false });
      const nextPlanHash = choose(compiled.model, { maxAlternatives: 1 }).chosenPlan?.planHash ?? head.planHash;

      await store.saveVersion({
        installationId: tenantKey,
        routineId: config.id,
        versionId: nextConfig.version,
        configHash: digestCanonical(nextConfig),
        schemaVersion: 1,
        config: nextConfig,
        createdBy: actorId,
        createdAt: nowIso,
        reason: input.rationale ?? summary,
      });

      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState: head.state,
        nextPlanHash,
        nextActiveCycleId: head.activeCycleId,
        nextActiveConfigVersion: nextConfig.version,
        nextControlData: head.controlData,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });

      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'CONFIRM_USE', 'requirement', input.rationale ?? '', [nextPlanHash], 'OK', summary, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config: nextConfig, actorId, nowIso });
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
          data: { links: config.discoveryLinks, partial: false, warnings: [], graphAvailable: ctx.capabilities.graphEnabled },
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
          },
          meta: { revision: head.revision, mode: 'LIVE', evidenceStatus: 'PARTIAL_ACCESS', nextActions: ['confirmUse'], correlationId, now: nowIso, schemaReady: true },
        };
      }

      const discovered = [...config.discoveryLinks];
      const existingAris = new Set(discovered.map((l) => `${l.fromAri}|${l.toAri}`));
      const warnings: string[] = [];
      let partial = false;

      if (input.briefPageId) {
        const linked = await this.deps.graphDiscovery.findLinkedConfluencePages({
          actorId,
          cloudId: ctx.cloudId,
          pageId: input.briefPageId,
          cursor: input.cursor ?? null,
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
      if (discovered.length > config.discoveryLinks.length) {
        const nextConfig: RoutineConfig = { ...config, version: config.version + 1, discoveryLinks: discovered };
        await store.saveVersion({
          installationId: tenantKey,
          routineId: config.id,
          versionId: nextConfig.version,
          configHash: digestCanonical(nextConfig),
          schemaVersion: 1,
          config: nextConfig,
          createdBy: actorId,
          createdAt: nowIso,
          reason: `Discovered ${discovered.length - config.discoveryLinks.length} suggested dependency link(s)`,
        });
        await store.casUpdateHead({
          installationId: tenantKey,
          routineId: config.id,
          expectedRevision: head.revision,
          nextState: head.state,
          nextPlanHash: head.planHash,
          nextActiveCycleId: head.activeCycleId,
          nextActiveConfigVersion: nextConfig.version,
          nextControlData: head.controlData,
          nextExpiresAt: head.expiresAt,
          nextDueAt: head.nextDueAt,
          updatedAt: nowIso,
        });
      }

      return {
        data: { links: discovered, partial, warnings, graphAvailable: true },
        meta: {
          revision: head.revision + (discovered.length > config.discoveryLinks.length ? 1 : 0),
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
        boundBy: actorId,
        boundAt: nowIso,
        needsReconfirmation: false,
        disclosureLevel: page.disclosureLevel,
      };

      const nextConfig: RoutineConfig = {
        ...config,
        version: config.version + 1,
        confluenceBindings: [...config.confluenceBindings, binding],
      };

      await store.saveVersion({
        installationId: tenantKey,
        routineId: config.id,
        versionId: nextConfig.version,
        configHash: digestCanonical(nextConfig),
        schemaVersion: 1,
        config: nextConfig,
        createdBy: actorId,
        createdAt: nowIso,
        reason: `Bound Confluence page v${page.version} phrase`,
      });
      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        nextState: head.state,
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextActiveConfigVersion: nextConfig.version,
        nextControlData: head.controlData,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });

      const pricing = price({ config: nextConfig, startDate: nowIso.slice(0, 10), count: 4 });
      return {
        data: { binding, occurrenceCount: occurrences.length, pricing },
        meta: { revision: cas.current.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: ['confirmUse'], correlationId, now: nowIso, schemaReady: true },
      };
    });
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

      const projectKeys = input.projectKeys ?? config.sourceProjectKeys;
      const perms = await this.deps.workSource.checkPermissions({
        actorId,
        projectKeys,
        permissions: ['BROWSE_PROJECTS'],
      });
      if (perms.denied.length > 0) {
        throw new AppError('ACCESS_REQUIRED', `Missing required Jira permission(s): ${perms.denied.join(', ')}.`, { retryable: false });
      }

      const mappedFields = [
        config.fieldMap.statusFieldId,
        config.fieldMap.trackedDateFieldId,
        config.fieldMap.scopeFieldId,
        ...(config.fieldMap.customerKeyFieldId ? [config.fieldMap.customerKeyFieldId] : []),
      ];

      const page = await this.deps.workSource.searchIssuesPage({
        actorId,
        projectKeys,
        explicitIssueIds: input.explicitIssueIds,
        fields: mappedFields,
        nextPageToken: input.cursor ?? null,
        maxResults: 50,
      });

      const issueIds = page.issues.filter((i) => !i.restricted).map((i) => i.id);
      const deniedIds = page.issues.filter((i) => i.restricted).map((i) => i.id);

      const allEvents: EventRecord[] = [];
      const missingIds: string[] = [];
      const clDeniedIds: string[] = [...deniedIds];
      const seenClTokens = new Set<string>();
      let clToken: string | null = null;

      if (issueIds.length > 0) {
        // Bounded chunk pagination of bulk changelogs.
        for (let guard = 0; guard < 10; guard++) {
          const cl = await this.deps.workSource.bulkFetchChangelogs({
            actorId,
            issueIds,
            fieldIds: [config.fieldMap.statusFieldId, config.fieldMap.trackedDateFieldId],
            nextPageToken: clToken,
          });
          allEvents.push(...cl.events);
          missingIds.push(...cl.missingIssueIds);
          clDeniedIds.push(...cl.deniedIssueIds);
          if (!cl.nextPageToken) {
            clToken = null;
            break;
          }
          if (seenClTokens.has(cl.nextPageToken)) {
            throw new AppError('PARTIAL_SOURCE', 'Repeated changelog pagination cursor detected; capture stopped to avoid an infinite loop.', {
              retryable: true,
              nextAction: 'Retry capture or inspect Jira changelog API health.',
            });
          }
          seenClTokens.add(cl.nextPageToken);
          clToken = cl.nextPageToken;
        }
      }

      if (input.includeWorklogs) {
        for (const id of issueIds) {
          const logs = await this.deps.workSource.getWorklogs({ actorId, issueId: id });
          for (const wl of logs) {
            await store.saveEffortEntry(tenantKey, {
              id: makeOpaqueId('eff'),
              routineId: config.id,
              cycleKey: input.periodKey,
              sourceKey: `jira-worklog:${wl.worklogId}`,
              actorId: wl.authorId,
              role: 'PRODUCER',
              phase: 'BASELINE_ESTIMATE',
              category: 'OBSERVED',
              minutes: Math.round(wl.timeSpentSeconds / 60),
              evidenceQuality: wl.restricted ? 'UNCONFIRMED' : 'VERIFIED_WORKLOG',
              note: wl.restricted ? 'Restricted worklog; confirm with producer' : 'Imported from Jira worklog',
              recordedAt: wl.startedAt,
            });
          }
        }
      }

      const currentValues: Record<string, Record<string, string | null>> = {};
      const subjects: Subject[] = [];
      for (const iss of page.issues) {
        if (iss.restricted) continue;
        currentValues[iss.id] = {
          [config.fieldMap.statusFieldId]: iss.fields[config.fieldMap.statusFieldId] ?? null,
          [config.fieldMap.trackedDateFieldId]: iss.fields[config.fieldMap.trackedDateFieldId] ?? null,
        };
        const rawScope = iss.fields[config.fieldMap.scopeFieldId] ?? config.scopes[0]?.id ?? 'default';
        subjects.push({
          id: iss.id,
          key: iss.key,
          label: iss.summary || iss.key,
          scope: config.scopes.some((s) => s.id === rawScope) ? rawScope : config.scopes[0]?.id ?? 'default',
          permittedReference: iss.key,
          metadata: { projectKey: iss.projectKey },
        });
      }

      const periodWin = buildPeriodWindow(input.periodKey, addDaysLocal(input.periodKey, -7), {
        zone: config.zone,
        cutoff: config.cutoff,
        delivery: config.delivery,
        closeRule: config.closeRule,
      });

      const changelogComplete = clToken === null && missingIds.length === 0 && clDeniedIds.length === 0;
      const missingReasons: string[] = [];
      if (clToken !== null) missingReasons.push('Changelog pagination truncated at invocation chunk limit; continue capture.');
      if (missingIds.length > 0) missingReasons.push(`${missingIds.length} issue(s) missing from bulk changelog response.`);
      if (clDeniedIds.length > 0) missingReasons.push(`${clDeniedIds.length} issue(s) denied by source permissions.`);

      const derived = deriveBaselineFromChangelog({
        currentValues,
        events: allEvents,
        targetAsOf: periodWin.previousCutoff,
        changelogComplete,
        missingReasons,
        valueTypes: { [config.fieldMap.trackedDateFieldId]: 'DATE' },
      });

      const completeness: SnapshotPayload['completeness'] =
        clDeniedIds.length > 0
          ? 'PARTIAL_ACCESS'
          : !page.isLast || clToken !== null
            ? 'PENDING'
            : derived.complete
              ? 'COMPLETE'
              : 'INCOMPLETE';

      const snapshotId = makeOpaqueId('snap');
      const snapshot: SnapshotPayload = {
        snapshotId,
        routineId: config.id,
        periodKey: input.periodKey,
        sourceRevision: page.sourceRevision,
        accessScope: actorId,
        completeness,
        digest: digestCanonical({ sourceRevision: page.sourceRevision, ids: issueIds.sort(), evIds: allEvents.map((e) => e.id).sort() }),
        baseline: {
          asOf: derived.asOf,
          values: derived.values,
          source: 'REVERSED_CHANGELOG',
          complete: derived.complete,
          missingReasons: derived.missingReasons,
        },
        events: allEvents,
        responses: [],
        periods: [periodWin],
        periodSpecs: [
          {
            ...periodWin,
            frozenPopulation: issueIds.sort(),
            populationConfirmed: page.isLast && clDeniedIds.length === 0 && missingIds.length === 0,
            sourceCursors: page.nextPageToken ? { issues: page.nextPageToken } : {},
            completeness,
            missingReasons: derived.missingReasons,
            missingSubjectIds: [...new Set([...missingIds, ...clDeniedIds])].sort(),
          },
        ],
        createdAt: nowIso,
      };
      await store.saveSnapshot(tenantKey, snapshot);

      const job: JobCheckpoint = {
        jobId: makeOpaqueId('cap'),
        routineId: config.id,
        routineVersion: config.version,
        type: 'CAPTURE_HISTORY',
        ownerActorId: actorId,
        periodKey: input.periodKey,
        status: page.isLast && completeness === 'COMPLETE' ? 'COMPLETED' : completeness === 'PARTIAL_ACCESS' ? 'PARTIAL' : 'IN_PROGRESS',
        processedCount: issueIds.length,
        totalCount: page.total,
        cursor: page.nextPageToken,
        seenCursors: page.nextPageToken ? [page.nextPageToken] : [],
        snapshotId,
        retryCount: 0,
        expiresAt: new Date(Date.parse(nowIso) + 3_600_000).toISOString(),
        updatedAt: nowIso,
      };
      await store.saveJobCheckpoint(tenantKey, job);

      // Update subjects on config if newly captured and coordinator.
      if (subjects.length > 0 && (config.coordinatorId === actorId || hasRole(requireParticipant(config, actorId), 'COORDINATOR'))) {
        const nextConfig: RoutineConfig = { ...config, version: config.version + 1, subjects };
        await store.saveVersion({
          installationId: tenantKey,
          routineId: config.id,
          versionId: nextConfig.version,
          configHash: digestCanonical(nextConfig),
          schemaVersion: 1,
          config: nextConfig,
          createdBy: actorId,
          createdAt: nowIso,
          reason: `Captured ${subjects.length} live Jira items (${completeness})`,
        });
        await store.casUpdateHead({
          installationId: tenantKey,
          routineId: config.id,
          expectedRevision: head.revision,
          nextState: completeness === 'COMPLETE' ? head.state : 'NEEDS_REVIEW',
          nextPlanHash: head.planHash,
          nextActiveCycleId: head.activeCycleId,
          nextActiveConfigVersion: nextConfig.version,
          nextControlData: head.controlData,
          nextExpiresAt: head.expiresAt,
          nextDueAt: head.nextDueAt,
          updatedAt: nowIso,
        });
      }

      return {
        data: { snapshotId, completeness, processedCount: issueIds.length, eventCount: allEvents.length, missingReasons: derived.missingReasons, checkpoint: job },
        meta: {
          revision: head.revision + 1,
          mode: 'LIVE',
          evidenceStatus: completeness,
          nextActions: job.cursor ? ['continueCapture'] : ['rehearse'],
          correlationId,
          now: nowIso,
          schemaReady: true,
        },
      };
    });
  }

  async continueCapture(ctx: TrustedContext, raw: unknown) {
    return this.wrap(ctx, 'LIVE', async (correlationId) => {
      const input = this.parseOrThrow(ContinueCaptureInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, 'LIVE');
      const { store, tenantKey, head, config, nowIso } = await this.loadRoutine(ctx, 'LIVE', input.reviewId, actorId);
      const job = await store.getJobCheckpoint(tenantKey, input.jobId);
      if (!job || job.routineId !== config.id) {
        throw new AppError('NOT_FOUND', 'Capture checkpoint not found.', { retryable: false });
      }
      if (job.ownerActorId !== actorId) {
        throw new AppError('ACCESS_REQUIRED', 'Only the actor who initiated this capture can resume it.', { retryable: false });
      }
      if (job.routineVersion !== config.version && job.status === 'STALE') {
        throw new AppError('STALE_REVISION', 'Source changed during capture; restart capture from the beginning.', { retryable: true });
      }
      if (!job.cursor) {
        return {
          data: { checkpoint: job, done: true, addedIssues: 0 },
          meta: { revision: head.revision, mode: 'LIVE', evidenceStatus: 'COMPLETE', nextActions: ['rehearse'], correlationId, now: nowIso, schemaReady: true },
        };
      }
      const prevSnap = job.snapshotId ? await store.getLatestSnapshot(tenantKey, config.id, job.periodKey) : null;
      const nextPage = await this.deps.workSource.searchIssuesPage({
        actorId,
        projectKeys: config.sourceProjectKeys,
        fields: [config.fieldMap.statusFieldId, config.fieldMap.trackedDateFieldId, config.fieldMap.scopeFieldId],
        nextPageToken: job.cursor,
        maxResults: 50,
      });
      if (prevSnap && nextPage.sourceRevision !== prevSnap.sourceRevision) {
        await store.saveJobCheckpoint(tenantKey, { ...job, status: 'STALE', lastError: 'Source changed mid-capture; restart required.', updatedAt: nowIso });
        throw new AppError('STALE_REVISION', 'Jira source revision changed during capture. Snapshot invalidated; recapture from start.', {
          retryable: true,
          nextAction: 'Start a fresh capture.',
        });
      }
      if (nextPage.nextPageToken && job.seenCursors.includes(nextPage.nextPageToken)) {
        throw new AppError('PARTIAL_SOURCE', 'Repeated page cursor detected during resumable capture.', { retryable: true });
      }
      const updatedJob: JobCheckpoint = {
        ...job,
        processedCount: job.processedCount + nextPage.issues.length,
        cursor: nextPage.nextPageToken,
        seenCursors: nextPage.nextPageToken ? [...job.seenCursors, nextPage.nextPageToken] : job.seenCursors,
        status: nextPage.isLast ? 'COMPLETED' : 'IN_PROGRESS',
        updatedAt: nowIso,
      };
      await store.saveJobCheckpoint(tenantKey, updatedJob);
      return {
        data: { checkpoint: updatedJob, done: nextPage.isLast, addedIssues: nextPage.issues.length },
        meta: { revision: head.revision, mode: 'LIVE', evidenceStatus: nextPage.isLast ? 'COMPLETE' : 'PENDING', nextActions: nextPage.isLast ? ['rehearse'] : ['continueCapture'], correlationId, now: nowIso, schemaReady: true },
      };
    });
  }

  async rehearse(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap(ctx, preMode, async (correlationId) => {
      const input = this.parseOrThrow(RehearseInputSchema, raw);
      const actorId = resolveEffectiveActor(ctx, input.mode, input.sampleActorId);
      const loaded = await this.loadRoutine(ctx, input.mode, input.reviewId, actorId);
      const view = await this.assembleReviewView({ ctx, ...loaded, actorId, overrides: input.overrides });

      let frozenRunId: string | undefined;
      if (input.freezeRun) {
        const snapshot = await loaded.store.getLatestSnapshot(loaded.tenantKey, loaded.config.id);
        const plan = view.planResult.chosenPlan ?? view.planResult.baselinePlan;
        const rep = view.chosenReplay ?? view.naiveReplay;
        frozenRunId = makeOpaqueId('run');
        const run: RunRecord = {
          runId: frozenRunId,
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
        await loaded.store.saveRun(run);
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
      return {
        data: run,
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

      const ref: SealedReferenceSet = {
        id: makeOpaqueId('ref'),
        routineId: config.id,
        sealedBy: actorId,
        sealedAt: nowIso,
        entries: input.entries.map((e) => ({ ...e, adjudicatedBy: e.adjudicatedBy ?? actorId, adjudicatedAt: e.adjudicatedAt ?? nowIso })),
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
      const ref = input.referenceSetId
        ? await store.getReferenceSet(tenantKey, input.referenceSetId)
        : await store.getLatestReferenceSet(tenantKey, config.id);
      if (!ref || ref.routineId !== config.id) {
        throw new AppError('NOT_FOUND', 'No sealed reference exists for this routine.', { retryable: false });
      }
      const comparison = score(run.replayResult.periods, ref);
      const updatedRun: RunRecord = { ...run, comparison, referenceSetId: ref.id };
      await store.saveRun(updatedRun);
      await this.recordAudit(store, tenantKey, config.id, head.revision, actorId, 'EVALUATE_RUN', 'evaluation', `Scored ${run.runId}`, [run.predictionDigest], comparison.allOverallPass ? 'OK' : 'CONFLICT', `Pass: ${comparison.passingOverallPeriods}/${comparison.totalPeriods}`, correlationId, nowIso);
      return {
        data: { run: updatedRun, comparison },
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

      const cycleDate = input.startDate ?? (/^\d{4}-\d{2}-\d{2}$/.test(input.cycleKey) ? input.cycleKey : nowIso.slice(0, 10));
      const periodWin = buildPeriodWindow(
        cycleDate,
        addDaysLocal(cycleDate, -7),
        { zone: config.zone, cutoff: config.cutoff, delivery: config.delivery, closeRule: config.closeRule, explicitCloseDates: config.explicitCloseDates },
        input.isClose,
      );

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

      // If parallel run ID provided, verify it passed against sealed reference.
      let parallelPassed = false;
      if (input.parallelRunId) {
        const run = await store.getRun(tenantKey, input.parallelRunId);
        if (
          !run ||
          !run.frozen ||
          run.hypothetical ||
          !run.comparison?.allOverallPass ||
          run.routineVersion !== config.version ||
          run.planKey !== chosen.planKey
        ) {
          throw new AppError('APPROVAL_BLOCKED', 'Parallel validation run is missing, unfrozen, stale, or failed.', { retryable: false });
        }
        parallelPassed = true;
      }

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
      const snapshot = await store.getLatestSnapshot(tenantKey, config.id);
      const needsParallel = input.startInParallel || !snapshot || snapshot.completeness !== 'COMPLETE';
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
        parallelPassed: parallelPassed || !needsParallel,
        confirmedCaseIds: {},
        restoredScopes: [],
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
      const passed =
        run.comparison.allOverallPass &&
        !run.hypothetical &&
        run.routineVersion === head.controlData.routineVersion &&
        run.planKey === head.controlData.planKey;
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
    const existing = await store.getActionByEffectKey(tenantKey, intent.effectKey);
    if (existing && (existing.status === 'VERIFIED' || existing.status === 'UNCERTAIN' || existing.status === 'DISPATCHED')) {
      return existing;
    }

    // Check create metadata first (§10).
    const meta = await workSource.getCreateMeta({
      actorId,
      projectKey: intent.projectKey,
      issueTypeId: intent.issueTypeId,
    });
    if (meta.requiredFields.some((f) => !['summary', 'issuetype', 'project', 'description', 'assignee', 'duedate', 'labels'].includes(f.toLowerCase()))) {
      const failed: ActionIntent = {
        ...intent,
        status: 'FAILED',
        attempts: intent.attempts + 1,
        lastAttemptAt: nowIso,
        errorCode: 'FIELD_UNMAPPED',
        errorMessage: `Target project requires unsupported field(s): ${meta.requiredFields.join(', ')}.`,
      };
      await store.upsertAction(tenantKey, routineId, cycleKey, failed, nowIso);
      return failed;
    }

    // Claim DISPATCHED before calling Jira!
    const claimed: ActionIntent = {
      ...intent,
      status: 'DISPATCHED',
      attempts: intent.attempts + 1,
      lastAttemptAt: nowIso,
    };
    await store.upsertAction(tenantKey, routineId, cycleKey, claimed, nowIso);

    try {
      const created = await writer.createIssue({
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

      // Read back to verify expected project, marker, and assignee (§10).
      const readBack = await workSource.getIssue({ actorId, issueIdOrKey: created.id });
      const markerOk = !meta.allowsLabels || (readBack?.labels.includes(intent.correlationMarker) ?? false);
      const projectOk = readBack?.projectKey === intent.projectKey;

      if (!readBack || !markerOk || !projectOk) {
        const uncertain: ActionIntent = {
          ...claimed,
          status: 'UNCERTAIN',
          externalIssueId: created.id,
          externalIssueKey: created.key,
          errorCode: 'WRITE_UNCERTAIN',
          errorMessage: 'Issue created but read-back verification could not confirm project/marker.',
        };
        await store.upsertAction(tenantKey, routineId, cycleKey, uncertain, nowIso);
        return uncertain;
      }

      if (intent.linkToIssueId) {
        await writer.linkIssues({
          actorId,
          inwardIssueId: created.id,
          outwardIssueId: intent.linkToIssueId,
          linkType: 'Relates',
        });
      }

      const verified: ActionIntent = {
        ...claimed,
        status: 'VERIFIED',
        externalIssueId: readBack.id,
        externalIssueKey: readBack.key,
        verifiedAt: nowIso,
        errorCode: undefined,
        errorMessage: undefined,
      };
      await store.upsertAction(tenantKey, routineId, cycleKey, verified, nowIso);
      return verified;
    } catch (err) {
      // Timeout / lost response / crash after dispatch => UNCERTAIN (never auto-create a second time!).
      const msg = err instanceof Error ? err.message : 'Write outcome uncertain';
      const isDefinitePreDispatchFailure =
        err instanceof AppError && (err.code === 'ACCESS_REQUIRED' || err.code === 'VALIDATION_ERROR');
      const next: ActionIntent = {
        ...claimed,
        status: isDefinitePreDispatchFailure ? 'FAILED' : 'UNCERTAIN',
        errorCode: isDefinitePreDispatchFailure ? err.code : 'WRITE_UNCERTAIN',
        errorMessage: isDefinitePreDispatchFailure
          ? msg
          : 'Write dispatch did not confirm completion. Reconcile before retrying; do not issue a blind duplicate create.',
      };
      await store.upsertAction(tenantKey, routineId, cycleKey, next, nowIso);
      return next;
    }
  }

  async stageTrial(ctx: TrustedContext, raw: unknown) {
    const preMode: EnvironmentMode = (raw as { mode?: EnvironmentMode } | null)?.mode === 'LIVE' ? 'LIVE' : 'SAMPLE';
    return this.wrap<{ preview: ActionPreviewItem[] } | ReviewViewPayload>(ctx, preMode, async (correlationId) => {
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

      const unsigned = trial.signatures.filter((s) => !s.signedAt || Boolean(s.withdrawnAt));
      if (unsigned.length > 0) {
        throw new AppError('APPROVAL_BLOCKED', `${unsigned.length} required signature(s) still missing.`, { retryable: false });
      }

      const planned = this.buildStagingIntents(tenantKey, config, trial);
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
          data: { preview: previews },
          meta: { revision: head.revision, mode: input.mode, evidenceStatus: 'COMPLETE', nextActions: ['stageTrial'], correlationId, now: nowIso, schemaReady: true },
        };
      }

      if (trial.acceptedCommandIds.includes(input.commandId)) {
        const view = await this.assembleReviewView({ ctx, store, tenantKey, head, config, actorId, nowIso });
        return { data: view, meta: this.buildMeta(view, correlationId) };
      }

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

      // Merge with any previously persisted intents.
      const byEffect = new Map(trial.actionIntents.map((a) => [a.effectKey, a]));
      for (const r of results) byEffect.set(r.effectKey, r);

      const nextControl: TrialControlData = {
        ...trial,
        instructionsValid: false, // Never grant skip authority during staging!
        actionIntents: [...byEffect.values()],
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, input.commandId),
      };
      assertControlDataSize(nextControl);

      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        expectedPlanHash: input.planHash,
        nextState: 'STAGING',
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) {
        throw new AppError('STALE_REVISION', 'Concurrent update while persisting staged tasks; reload to see verified IDs.', {
          retryable: true,
        });
      }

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

      const requiredStaged = this.buildStagingIntents(tenantKey, config, trial);
      for (const reqIntent of requiredStaged) {
        const rec = trial.actionIntents.find((a) => a.effectKey === reqIntent.effectKey);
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
      const nextControl: TrialControlData = {
        ...trial,
        instructionAcks: nextAcks,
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
      const coveredThrough = input.coveredThrough ?? trial?.periodWindow.cutoff ?? nowIso;
      const response: TargetedResponse = {
        id: `resp-${input.periodKey}-${input.scope}-${makeOpaqueId('r').slice(2, 8)}`,
        periodKey: input.periodKey,
        scope: input.scope,
        obligationId: input.obligationId,
        expectedRespondent: scopeDef.ownerId ?? actorId,
        submittedBy: actorId,
        kind: input.kind,
        subjectIds: input.kind === 'ITEMS' ? [...new Set(input.subjectIds)].sort() : [],
        coveredFrom: trial?.periodWindow.previousCutoff,
        coveredThrough,
        submittedAt: nowIso,
        sourceEvidenceAt: input.sourceEvidenceAt ?? coveredThrough,
        evidencePointer: input.evidencePointer,
        isFixtureDefault: false,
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

      const projectKey = config.targetProjectKey ?? config.sourceProjectKeys[0] ?? 'PROJ';
      const issueTypeId = config.targetIssueTypeId ?? '10001';
      const defaultAssignee = config.participants.find((p) => p.roles.includes('RECIPIENT'))?.actorId ?? config.coordinatorId;
      const targetDisclosure = 'SHARED_SUMMARY' as const;
      const previews: ActionPreviewItem[] = [];

      for (const sid of [...new Set(input.subjectIds)].sort()) {
        const subj = config.subjects.find((s) => s.id === sid);
        if (!subj) throw new AppError('NOT_FOUND', `Subject ${sid} not found.`, { retryable: false });
        const eff = buildEffectKey({
          installationId: tenantKey,
          routineId: config.id,
          cycleKey: input.cycleKey,
          operation: 'CREATE_FOLLOW_UP',
          obligationId: input.obligationId,
          subjectOrScope: sid,
        });
        const existing = await store.getActionByEffectKey(tenantKey, eff);
        const assigneeId = input.assigneeBySubject?.[sid] ?? defaultAssignee;
        const assignee = config.participants.find((p) => p.actorId === assigneeId);

        // Compute common approved disclosure level (§9.3).
        const rule = config.sourceRules.find((r) => r.scope === subj.scope && r.isPrivateSource);
        const sourceDisc = rule ? 'SCOPE_ONLY' as const : 'SHARED_SUMMARY' as const;
        const common = strictestDisclosure([sourceDisc, targetDisclosure]);
        const broader = isAudienceBroaderThanSource(sourceDisc, 'PUBLIC_PROJECT');

        previews.push({
          actionId: buildActionId(eff),
          effectKey: eff,
          kind: 'CREATE_FOLLOW_UP',
          projectKey,
          issueTypeId,
          summary: broader
            ? `[SUBTRACT] Follow-up review: ${subj.permittedReference} (${input.cycleKey})`
            : `[SUBTRACT] Follow-up: ${subj.label} (${subj.permittedReference})`,
          description: `Authorized follow-up for ${subj.permittedReference} (${input.obligationId}, cycle ${input.cycleKey}). No private account notes included. Actual customer contact requires separate human confirmation. Review: ?reviewId=${encodeURIComponent(config.id)}`,
          assigneeId,
          assigneeName: assignee?.displayName ?? assigneeId,
          audience: [projectKey],
          disclosureLevel: common,
          dueDate: head.controlData?.periodWindow.localDate ?? nowIso.slice(0, 10),
          correlationMarker: buildCorrelationMarker(config.correlationLabelPrefix, eff),
          alreadyExists: Boolean(existing?.status === 'VERIFIED'),
          existingIssueKey: existing?.externalIssueKey,
          subjectId: sid,
          scope: subj.scope,
          warnings: [
            ...(broader ? ['Neutral title used because target project audience may be broader than source scope.'] : []),
            'Customer contact is never automatic; assignee must acknowledge and confirm separately.',
          ],
        });
      }

      return {
        data: { previews },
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
      if (!trial || (head.state !== 'EVALUATING' && head.state !== 'ACTIVE' && head.state !== 'REVIEWING_OUTCOME')) {
        throw new AppError('INVALID_TRANSITION', `Cannot commit follow-up actions in state ${head.state}.`, { retryable: false });
      }
      if (trial.planHash !== input.planHash) {
        throw new AppError('PLAN_HASH_MISMATCH', 'Plan hash mismatch; reload before committing follow-ups.', { retryable: false });
      }
      if (trial.acceptedCommandIds.includes(input.commandId)) {
        const view = await this.assembleReviewView({ ctx, store, tenantKey, head, config, actorId, nowIso });
        return { data: view, meta: this.buildMeta(view, correlationId) };
      }

      const workSource = await this.getWorkSource(ctx, input.mode);
      const writer = await this.getWorkWriter(ctx, input.mode);
      const projectKey = config.targetProjectKey ?? config.sourceProjectKeys[0] ?? 'PROJ';
      const issueTypeId = config.targetIssueTypeId ?? '10001';
      const defaultAssignee = config.participants.find((p) => p.roles.includes('RECIPIENT'))?.actorId ?? config.coordinatorId;

      const byEffect = new Map(trial.actionIntents.map((a) => [a.effectKey, a]));

      for (const effKey of [...new Set(input.effectKeys)]) {
        const parts = effKey.split('|');
        const obligationId = parts[4] === 'none' ? undefined : parts[4];
        const subjectId = parts[5];
        const subj = config.subjects.find((s) => s.id === subjectId);
        if (!subj) throw new AppError('VALIDATION_ERROR', `Invalid effect key subject: ${String(subjectId)}`, { retryable: false });
        const intent: ActionIntent = byEffect.get(effKey) ?? {
          actionId: buildActionId(effKey),
          effectKey: effKey,
          kind: 'CREATE_FOLLOW_UP',
          obligationId,
          subjectId: subj.id,
          scope: subj.scope,
          projectKey,
          issueTypeId,
          summary: `[SUBTRACT] Follow-up review: ${subj.permittedReference} (${input.cycleKey})`,
          description: `Authorized follow-up for ${subj.permittedReference} (${obligationId ?? 'follow-up'}, cycle ${input.cycleKey}). No private notes included. Actual customer contact requires separate human confirmation. Review: ?reviewId=${encodeURIComponent(config.id)}`,
          assigneeId: input.assigneeBySubject?.[subj.id] ?? defaultAssignee,
          dueDate: trial.periodWindow.localDate,
          correlationMarker: buildCorrelationMarker(config.correlationLabelPrefix, effKey),
          disclosureLevel: 'SHARED_SUMMARY',
          linkToIssueId: isSampleIdentifier(subj.id) || input.mode === 'SAMPLE' ? undefined : subj.id,
          status: 'PENDING',
          attempts: 0,
          candidateMatches: [],
        };
        const result = await this.dispatchAndVerifyIntent({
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
        byEffect.set(effKey, result);
      }

      const nextControl: TrialControlData = {
        ...trial,
        actionIntents: [...byEffect.values()],
        acceptedCommandIds: compactAcceptedCommands(trial.acceptedCommandIds, input.commandId),
      };
      assertControlDataSize(nextControl);

      const cas = await store.casUpdateHead({
        installationId: tenantKey,
        routineId: config.id,
        expectedRevision: input.expectedRevision,
        expectedPlanHash: input.planHash,
        nextState: 'REVIEWING_OUTCOME',
        nextPlanHash: head.planHash,
        nextActiveCycleId: head.activeCycleId,
        nextControlData: nextControl,
        nextExpiresAt: head.expiresAt,
        nextDueAt: head.nextDueAt,
        updatedAt: nowIso,
      });
      if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });

      await this.recordAudit(store, tenantKey, config.id, cas.current.revision, actorId, 'COMMIT_ACTIONS', trial.cycleKey, `Committed ${input.effectKeys.length} follow-up(s)`, [input.planHash], 'OK', `Created/verified follow-ups`, correlationId, nowIso);
      const view = await this.assembleReviewView({ ctx, store, tenantKey, head: cas.current, config, actorId, nowIso });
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

      const targetScopes = input.scopes && input.scopes.length > 0 ? input.scopes : config.scopes.map((s) => s.id);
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
        evidenceQuality: input.evidenceQuality,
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
      await store.purgeRoutine(tenantKey, config.id);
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
}
