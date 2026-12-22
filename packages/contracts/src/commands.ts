import { z } from 'zod';
import { RoutineSetupSchema } from './setup';
import {
  type ActionKindSchema,
  AutomationModeSchema,
  CadenceSchema,
  type DisclosureLevelSchema,
  EnvironmentModeSchema,
  EventRecordSchema,
  FieldMapSchema,
  IsoInstantSchema,
  LocalDateSchema,
  NonNegIntSchema,
  OpaqueIdSchema,
  PosIntSchema,
  ReferenceEntrySchema,
  RequirementScheduleSchema,
  ResponseKindSchema,
  RoleSchema,
  RoutineConfigSchema,
  SourceOriginSchema,
} from './domain';

export const WhatIfOverrideSchema = z.object({
  /** Pretend all source rules are independent (hypothetical preview only — NEVER authorizable!). */
  assumeAllIndependent: z.boolean().default(false),
  /** Override source rule origins by ruleId. */
  sourceOrigins: z.record(z.string(), SourceOriginSchema).default({}),
  /** Override step minutes by stepId. */
  stepMinutes: z.record(z.string(), NonNegIntSchema).default({}),
  /** Override step availability by stepId. */
  stepAvailable: z.record(z.string(), z.boolean()).default({}),
  /** Override requirement active state by requirementId (e.g. G15 Jira date deliverable). */
  requirementActive: z.record(z.string(), z.boolean()).default({}),
  /** Override requirement cadence by requirementId. */
  requirementCadence: z.record(z.string(), CadenceSchema).default({}),
  /** Force a specific close flag on the evaluated period. */
  forceClose: z.boolean().optional(),
  /** Force a specific choice option by choiceGroupId (e.g. evaluating G02 history-alone or G04 drop one output). */
  forcedChoices: z.record(z.string(), OpaqueIdSchema).default({}),
  /** Override a route's confirmed flag by routeId (e.g. HR independent delivery confirmation). */
  routeConfirmed: z.record(z.string(), z.boolean()).default({}),
  /** Override response for (periodKey::scope) with null to simulate missing reply (G11). */
  missingReplyKeys: z.array(z.string()).default([]),
  /** Perturb recorded events (change value, move timestamp across cutoff, or drop) for break-the-recommendation testing. */
  eventOverrides: z
    .array(
      z.object({
        eventId: OpaqueIdSchema,
        newValue: z.string().nullable().optional(),
        observableAt: IsoInstantSchema.optional(),
        removed: z.boolean().optional(),
      }),
    )
    .default([]),
  /** Add synthetic counterfactual events in preview only (never written to store or Jira). */
  addedEvents: z.array(EventRecordSchema).default([]),
  /** Simulate owner or backup unavailability during preview. */
  unavailableActors: z.array(OpaqueIdSchema).default([]),
  /** Require full close-level detail on specific dates during preview. */
  forceCloseDates: z.array(LocalDateSchema).default([]),
  /**
   * Changes to when specific requirements apply. ADD keeps existing obligations in force;
   * REPLACE only when the change explicitly replaces them. Never selected by category.
   */
  requestChanges: z
    .array(
      z.object({
        requirementIds: z.array(OpaqueIdSchema).min(1),
        schedule: RequirementScheduleSchema,
        mode: z.enum(['ADD', 'REPLACE']).default('ADD'),
      }),
    )
    .default([]),
  searchBudgetMs: PosIntSchema.optional(),
  maxNodes: PosIntSchema.optional(),
});
export type WhatIfOverride = z.infer<typeof WhatIfOverrideSchema>;

export const MutationEnvelopeSchema = z.object({
  commandId: OpaqueIdSchema,
  expectedRevision: NonNegIntSchema,
  planHash: z.string().min(1).optional(),
});

