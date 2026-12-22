import { z } from 'zod';
import {
  CadenceSchema,
  EnvironmentModeSchema,
  LocalDateSchema,
  NonNegIntSchema,
  OpaqueIdSchema,
  PosIntSchema,
  RequirementScheduleSchema,
  RoleSchema,
  ValidationPlanSchema,
} from './domain';

const Envelope = z.object({
  commandId: OpaqueIdSchema,
  expectedRevision: NonNegIntSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ExitParallelInputSchema = Envelope.extend({ reason: z.string().max(500).default('Leaving parallel validation') });

export const SaveValidationPlanInputSchema = Envelope.extend({
  plan: ValidationPlanSchema.omit({ recordedBy: true, recordedAt: true }),
});

export const ProposeBindingInputSchema = Envelope.extend({
  bindingId: OpaqueIdSchema,
  /** The specific requirements this passage governs. Never selected by category. */
  requirementIds: z.array(OpaqueIdSchema).default([]),
  /** Or create a full-detail requirement for these groups when none exists. */
  createForGroups: z.array(OpaqueIdSchema).default([]),
  /** What the passage currently says. */
  schedule: RequirementScheduleSchema,
  effectiveFrom: LocalDateSchema.optional(),
  /** Accountable owner (defaults to the requirement owner). */
  ownerActorId: OpaqueIdSchema.optional(),
});

export const ConfirmBindingInputSchema = Envelope.extend({
  bindingId: OpaqueIdSchema,
  decision: z.enum(['CONFIRM', 'DISMISS']),
  note: z.string().max(300).default(''),
});

export const PreviewWordingInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  bindingId: OpaqueIdSchema.optional(),
  requirementIds: z.array(OpaqueIdSchema).optional(),
  changeMode: z.enum(['ADD', 'REPLACE']).default('REPLACE'),
  to: RequirementScheduleSchema,
  startDate: LocalDateSchema,
  count: PosIntSchema.max(12).default(4),
});

export const RecheckBindingsInputSchema = Envelope.partial({ commandId: true, expectedRevision: true });

export const FindPassageInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  pageId: OpaqueIdSchema,
  selectedText: z.string().min(1).max(2000),
});

export const ProposeSharedLinkInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  stepId: OpaqueIdSchema,
  withRoutineId: OpaqueIdSchema,
  withStepId: OpaqueIdSchema,
});

export const ConfirmSharedLinkInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  taskKey: OpaqueIdSchema,
  stepId: OpaqueIdSchema,
  decision: z.enum(['CONFIRM', 'DISMISS']),
});

export const RetirementInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  stepId: OpaqueIdSchema,
  startDate: LocalDateSchema.optional(),
});

export const MyWorkInputSchema = z.object({ mode: EnvironmentModeSchema.default('LIVE') });

export const ReportStillUseInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  scope: OpaqueIdSchema.optional(),
  decision: z.string().max(300).default(''),
  affectedWork: z.string().max(300).default(''),
  deadline: z.string().max(60).default(''),
  message: z.string().min(1).max(1000),
  /** Optionally flag a requirement or recipient that the review overlooked. */
  overlooked: z.enum(['REQUIREMENT', 'RECIPIENT', 'USE']).default('USE'),
});

export const ResolveConcernInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  concernId: OpaqueIdSchema,
  resolution: z.string().min(1).max(500),
});

export const DetectChangesInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const RetentionInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  reason: z.string().max(500).default(''),
});

export const PreviewPurgeInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ImportWorklogsInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  cycleKey: OpaqueIdSchema,
  previewOnly:z.boolean().default(false),
  previewDigest:z.string().optional(),
  /** Explicit task and phase mapping for each imported issue. */
  mappings: z
    .array(
      z.object({
        issueId: OpaqueIdSchema,
        phase: z.enum(['BASELINE_ESTIMATE', 'SETUP', 'PARALLEL', 'RECURRING', 'RECOVERY', 'CORRECTION', 'COORDINATION', 'MAINTENANCE']),
        role: RoleSchema.default('PRODUCER'),
        scope: OpaqueIdSchema.optional(),
      }),
    )
    .min(1)
    .max(100),
});

export const BreakEvenInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  startDate: LocalDateSchema,
  count: PosIntSchema.max(52).default(12),
  oneTimeSetupMinutes: NonNegIntSchema.default(0),
  oneTimeValidationMinutes: NonNegIntSchema.default(0),
  recurringOverheadMinutes: NonNegIntSchema.default(0),
  missedCheckProbabilityPercent: z.number().min(0).max(100).default(0),
  recoveryMinutesPerMiss: NonNegIntSchema.default(105),
  manualPerOccurrence: z.array(NonNegIntSchema).max(52).optional(),
  /** Cadence of the comparison (the strongest manual alternative per occurrence is taken from the validation plan when present). */
  cadence: CadenceSchema.optional(),
});