export const OpenReviewInputSchema = z.object({
  reviewId: OpaqueIdSchema.optional(),
  scenarioKey: z.enum(['commercial', 'hr']).optional(),
  anchor: z
    .object({
      kind: z.enum(['JIRA_PROJECT', 'JIRA_ISSUE', 'CONFLUENCE_PAGE', 'SAMPLE']),
      id: OpaqueIdSchema,
    })
    .optional(),
  surface: z.enum(['globalPage', 'issuePanel', 'contextMenu', 'automationConfig']).default('globalPage'),
  mode: EnvironmentModeSchema.default('SAMPLE'),
  /** Sample-only: optional spoof/test impersonated role-actor strictly ignored in LIVE mode. */
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ResolveContextInputSchema = z.object({
  anchor: z.object({
    kind: z.enum(['JIRA_PROJECT', 'JIRA_ISSUE', 'CONFLUENCE_PAGE']),
    id: OpaqueIdSchema,
  }),
});

export const CreateRoutineInputSchema = z
  .object({
    commandId: OpaqueIdSchema,
    mode: EnvironmentModeSchema.default('LIVE'),
    /** Either a full config (advanced/import) or the four setup answers (normal path). */
    config: RoutineConfigSchema.optional(),
    setup: RoutineSetupSchema.optional(),
    /** Setup draft to delete once the routine is created. */
    draftId: OpaqueIdSchema.optional(),
  })
  .refine((v) => Boolean(v.config) !== Boolean(v.setup), 'Provide either config or setup');

export const SaveSetupDraftInputSchema = z.object({
  draftId: OpaqueIdSchema.optional(),
  mode: EnvironmentModeSchema.default('LIVE'),
  /** Partial answers are allowed in a draft. */
  draft: z.record(z.string(), z.unknown()),
  step: z.number().int().min(0).max(10).default(0),
});

export const ListSetupDraftsInputSchema = z.object({
  mode: EnvironmentModeSchema.default('LIVE'),
});

export const DeleteSetupDraftInputSchema = z.object({
  draftId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
});

export const SaveVersionInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  patch: z.object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    fieldMap: FieldMapSchema.optional(),
    cutoff: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
    delivery: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
    stepMinutes: z.record(z.string(), NonNegIntSchema).optional(),
    stepAvailable: z.record(z.string(), z.boolean()).optional(),
    requirementActive: z.record(z.string(), z.boolean()).optional(),
    requirementCadence: z.record(z.string(), CadenceSchema).optional(),
    sourceOrigins: z.record(z.string(), SourceOriginSchema).optional(),
    routeConfirmed: z.record(z.string(), z.boolean()).optional(),
    targetProjectKey: z.string().min(1).max(64).optional(),
    targetIssueTypeId: z.string().min(1).max(64).optional(),
    recoveryBufferMinutes: NonNegIntSchema.optional(),
    backupOwnerId: OpaqueIdSchema.optional(),
    manualFallbackInstruction: z.string().max(2000).optional(),
    allowWorkflowTransitions: z.boolean().optional(),
    renameSubjects: z.record(z.string(), z.object({ key: z.string().min(1), label: z.string().min(1) })).optional(),
    renameScopes: z.record(z.string(), z.string().min(1)).optional(),
    retentionDays: z.number().int().min(1).max(3650).optional(),
  }),
  reason: z.string().max(500).default('Configuration updated'),
});

export const DiscoverUsesInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  briefPageId: OpaqueIdSchema.optional(),
  anchorIssueId: OpaqueIdSchema.optional(),
  cursor: z.string().optional(),
  maxDepth: z.number().int().min(1).max(3).default(1),
});

export const CapturePageInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  periodKey: OpaqueIdSchema,
  projectKeys: z.array(z.string().min(1).max(64)).optional(),
  explicitIssueIds: z.array(OpaqueIdSchema).optional(),
  cursor: z.string().nullable().optional(),
  includeWorklogs: z.boolean().default(false),
  /** Number of weekly occurrences to reconstruct, ending at periodKey (1–26). */
  historyWeeks: z.number().int().min(1).max(26).optional(),
});

export const ContinueCaptureInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  jobId: OpaqueIdSchema,
  /** Cancel the capture instead of resuming it. */
  cancel: z.boolean().default(false),
});

export const BindConfluenceSelectionInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  pageId: OpaqueIdSchema,
  selectedText: z.string().min(1).max(2000),
  contextBefore: z.string().max(300).default(''),
  contextAfter: z.string().max(300).default(''),
  occurrenceIndex: NonNegIntSchema.default(0),
  cadence: CadenceSchema.default('WEEKLY'),
  recipientActorId: OpaqueIdSchema.optional(),
});

export const ConfirmOriginInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  sourceRuleId: OpaqueIdSchema,
  origin: SourceOriginSchema,
  requiredStepIds: z.array(OpaqueIdSchema).optional(),
  sourceReference: z.string().max(500).optional(),
  rationale: z.string().max(1000).optional(),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ConfirmUseInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  discoveryLinkId: OpaqueIdSchema.optional(),
  requirementId: OpaqueIdSchema.optional(),
  routeId: OpaqueIdSchema.optional(),
  decision: z.enum(['BINDING_WEEKLY', 'BINDING_CLOSE_ONLY', 'DISMISS', 'APPROVE_ROUTE', 'REJECT_ROUTE']),
  rationale: z.string().max(1000).optional(),
  /** Map a discovered link to these specific existing requirements (never selected by category). */
  mapToRequirementIds: z.array(OpaqueIdSchema).optional(),
  /** Or create a full-detail requirement for these groups when none exists yet. */
  createForGroups: z.array(OpaqueIdSchema).optional(),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const RehearseInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  periodKey: OpaqueIdSchema.optional(),
  overrides: WhatIfOverrideSchema.optional(),
  /** If true, freezes predictions as a persisted RunRecord (required before sealReference/evaluateRun). */
  freezeRun: z.boolean().default(false),
  commandId: OpaqueIdSchema.optional(),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ComparePriceInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  startDate: LocalDateSchema,
  count: z.number().int().min(1).max(16).default(4),
  baseOverrides: WhatIfOverrideSchema.optional(),
  proposedOverrides: WhatIfOverrideSchema.optional(),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ReadRunInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  runId: OpaqueIdSchema,
  sampleActorId: OpaqueIdSchema.optional(),
});

export const SealReferenceInputSchema = z.object({
  runId: OpaqueIdSchema,
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  entries: z.array(ReferenceEntrySchema).min(1),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const EvaluateRunInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  runId: OpaqueIdSchema,
  referenceSetId: OpaqueIdSchema.optional(),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ProposeTrialInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  cycleKey: OpaqueIdSchema,
  startDate: LocalDateSchema.optional(),
  isClose: z.boolean().optional(),
  parallelRunId: OpaqueIdSchema.optional(),
  /** If true, transitions into PARALLEL validation before AWAITING_APPROVAL. */
  startInParallel: z.boolean().default(false),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const CompleteParallelInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  runId: OpaqueIdSchema,
  sampleActorId: OpaqueIdSchema.optional(),
});

export const SignTrialInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  role: RoleSchema,
  scope: OpaqueIdSchema.optional(),
  planHash: z.string().min(1),
  cycleKey: OpaqueIdSchema,
  sampleActorId: OpaqueIdSchema.optional(),
});

export const StageTrialInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  planHash: z.string().min(1),
  previewId: OpaqueIdSchema.optional(),
  reviewedEffectKeys: z.array(OpaqueIdSchema).optional(),
  previewOnly: z.boolean().default(false),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ActivateTrialInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  planHash: z.string().min(1),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const AcknowledgeInstructionInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  scope: OpaqueIdSchema.optional(),
  isResume: z.boolean().default(false),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const SubmitCheckInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  periodKey: OpaqueIdSchema,
  scope: OpaqueIdSchema,
  obligationId: OpaqueIdSchema.optional(),
  kind: ResponseKindSchema.refine((k) => k !== 'PENDING', 'Must select an explicit response'),
  subjectIds: z.array(OpaqueIdSchema).default([]),
  coveredThrough: IsoInstantSchema.optional(),
  sourceEvidenceAt: IsoInstantSchema.optional(),
  evidencePointer: z.string().max(500).default(''),
  /** ITEM_DRAFT for an answer about specific items (e.g. from one Jira issue); GROUP_CONFIRMED after reviewing the scoped list. */
  confirmation: z.enum(['GROUP_CONFIRMED', 'ITEM_DRAFT']).optional(),
  /** Subjects the respondent reviewed; a group confirmation must include every case in the scope. */
  reviewedSubjectIds: z.array(OpaqueIdSchema).optional(),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const FlagMissingUseInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  scope: OpaqueIdSchema.optional(),
  message: z.string().min(1).max(1000),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const WithdrawInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  role: RoleSchema,
  scope: OpaqueIdSchema.optional(),
  reason: z.string().min(1).max(500),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const PreviewActionsInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  cycleKey: OpaqueIdSchema,
  obligationId: OpaqueIdSchema,
  subjectIds: z.array(OpaqueIdSchema),
  assigneeBySubject: z.record(z.string(), OpaqueIdSchema).optional(),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const CommitActionsInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  planHash: z.string().min(1),
  cycleKey: OpaqueIdSchema,
  effectKeys: z.array(OpaqueIdSchema).min(1),
  assigneeBySubject: z.record(z.string(), OpaqueIdSchema).optional(),
  /** Server-owned preview ID returned by previewActions; required in live mode. */
  previewId: z.string().min(1).max(128).optional(),
  /** Revision the preview was computed at (defaults to expectedRevision). */
  previewRevision: NonNegIntSchema.optional(),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const AcknowledgeActionInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  actionId: OpaqueIdSchema,
  markContacted: z.boolean().default(false),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const RestoreInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  scopes: z.array(OpaqueIdSchema).optional(), // empty/omitted => restore all (unless failedStepIds is given)
  /** Shared steps that failed or became unavailable; every group depending on them is restored. */
  failedStepIds: z.array(OpaqueIdSchema).optional(),
  reason: z.string().min(1).max(1000),
  reverseTransitions: z.boolean().default(false),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ReconcileActionInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  actionId: OpaqueIdSchema,
  manualIssueKey: z.string().max(64).optional(),
  confirmFailed: z.boolean().default(false),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const CloseTrialInputSchema = MutationEnvelopeSchema.extend({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  disposition: z.enum(['COMPLETED', 'RESTORED', 'EXPIRED', 'REJECTED']).default('COMPLETED'),
  summary: z.string().max(1000).default(''),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const RecordEffortInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('SAMPLE'),
  cycleKey: OpaqueIdSchema,
  sourceKey: z.string().min(1).max(200),
  role: RoleSchema,
  scope: OpaqueIdSchema.optional(),
  phase: z.enum(['BASELINE_ESTIMATE', 'SETUP', 'PARALLEL', 'RECURRING', 'RECOVERY', 'CORRECTION', 'COORDINATION', 'MAINTENANCE']),
  category: z.enum(['ESTIMATED', 'MODELED', 'OBSERVED']),
  minutes: NonNegIntSchema,
  evidenceQuality: z.enum(['VERIFIED_WORKLOG', 'SELF_REPORTED', 'ESTIMATE', 'UNCONFIRMED']).default('SELF_REPORTED'),
  note: z.string().max(500).default(''),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const SampleClockInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: z.literal('SAMPLE'),
  advanceMinutes: z.number().int().min(-10080).max(525600).optional(),
  setIso: IsoInstantSchema.optional(),
});