export const SuggestRoutinesInputSchema = z.object({
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  projectKeys: z.array(z.string().min(1).max(64)).min(1).max(10),
  /** Review one specific issue, saved selection or page as the starting point instead of scanning projects. */
  seedIssueIds: z.array(OpaqueIdSchema).max(100).optional(),
  maxPages: z.number().int().min(1).max(10).default(4),
});

export const PreviewSourceInputSchema = z.object({
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  projectKeys: z.array(z.string().min(1).max(64)).min(1).max(10),
  groupFieldId: z.string().min(1).max(120),
  dateFieldId: z.string().min(1).max(120).optional(),
  maxPages: z.number().int().min(1).max(10).default(4),
});

export const ReplacementCostSchema = z.object({
  expectedChangesPerOccurrence: z.number().min(0).max(100).default(1),
  minutesPerRecordedChange: z.number().min(0).max(240).default(3),
  correctionMinutesPerOccurrence: z.number().min(0).max(240).default(0),
  quietWeekMinutes: z.number().min(0).max(240).default(0),
  quietWeekShare: z.number().min(0).max(1).default(0.25),
});
export const ProposeReplacementInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  scope: OpaqueIdSchema,
  costs: ReplacementCostSchema.prefault({}),
});
export const StartReplacementInputSchema = Envelope.extend({ scope: OpaqueIdSchema });
export const RecordReplacementObservationInputSchema = Envelope.extend({
  scope: OpaqueIdSchema,
  periodKey: z.string().min(1).max(40),
  origin: z.enum(['AT_COMMITMENT', 'DURING_PREPARATION', 'MISSING']),
  beforePreparation: z.boolean(),
  preparationRan: z.boolean(),
  /** Owner only: when the evidence qualifies, apply the new origin. */
  confirmIfQualified: z.boolean().default(false),
});
export const ListReplacementsInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const CreateDecisionRecordInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  periodKey: OpaqueIdSchema,
  selectedPlanKind: z.enum(['current', 'cheapest', 'smallest']).default('smallest'),
  summaryNote: z.string().max(1000).default(''),
});

export const GetDecisionRecordInputSchema = z.object({
  recordId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const ListDecisionRecordsInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const RecordAdjudicationInputSchema = z.object({
  commandId: OpaqueIdSchema,
  reviewId: OpaqueIdSchema,
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
  runId: OpaqueIdSchema,
  periodKey: OpaqueIdSchema,
  obligationId: OpaqueIdSchema,
  subjectId: OpaqueIdSchema.optional(),
  kind: z.enum(['CORRECTION', 'DISCREPANCY_OPEN', 'DISCREPANCY_RESOLVED', 'CONFIRM_MISS', 'CONFIRM_EXTRA']),
  rationale: z.string().min(1).max(1000),
  evidenceRef: z.string().max(500).default(''),
  supersedesId: OpaqueIdSchema.optional(),
});

export const ListAdjudicationsInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  runId: OpaqueIdSchema.optional(),
  mode: EnvironmentModeSchema.default('LIVE'),
  sampleActorId: OpaqueIdSchema.optional(),
});

export const PreviewColdStartInputSchema = z.object({
  mode: z.literal('LIVE').default('LIVE'),
  projectKeys: z.array(z.string().min(1).max(64)).min(1).max(5),
  explicitIssueIds: z.array(OpaqueIdSchema).max(50).optional(),
  groupFieldId: z.string().min(1).max(120).default('components'),
  dateFieldId: z.string().min(1).max(120).default('duedate'),
  statusFieldId: z.string().min(1).max(120).default('status'),
  maxResults: z.number().int().min(1).max(50).default(25),
});

export const RehearseFailureInputSchema = z.object({
  reviewId: OpaqueIdSchema,
  mode: z.literal('SAMPLE').default('SAMPLE'),
  scenario: z.enum(['MISSING_REPLY', 'CANNOT_VERIFY', 'SHARED_STEP_FAILED', 'OWNER_UNAVAILABLE', 'MISSED_FALLBACK_DEADLINE']),
  scope: OpaqueIdSchema.optional(),
  failedStepId: OpaqueIdSchema.optional(),
  advanceMinutes: z.number().int().min(0).max(720).default(15),
  ownerAcknowledged: z.boolean().default(false),
  sampleActorId: OpaqueIdSchema.optional(),
});