export const ResetSampleInputSchema = z.object({
  scenarioKey: z.enum(['commercial', 'hr']).default('commercial'),
});

export const PurgeReviewInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema,
  confirmTitle: z.string().min(1).max(200),
});

export const RovoPriceRequestInputSchema = z
  .object({
    /** Exact review ID, or a human routine name resolved against routines the caller can see. */
    reviewId: OpaqueIdSchema.optional(),
    reviewName: z.string().min(1).max(200).optional(),
    cadence: CadenceSchema,
    startDate: LocalDateSchema,
    /** Required for BIWEEKLY: which occurrence is the first one. */
    anchorDate: LocalDateSchema.optional(),
    /** Required for AD_HOC: the explicit dates the request applies to. */
    dates: z.array(LocalDateSchema).max(16).optional(),
    /** The specific request: a bound passage, explicit requirement IDs, or a human label query. Never chosen by category. */
    bindingId: OpaqueIdSchema.optional(),
    requirementIds: z.array(OpaqueIdSchema).max(50).optional(),
    requirementQuery: z.string().min(1).max(200).optional(),
    /** Explicitly distinguish ADD (keep existing schedule in force) from REPLACE (swap the target requirements' schedule). */
    changeMode: z.enum(['ADD', 'REPLACE']).optional(),
    count: z.number().int().min(1).max(12).default(4),
  })
  .refine((v) => Boolean(v.reviewId || v.reviewName), 'Provide reviewId or reviewName');

export const RovoExplainGapInputSchema = z
  .object({
    reviewId: OpaqueIdSchema.optional(),
    reviewName: z.string().min(1).max(200).optional(),
    /** Optional: a frozen run; defaults to the current plan. */
    runId: OpaqueIdSchema.optional(),
    gapId: OpaqueIdSchema.optional(),
    /** Human group name or ID, e.g. "West", or "all" for routine-wide summary. */
    group: z.string().min(1).max(120).optional(),
    /** Optional local occurrence date (YYYY-MM-DD) derived from the routine calendar when omitted. */
    occurrence: LocalDateSchema.optional(),
  })
  .refine((v) => Boolean(v.reviewId || v.reviewName), 'Provide reviewId or reviewName');

export const AutomationModeInputSchema = z.object({
  reviewId: OpaqueIdSchema.optional(),
  occurrence: LocalDateSchema.optional(),
  region: OpaqueIdSchema.optional(),
});

export const AutomationModeOutputSchema = z.object({
  mode: AutomationModeSchema,
  reason: z.string(),
  planHash: z.string().nullable(),
  cycleKey: z.string().nullable(),
  expiresAt: z.string().nullable(),
  verified: z.boolean(),
});

export type ActionPreviewItem = {
  actionId: string;
  effectKey: string;
  kind: z.infer<typeof ActionKindSchema>;
  projectKey: string;
  issueTypeId: string;
  summary: string;
  description: string;
  assigneeId: string | null;
  assigneeName: string | null;
  audience: string[];
  disclosureLevel: z.infer<typeof DisclosureLevelSchema>;
  dueDate?: string;
  correlationMarker: string;
  alreadyExists: boolean;
  existingIssueKey?: string;
  subjectId?: string;
  scope?: string;
  warnings: string[];
};
