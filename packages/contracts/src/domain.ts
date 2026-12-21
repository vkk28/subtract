import { z } from 'zod';

export const OpaqueIdSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => !/[\r\n\0]/.test(v), 'ID must not contain control characters');

export const IsoInstantSchema = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/));

export const LocalDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD local date');

export const LocalTimeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM 24-hour local time');

export const NonNegIntSchema = z.number().int().min(0).max(1_000_000);
export const PosIntSchema = z.number().int().min(1).max(1_000_000);

export const IanaZoneSchema = z
  .string()
  .min(1)
  .max(100)
  .refine((zone) => {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, 'Invalid IANA time zone');

export const EnvironmentModeSchema = z.enum(['SAMPLE', 'LIVE']);
export type EnvironmentMode = z.infer<typeof EnvironmentModeSchema>;

export const RoleSchema = z.enum([
  'COORDINATOR',
  'PRODUCER',
  'RECIPIENT',
  'FINANCE',
  'BACKUP',
  'EVALUATOR',
  'VIEWER',
]);
export type Role = z.infer<typeof RoleSchema>;

export const DisclosureLevelSchema = z.enum([
  'PRIVATE',
  'SCOPE_ONLY',
  'SHARED_SUMMARY',
  'PUBLIC_PROJECT',
]);
export type DisclosureLevel = z.infer<typeof DisclosureLevelSchema>;

export const SourceOriginSchema = z.enum(['INDEPENDENT', 'REQUIRES_STEP', 'UNKNOWN']);
export type SourceOrigin = z.infer<typeof SourceOriginSchema>;

export const ResponseKindSchema = z.enum(['ITEMS', 'NONE', 'CANNOT_VERIFY', 'PENDING']);
export type ResponseKind = z.infer<typeof ResponseKindSchema>;

export const ProofStatusSchema = z.enum(['OPTIMAL', 'BEST_FOUND', 'UNRESOLVED', 'INFEASIBLE']);
export type ProofStatus = z.infer<typeof ProofStatusSchema>;

export const EvidenceClassSchema = z.enum([
  'CURRENT_STATE',
  'HISTORY_EVENT',
  'TARGETED_REPLY',
  'FULL_PACK',
  'INDEPENDENT_CONFIRMATION',
  'SYSTEM_DELIVERABLE',
  'SIGN_OFF',
]);
export type EvidenceClass = z.infer<typeof EvidenceClassSchema>;

export const CadenceSchema = z.enum(['WEEKLY', 'MONTHLY_CLOSE', 'BIWEEKLY', 'AD_HOC']);
export type Cadence = z.infer<typeof CadenceSchema>;

export const AutomationModeSchema = z.enum(['FULL', 'CHECK', 'SKIP']);
export type AutomationMode = z.infer<typeof AutomationModeSchema>;

export const TrialStateSchema = z.enum([
  'DRAFT',
  'PARALLEL',
  'NEEDS_REVIEW',
  'AWAITING_APPROVAL',
  'STAGING',
  'ACTIVE',
  'EVALUATING',
  'RECOVERING',
  'REVIEWING_OUTCOME',
  'CLOSED',
  'RESTORED',
  'EXPIRED',
]);
export type TrialState = z.infer<typeof TrialStateSchema>;

export const ActionStatusSchema = z.enum([
  'PENDING',
  'DISPATCHED',
  'VERIFIED',
  'UNCERTAIN',
  'FAILED',
  'RESTORED',
  'SUPERSEDED',
]);
export type ActionStatus = z.infer<typeof ActionStatusSchema>;

export const ObligationKindSchema = z.enum([
  'CURRENT_STATE_EQUALS',
  'CHANGED_IN_WINDOW',
  'UNCONFIRMED_FACT',
  'DELIVERABLE_PRESENT',
]);
export type ObligationKind = z.infer<typeof ObligationKindSchema>;

export const ParticipantSchema = z.object({
  actorId: OpaqueIdSchema,
  displayName: z.string().min(1).max(160),
  roles: z.array(RoleSchema).min(1),
  scopes: z.array(OpaqueIdSchema).default([]),
  disclosureLevel: DisclosureLevelSchema.default('SHARED_SUMMARY'),
  available: z.boolean().default(true),
  isBackupFor: z.array(OpaqueIdSchema).default([]),
});
export type Participant = z.infer<typeof ParticipantSchema>;

export const FieldMapSchema = z.object({
  statusFieldId: z.string().min(1).default('status'),
  blockedStatusIds: z.array(z.string().min(1)).default(['Blocked']),
  trackedDateFieldId: z.string().min(1).default('promised'),
  trackedDateFieldName: z.string().min(1).default('Promised date'),
  scopeFieldId: z.string().min(1).default('region'),
  customerKeyFieldId: z.string().optional(),
  firstAssignmentCounts: z.boolean().default(false),
  clearingCounts: z.boolean().default(true),
  confirmed: z.boolean().default(false),
  confirmedBy: OpaqueIdSchema.optional(),
  confirmedAt: IsoInstantSchema.optional(),
});
export type FieldMap = z.infer<typeof FieldMapSchema>;

export const WorkStepSchema = z.object({
  id: OpaqueIdSchema,
  label: z.string().min(1).max(200),
  description: z.string().max(1000).default(''),
  owner: OpaqueIdSchema,
  role: RoleSchema.default('PRODUCER'),
  scope: OpaqueIdSchema.optional(),
  minutes: NonNegIntSchema,
  elapsedMinutes: NonNegIntSchema,
  prerequisiteIds: z.array(OpaqueIdSchema).default([]),
  sharedCostKey: z.string().optional(),
  available: z.boolean().default(true),
  isCurrent: z.boolean().default(false),
  kind: z.enum(['PREP', 'CHECK', 'DELIVERY', 'ORIGINAL_OUTPUT', 'SIGN_OFF', 'OTHER']).default('PREP'),
  audience: z.array(OpaqueIdSchema).default([]),
  factOutputs: z.array(OpaqueIdSchema).default([]),
  instructionTemplate: z.string().max(2000).optional(),
  setupMinutes: NonNegIntSchema.default(0),
});
export type WorkStep = z.infer<typeof WorkStepSchema>;

export const ChoiceOptionSchema = z.object({
  id: OpaqueIdSchema,
  label: z.string().min(1).max(160),
  mode: z.enum(['skip', 'check', 'full', 'delivery', 'custom']).default('custom'),
  stepIds: z.array(OpaqueIdSchema).default([]),
  /** If true, selecting this option is considered an original retained output (forces full inputs when declared). */
  isOriginalOutput: z.boolean().default(false),
  /** Option-level required choices in other groups, e.g. { "west": "full" } or { "*": "full" } for scoped producer groups. */
  requiresGroupModes: z.record(z.string(), z.enum(['skip', 'check', 'full', 'delivery', 'custom'])).prefault({}),
  /** Whether this option is currently active in the baseline routine. */
  isBaseline: z.boolean().default(false),
  /** Optional delivery method identifier for structured display. */
  deliveryMethod: z.enum(['both', 'slide', 'digest', 'snapshot', 'history', 'custom']).optional(),
});
export type ChoiceOption = z.infer<typeof ChoiceOptionSchema>;

export const ChoiceGroupSchema = z.object({
  id: OpaqueIdSchema,
  label: z.string().min(1).max(160),
  kind: z.enum(['SCOPE_INPUT', 'DELIVERY', 'CONTROL', 'OTHER']).default('SCOPE_INPUT'),
  scope: OpaqueIdSchema.optional(),
  options: z.array(ChoiceOptionSchema).min(1),
});
export type ChoiceGroup = z.infer<typeof ChoiceGroupSchema>;

export const SourceRuleSchema = z.object({
  id: OpaqueIdSchema,
  field: z.string().min(1).max(120),
  scope: OpaqueIdSchema,
  subjectExceptionId: OpaqueIdSchema.optional(),
  origin: SourceOriginSchema,
  requiredStepIds: z.array(OpaqueIdSchema).default([]),
  owner: OpaqueIdSchema,
  sourceReference: z.string().max(500).default(''),
  rationale: z.string().max(1000).default(''),
  effectiveFrom: LocalDateSchema.optional(),
  effectiveTo: LocalDateSchema.optional(),
  sourceRevision: z.string().max(120).optional(),
  confirmed: z.boolean().default(false),
  confirmedBy: OpaqueIdSchema.optional(),
  confirmedAt: IsoInstantSchema.optional(),
  /** If true, this field cannot be verified by an independent event alone without an approved alternative. */
  isPrivateSource: z.boolean().default(false),
});
export type SourceRule = z.infer<typeof SourceRuleSchema>;

export const EvidenceRouteSchema = z.object({
  id: OpaqueIdSchema,
  label: z.string().min(1).max(200),
  outputFactKey: z.string().min(1).max(240),
  prerequisiteFactKeys: z.array(z.string().min(1).max(240)).default([]),
  requiredStepIds: z.array(OpaqueIdSchema).default([]),
  /** Source rules that must be supported (INDEPENDENT or their required steps retained) for this route to hold. */
  requiredSourceRuleIds: z.array(OpaqueIdSchema).default([]),
  /** If true, the route also works when a requiredSourceRule is UNKNOWN? No: only when explicitly separate (e.g. a check route doesn't require the field's sourceRule). */
  scope: OpaqueIdSchema,
  allowedAudiences: z.array(OpaqueIdSchema).default([]),
  evidenceClass: EvidenceClassSchema,
  confirmed: z.boolean().default(true),
  confirmedBy: OpaqueIdSchema.optional(),
  confirmedAt: IsoInstantSchema.optional(),
  owner: OpaqueIdSchema.optional(),
  /** If false, this route requires owner confirmation before being eligible for an approved plan. */
  requiresOwnerConfirmation: z.boolean().default(false),
  /** Optional disclosure level of the evidence backing this route. */
  disclosureLevel: DisclosureLevelSchema.default('SHARED_SUMMARY'),
  /** For actual-fact replay: if this route depends on a targeted human reply for this scope. */
  requiresReplyForScope: z.boolean().default(false),
  /** Optional tag identifying which source field it conveys during replay. */
  conveysField: z.string().optional(),
  /** Marks a route that is purely derived from another artifact (no independent corroboration). */
  derivedFromArtifactId: z.string().optional(),
  /** Marks whether this route requires a specific source condition (e.g. 'INDEPENDENT_OR_RETAINED'). */
  sourceCondition: z.enum(['ANY', 'SOURCE_RULE_SUPPORTED', 'INDEPENDENT_ONLY']).default('ANY'),
  /** Optional period applicability ('ALL', 'CLOSE_ONLY', 'ORDINARY_ONLY'). */
  periodFilter: z.enum(['ALL', 'CLOSE_ONLY', 'ORDINARY_ONLY']).default('ALL'),
});
export type EvidenceRoute = z.infer<typeof EvidenceRouteSchema>;

/**
 * Occurrence-level applicability of a requirement, resolved in the routine's local calendar.
 * - EVERY_OCCURRENCE: every scheduled occurrence (e.g. every Friday)
 * - BIWEEKLY: every second occurrence counted from `anchorDate` (required)
 * - CLOSE_ONLY / ORDINARY_ONLY: by the routine's close rule
 * - EXPLICIT_DATES: only the listed local dates (ad hoc requests; at least one date required)
 * `exceptDates` removes individual occurrences (holidays, agreed exceptions).
 */
export const RequirementScheduleSchema = z.object({
  kind: z.enum(['EVERY_OCCURRENCE', 'BIWEEKLY', 'CLOSE_ONLY', 'ORDINARY_ONLY', 'EXPLICIT_DATES']),
  anchorDate: LocalDateSchema.optional(),
  dates: z.array(LocalDateSchema).default([]),
  exceptDates: z.array(LocalDateSchema).default([]),
});
export type RequirementSchedule = z.infer<typeof RequirementScheduleSchema>;

export const RequirementSchema = z.object({
  id: OpaqueIdSchema,
  label: z.string().min(1).max(200),
  recipientRole: RoleSchema,
  recipientActorId: OpaqueIdSchema.optional(),
  audience: OpaqueIdSchema,
  use: z.string().min(1).max(500),
  scope: OpaqueIdSchema,
  predicate: z.string().min(1).max(200),
  /** The fact key in the evidence closure that satisfies this requirement's capability coverage. */
  requiredFactKey: z.string().min(1).max(240),
  cadence: CadenceSchema,
  /** When true, only applies on close periods (e.g. Finance monthly close). */
  closeOnly: z.boolean().default(false),
  /** When true, applies only on ordinary (non-close) periods. */
  ordinaryOnly: z.boolean().default(false),
  requiredEvidenceClasses: z.array(EvidenceClassSchema).default([]),
  freshnessMinutes: NonNegIntSchema.optional(),
  hardControl: z.boolean().default(false),
  permittedAudiences: z.array(OpaqueIdSchema).default([]),
  confirmed: z.boolean().default(true),
  confirmedBy: OpaqueIdSchema.optional(),
  confirmedAt: IsoInstantSchema.optional(),
  expiresAt: IsoInstantSchema.optional(),
  /** Optional link to an obligation evaluated during replay. */
  obligationId: OpaqueIdSchema.optional(),
  /** Optional origin metadata (e.g. Confluence binding or Graph discovery). */
  sourceRef: z.string().max(500).optional(),
  /** Optional active flag for what-if / optional deliverables (e.g. G15). */
  active: z.boolean().default(true),
  /** Optional occurrence schedule. When present it takes precedence over closeOnly/ordinaryOnly. */
  schedule: RequirementScheduleSchema.optional(),
  /** Accountable owner who must confirm changes to this requirement (defaults to recipientActorId). */
  ownerActorId: OpaqueIdSchema.optional(),
});
export type Requirement = z.infer<typeof RequirementSchema>;

export const ObligationSpecSchema = z.object({
  id: OpaqueIdSchema,
  label: z.string().min(1).max(160),
  kind: ObligationKindSchema,
  field: z.string().min(1).max(120),
  /** For CURRENT_STATE_EQUALS or UNCONFIRMED_FACT. */
  targetValue: z.string().optional(),
  /** Value type for normalization and comparison. */
  valueType: z.enum(['STRING', 'DATE', 'BOOLEAN']).default('STRING'),
  /** Predicate name matching Requirement.predicate for linking coverage. */
  predicate: z.string().min(1).max(200),
  /** Whether a reply covering the scope supplies matching subject IDs for this obligation. */
  acceptsTargetedReply: z.boolean().default(false),
  /** Whether history/field changes are counted only if the delivery plan supports the history evidence route for that scope. */
  requiresHistoryRoute: z.boolean().default(false),
  /** Prefix of required fact key for per-scope coverage check, combined as `${factKeyPrefix}:${scope}`. */
  factKeyPrefix: z.string().min(1).max(200),
  /** For UNCONFIRMED_FACT: if the field is masked/unknown, treat the subject as needing verification (flagged). */
  treatUnknownAsFlagged: z.boolean().default(false),
  /** For CHANGED_IN_WINDOW: whether assigning a previously null date counts. */
  firstAssignmentCounts: z.boolean().default(false),
  /** For CHANGED_IN_WINDOW: whether clearing an existing date counts. */
  clearingCounts: z.boolean().default(true),
  /** Only required on close periods? */
  closeOnly: z.boolean().default(false),
  /** Whether this is evaluated as a weekly/ordinary list comparison (true) or close-only control (false). */
  includeInListComparison: z.boolean().default(true),
});
export type ObligationSpec = z.infer<typeof ObligationSpecSchema>;

export const SubjectSchema = z.object({
  id: OpaqueIdSchema,
  key: z.string().min(1).max(120),
  label: z.string().min(1).max(200),
  scope: OpaqueIdSchema,
  permittedReference: z.string().min(1).max(120),
  metadata: z.record(z.string(), z.string()).prefault({}),
});
export type Subject = z.infer<typeof SubjectSchema>;

export const EventRecordSchema = z.object({
  id: OpaqueIdSchema,
  subjectId: OpaqueIdSchema,
  source: z.string().min(1).max(120).default('jira'),
  sourceRevision: z.string().min(1).max(160),
  entryPosition: NonNegIntSchema.default(0),
  field: z.string().min(1).max(120),
  oldValue: z.string().nullable().default(null),
  newValue: z.string().nullable(),
  /** When the underlying business event occurred (UTC ISO). */
  occurredAt: IsoInstantSchema.optional(),
  /** When the event became observable in the source system (UTC ISO). */
  observableAt: IsoInstantSchema,
  /** When the producer attested to it (UTC ISO), if applicable. */
  attestedAt: IsoInstantSchema.optional(),
  /** When SUBTRACT fetched it (UTC ISO). */
  recordedAt: IsoInstantSchema,
  /** Optional explicit source rule ID. If absent, resolved from (field, subject.scope, subjectId). */
  sourceRuleId: OpaqueIdSchema.optional(),
  /** Authoritative tie-break sequence within the same instant/revision. Null when order is indeterminate. */
  sourceSequence: z.number().int().nullable().default(0),
  authorId: OpaqueIdSchema.optional(),
  /** If true, this event is derived solely from another event/artifact ID (e.g. copied comment). */
  derivedFromEventId: OpaqueIdSchema.optional(),
  /** If true, an independent absolute observation of current state (can resolve a masked state). */
  isIndependentAbsoluteObservation: z.boolean().default(false),
});
export type EventRecord = z.infer<typeof EventRecordSchema>;

export const BaselineFieldValueSchema = z.object({
  value: z.string().nullable(),
  unknown: z.boolean().default(false),
  sourceRuleId: OpaqueIdSchema.optional(),
  sourceOrigin: SourceOriginSchema.default('INDEPENDENT'),
  reason: z.string().optional(),
});
export type BaselineFieldValue = z.infer<typeof BaselineFieldValueSchema>;

export const BaselineStateSchema = z.object({
  asOf: IsoInstantSchema,
  /** Map of subjectId -> field -> BaselineFieldValue */
  values: z.record(z.string(), z.record(z.string(), BaselineFieldValueSchema)),
  source: z.enum(['SNAPSHOT', 'REVERSED_CHANGELOG', 'FIXTURE', 'UNKNOWN']).default('SNAPSHOT'),
  complete: z.boolean().default(true),
  missingReasons: z.array(z.string()).default([]),
});
export type BaselineState = z.infer<typeof BaselineStateSchema>;

export const TargetedResponseSchema = z.object({
  id: OpaqueIdSchema,
  periodKey: OpaqueIdSchema,
  scope: OpaqueIdSchema,
  obligationId: OpaqueIdSchema.optional(),
  expectedRespondent: OpaqueIdSchema,
  submittedBy: OpaqueIdSchema.nullable().default(null),
  kind: ResponseKindSchema,
  /** Only approved/permitted subject IDs; private notes are never stored here. */
  subjectIds: z.array(OpaqueIdSchema).default([]),
  coveredFrom: IsoInstantSchema.optional(),
  coveredThrough: IsoInstantSchema.nullable().default(null),
  submittedAt: IsoInstantSchema.nullable().default(null),
  /** Timestamp of underlying source evidence, if known (used to reject backdated/stale evidence). */
  sourceEvidenceAt: IsoInstantSchema.nullable().default(null),
  evidencePointer: z.string().max(500).default(''),
  /** Optional synthetic flag indicating sample default empty reply. Never set in live mode. */
  isFixtureDefault: z.boolean().default(false),
  /**
   * GROUP_CONFIRMED: the respondent reviewed the whole scoped list (required for completeness).
   * ITEM_DRAFT: an answer about one or more items only; never completes the group.
   */
  confirmation: z.enum(['GROUP_CONFIRMED', 'ITEM_DRAFT']).default('GROUP_CONFIRMED'),
  /** Subjects the respondent explicitly reviewed when confirming the group. */
  reviewedSubjectIds: z.array(OpaqueIdSchema).default([]),
  /** Previous reply this one corrects (correction history is retained). */
  supersedesId: OpaqueIdSchema.optional(),
});
export type TargetedResponse = z.infer<typeof TargetedResponseSchema>;

export const PeriodWindowSchema = z.object({
  key: OpaqueIdSchema,
  localDate: LocalDateSchema,
  previousCutoff: IsoInstantSchema,
  cutoff: IsoInstantSchema,
  deliveryDeadline: IsoInstantSchema,
  isClose: z.boolean(),
  zone: IanaZoneSchema,
});
export type PeriodWindow = z.infer<typeof PeriodWindowSchema>;

export const PeriodSpecSchema = PeriodWindowSchema.extend({
  frozenPopulation: z.array(OpaqueIdSchema),
  populationConfirmed: z.boolean().default(true),
  sourceCursors: z.record(z.string(), z.string()).prefault({}),
  completeness: z.enum(['COMPLETE', 'INCOMPLETE', 'PARTIAL_ACCESS', 'PENDING']).default('COMPLETE'),
  missingReasons: z.array(z.string()).default([]),
  missingSubjectIds: z.array(OpaqueIdSchema).default([]),
});
export type PeriodSpec = z.infer<typeof PeriodSpecSchema>;

export const DiscoveryLinkSchema = z.object({
  id: OpaqueIdSchema,
  sourceSystem: z.enum(['TEAMWORK_GRAPH', 'CONFLUENCE', 'JIRA', 'MANUAL']),
  queryName: z.string().optional(),
  fromAri: z.string().min(1).max(300),
  toAri: z.string().min(1).max(300),
  toType: z.enum(['JIRA_ISSUE', 'CONFLUENCE_PAGE', 'USER', 'EXTERNAL_CHECKLIST']),
  toTitle: z.string().min(1).max(300),
  relationship: z.string().min(1).max(120),
  ownerActorId: OpaqueIdSchema.optional(),
  ownerDisplayName: z.string().optional(),
  status: z.enum(['SUGGESTED', 'CONFIRMED_BINDING', 'CONFIRMED_CLOSE_ONLY', 'DISMISSED', 'INACCESSIBLE']).default('SUGGESTED'),
  suggestedCadence: CadenceSchema.optional(),
  confirmedBy: OpaqueIdSchema.optional(),
  confirmedAt: IsoInstantSchema.optional(),
  disclosureLevel: DisclosureLevelSchema.default('SHARED_SUMMARY'),
  sourceUrl: z.string().max(500).optional(),
  pageVersion: PosIntSchema.optional(),
});
export type DiscoveryLink = z.infer<typeof DiscoveryLinkSchema>;

export const ConfluenceBindingSchema = z.object({
  id: OpaqueIdSchema,
  pageId: OpaqueIdSchema,
  pageVersion: PosIntSchema,
  pageTitle: z.string().min(1).max(300),
  spaceKey: z.string().optional(),
  selectedText: z.string().min(1).max(2000),
  contextBefore: z.string().max(300).default(''),
  contextAfter: z.string().max(300).default(''),
  occurrenceIndex: NonNegIntSchema.default(0),
  textFingerprint: z.string().min(1).max(128),
  requirementId: OpaqueIdSchema.optional(),
  /** Specific requirements this passage governs (a binding never selects requirements by category). */
  requirementIds: z.array(OpaqueIdSchema).default([]),
  /** Accountable owner of the passage (page owner or delegated requirement owner). */
  ownerActorId: OpaqueIdSchema.optional(),
  /** Lifecycle of the binding. */
  status: z.enum(['UNBOUND', 'SUGGESTED', 'PROPOSED', 'CONFIRMED', 'NEEDS_REVIEW', 'DISMISSED']).default('PROPOSED'),
  /** Schedule the passage currently states for the bound requirements. */
  schedule: RequirementScheduleSchema.optional(),
  effectiveFrom: LocalDateSchema.optional(),
  confirmedBy: OpaqueIdSchema.optional(),
  confirmedAt: IsoInstantSchema.optional(),
  agreementVersion: NonNegIntSchema.default(0),
  history: z
    .array(
      z.object({
        at: IsoInstantSchema,
        actorId: OpaqueIdSchema,
        action: z.string().min(1).max(60),
        pageVersion: PosIntSchema.optional(),
        note: z.string().max(300).default(''),
      }),
    )
    .default([]),
  boundBy: OpaqueIdSchema,
  boundAt: IsoInstantSchema,
  needsReconfirmation: z.boolean().default(false),
  disclosureLevel: DisclosureLevelSchema.default('SHARED_SUMMARY'),
});
export type ConfluenceBinding = z.infer<typeof ConfluenceBindingSchema>;

export const RecoveryPolicySchema = z.object({
  bufferMinutes: NonNegIntSchema.default(15),
  verificationMinutes: NonNegIntSchema.default(0),
  leadCheckOffsetMinutes: NonNegIntSchema.default(15),
  backupOwnerId: OpaqueIdSchema.optional(),
  manualFallbackInstruction: z.string().max(2000).default(''),
  workingWindowStart: LocalTimeSchema.default('08:00'),
  workingWindowEnd: LocalTimeSchema.default('18:00'),
});
export type RecoveryPolicy = z.infer<typeof RecoveryPolicySchema>;

/** The agreed independent test, recorded before any outcome or recommendation is shown (§9). */
export const ValidationPlanSchema = z.object({
  expectedPeriodKeys: z.array(OpaqueIdSchema).default([]),
  actionTypes: z.array(OpaqueIdSchema).default([]),
  recipients: z.array(OpaqueIdSchema).default([]),
  evidenceRequirements: z.string().max(1000).default(''),
  /** Periods reserved for a genuine exception; never used to tune a plan. */
  heldOutPeriodKeys: z.array(OpaqueIdSchema).default([]),
  /** The team's best manual redesign, recorded before the recommendation is shown. */
  manualAlternative: z
    .object({
      label: z.string().min(1).max(200),
      minutesPerOccurrence: z.array(NonNegIntSchema).max(52).default([]),
      recordedBy: OpaqueIdSchema,
      recordedAt: IsoInstantSchema,
    })
    .optional(),
  recordedBy: OpaqueIdSchema,
  recordedAt: IsoInstantSchema,
});
export type ValidationPlan = z.infer<typeof ValidationPlanSchema>;

export const ConcernSchema = z.object({
  id: OpaqueIdSchema,
  actorId: OpaqueIdSchema,
  scope: OpaqueIdSchema.optional(),
  /** What decision, affected work and deadline the reporter still depends on. */
  decision: z.string().max(300).default(''),
  affectedWork: z.string().max(300).default(''),
  deadline: z.string().max(60).default(''),
  message: z.string().min(1).max(1000),
  raisedAt: IsoInstantSchema,
  status: z.enum(['OPEN', 'RESOLVED']).default('OPEN'),
  resolvedBy: OpaqueIdSchema.optional(),
  resolvedAt: IsoInstantSchema.optional(),
  resolution: z.string().max(500).optional(),
});
export type Concern = z.infer<typeof ConcernSchema>;

export const RoutineConfigSchema = z.object({
  schemaVersion: PosIntSchema.default(1),
  id: OpaqueIdSchema,
  version: PosIntSchema.default(1),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).default(''),
  domain: z.enum(['COMMERCIAL', 'HR', 'CUSTOM']).default('COMMERCIAL'),
  coordinatorId: OpaqueIdSchema,
  sourceProjectKeys: z.array(z.string().min(1).max(64)).default([]),
  sourceProjectIds: z.array(OpaqueIdSchema).default([]),
  anchor: z
    .object({
      kind: z.enum(['JIRA_PROJECT', 'JIRA_ISSUE', 'CONFLUENCE_PAGE', 'SAMPLE']),
      id: OpaqueIdSchema,
      key: z.string().optional(),
      title: z.string().optional(),
    })
    .optional(),
  targetProjectKey: z.string().optional(),
  targetIssueTypeId: z.string().optional(),
  correlationLabelPrefix: z.string().default('subtract-ref'),
  fieldMap: FieldMapSchema.prefault({}),
  zone: IanaZoneSchema.default('UTC'),
  dayOfWeek: z.number().int().min(1).max(7).default(5), // 5 = Friday (ISO)
  cutoff: LocalTimeSchema.default('13:00'),
  delivery: LocalTimeSchema.default('17:00'),
  closeRule: z.enum(['LAST_OCCURRENCE_OF_MONTH', 'NONE', 'EXPLICIT']).default('LAST_OCCURRENCE_OF_MONTH'),
  explicitCloseDates: z.array(LocalDateSchema).default([]),
  urgentExceptionPolicy: z.string().max(1000).default('Escalate immediately to coordinator and account lead; do not wait for Friday.'),
  participants: z.array(ParticipantSchema).min(1),
  scopes: z.array(z.object({ id: OpaqueIdSchema, label: z.string().min(1).max(160), ownerId: OpaqueIdSchema.optional() })).min(1),
  steps: z.array(WorkStepSchema).min(1),
  choiceGroups: z.array(ChoiceGroupSchema).min(1),
  sourceRules: z.array(SourceRuleSchema).default([]),
  routes: z.array(EvidenceRouteSchema).default([]),
  requirements: z.array(RequirementSchema).default([]),
  obligations: z.array(ObligationSpecSchema).default([]),
  subjects: z.array(SubjectSchema).default([]),
  recoveryPolicy: RecoveryPolicySchema.prefault({}),
  discoveryLinks: z.array(DiscoveryLinkSchema).default([]),
  confluenceBindings: z.array(ConfluenceBindingSchema).default([]),
  retentionDays: z.number().int().min(1).max(3650).default(90),
  /** Whether Jira transition holds are allowed (default false: app-owned instructions only). */
  allowWorkflowTransitions: z.boolean().default(false),
  /** Optional custom calendar of historical periods. */
  scenarioKey: z.string().optional(),
  validationPlan: ValidationPlanSchema.optional(),
  /** "I still use this" reports; open ones pause affected reductions until resolved (§14). */
  concerns: z.array(ConcernSchema).default([]),
});
export type RoutineConfig = z.infer<typeof RoutineConfigSchema>;

export const ReferenceEntrySchema = z.object({
  periodKey: OpaqueIdSchema,
  /** Map of obligationId -> expected subject IDs (deduplicated). */
  expectedByObligation: z.record(z.string(), z.array(OpaqueIdSchema)),
  adjudicatedBy: OpaqueIdSchema.optional(),
  adjudicatedAt: IsoInstantSchema.optional(),
  notes: z.string().max(500).optional(),
});
export type ReferenceEntry = z.infer<typeof ReferenceEntrySchema>;

export const SealedReferenceSetSchema = z.object({
  id: OpaqueIdSchema,
  routineId: OpaqueIdSchema,
  sealedBy: OpaqueIdSchema,
  sealedAt: IsoInstantSchema,
  entries: z.array(ReferenceEntrySchema),
});
export type SealedReferenceSet = z.infer<typeof SealedReferenceSetSchema>;

export const RoleSignatureSchema = z.object({
  role: RoleSchema,
  scope: OpaqueIdSchema.optional(),
  requiredActorId: OpaqueIdSchema,
  signedBy: OpaqueIdSchema.nullable().default(null),
  signedAt: IsoInstantSchema.nullable().default(null),
  planHash: z.string().min(1),
  cycleKey: OpaqueIdSchema,
  commandId: OpaqueIdSchema.optional(),
  withdrawnAt: IsoInstantSchema.nullable().default(null),
  withdrawalReason: z.string().max(500).optional(),
});
export type RoleSignature = z.infer<typeof RoleSignatureSchema>;

export const ActionKindSchema = z.enum([
  'STAGE_REVIEW_TASK',
  'STAGE_CHECK_TASK',
  'CREATE_FOLLOW_UP',
  'LINK_ISSUE',
  'HOLD_INSTRUCTION',
  'RESTORE_INSTRUCTION',
  'RESTORE_TRANSITION',
]);
export type ActionKind = z.infer<typeof ActionKindSchema>;

export const ActionIntentSchema = z.object({
  actionId: OpaqueIdSchema,
  effectKey: OpaqueIdSchema,
  kind: ActionKindSchema,
  obligationId: OpaqueIdSchema.optional(),
  subjectId: OpaqueIdSchema.optional(),
  scope: OpaqueIdSchema.optional(),
  projectKey: z.string().min(1),
  issueTypeId: z.string().min(1),
  summary: z.string().min(1).max(255),
  description: z.string().max(10000),
  assigneeId: OpaqueIdSchema.nullable(),
  dueDate: LocalDateSchema.optional(),
  correlationMarker: z.string().min(1).max(160),
  disclosureLevel: DisclosureLevelSchema,
  linkToIssueId: z.string().optional(),
  status: ActionStatusSchema,
  externalIssueId: z.string().optional(),
  externalIssueKey: z.string().optional(),
  attempts: NonNegIntSchema.default(0),
  lastAttemptAt: IsoInstantSchema.optional(),
  verifiedAt: IsoInstantSchema.optional(),
  acknowledgedBy: OpaqueIdSchema.optional(),
  acknowledgedAt: IsoInstantSchema.optional(),
  contactedAt: IsoInstantSchema.optional(),
  errorCode: z.string().optional(),
  errorMessage: z.string().optional(),
  priorWorkflowState: z.string().optional(),
  candidateMatches: z.array(z.object({ id: z.string(), key: z.string(), summary: z.string() })).default([]),
  /** Creation is tracked separately from verification and linking. */
  creation: z.object({ createdAt: IsoInstantSchema }).optional(),
  link: z.object({ required: z.boolean(), linked: z.boolean() }).optional(),
  /** Server-owned preview this effect was authorized from. */
  previewId: z.string().max(128).optional(),
  /** Human confirmation of customer contact is separate from acknowledgment (never automatic). */
  contactConfirmedBy: OpaqueIdSchema.optional(),
});
export type ActionIntent = z.infer<typeof ActionIntentSchema>;

export const InstructionAckSchema = z.object({
  actorId: OpaqueIdSchema,
  role: RoleSchema,
  scope: OpaqueIdSchema.optional(),
  mode: AutomationModeSchema,
  acknowledgedAt: IsoInstantSchema.nullable().default(null),
  revokedAt: IsoInstantSchema.nullable().default(null),
  resumeAcknowledgedAt: IsoInstantSchema.nullable().default(null),
  instructionText: z.string().max(2000),
});
export type InstructionAck = z.infer<typeof InstructionAckSchema>;

export const TrialControlDataSchema = z.object({
  schemaVersion: PosIntSchema.default(1),
  cycleKey: OpaqueIdSchema,
  periodWindow: PeriodWindowSchema,
  routineVersion: PosIntSchema,
  planHash: z.string().min(1),
  planKey: z.string().min(1),
  planMinutes: NonNegIntSchema,
  baselineMinutes: NonNegIntSchema,
  selectedChoices: z.record(z.string(), OpaqueIdSchema),
  modeByScope: z.record(z.string(), AutomationModeSchema),
  /** Explicit instruction authority flag, strictly separate from cycle bookkeeping! */
  instructionsValid: z.boolean().default(false),
  instructionsRevokedScopes: z.array(OpaqueIdSchema).default([]),
  proposedBy: OpaqueIdSchema,
  proposedAt: IsoInstantSchema,
  expiresAt: IsoInstantSchema,
  latestFallbackStart: IsoInstantSchema,
  checkGateAt: IsoInstantSchema,
  recoveryOwnerId: OpaqueIdSchema,
  manualFallbackInstruction: z.string().max(2000),
  signatures: z.array(RoleSignatureSchema).default([]),
  instructionAcks: z.array(InstructionAckSchema).default([]),
  actionIntents: z.array(ActionIntentSchema).default([]),
  parallelRunId: OpaqueIdSchema.optional(),
  parallelPassed: z.boolean().default(false),
  evaluationRunId: OpaqueIdSchema.optional(),
  confirmedCaseIds: z.record(z.string(), z.array(OpaqueIdSchema)).prefault({}),
  recoveryReason: z.string().max(1000).optional(),
  restoredScopes: z.array(OpaqueIdSchema).default([]),
  /** Shared steps reported as failed or unavailable during the cycle; every group depending on them loses authority. */
  failedStepIds: z.array(OpaqueIdSchema).default([]),
  /** Distinct recovery facts per group: instruction revoked, owner notified, work resumed. */
  recoveryLog: z
    .array(
      z.object({
        scope: OpaqueIdSchema,
        fact: z.enum(['INSTRUCTION_REVOKED', 'OWNER_NOTIFIED', 'WORK_RESUMED']),
        at: IsoInstantSchema,
        by: OpaqueIdSchema,
        reason: z.string().max(500).default(''),
      }),
    )
    .default([]),
  escalated: z.boolean().default(false),
  escalationReason: z.string().max(1000).optional(),
  flaggedConcerns: z
    .array(
      z.object({
        id: OpaqueIdSchema,
        actorId: OpaqueIdSchema,
        scope: OpaqueIdSchema.optional(),
        message: z.string().max(1000),
        raisedAt: IsoInstantSchema,
      }),
    )
    .default([]),
  acceptedCommandIds: z.array(OpaqueIdSchema).default([]),
  pendingAuditIds: z.array(OpaqueIdSchema).default([]),
  blockReasons: z.array(z.string()).default([]),
  closedAt: IsoInstantSchema.optional(),
  disposition: z.enum(['COMPLETED', 'RESTORED', 'EXPIRED', 'REJECTED', 'SUPERSEDED']).optional(),
});
export type TrialControlData = z.infer<typeof TrialControlDataSchema>;

export const EffortEntrySchema = z.object({
  id: OpaqueIdSchema,
  routineId: OpaqueIdSchema,
  cycleKey: OpaqueIdSchema,
  sourceKey: z.string().min(1).max(200),
  actorId: OpaqueIdSchema,
  role: RoleSchema,
  scope: OpaqueIdSchema.optional(),
  phase: z.enum(['BASELINE_ESTIMATE', 'SETUP', 'PARALLEL', 'RECURRING', 'RECOVERY', 'CORRECTION', 'COORDINATION', 'MAINTENANCE']),
  category: z.enum(['ESTIMATED', 'MODELED', 'OBSERVED']),
  minutes: NonNegIntSchema,
  evidenceQuality: z.enum(['VERIFIED_WORKLOG', 'SELF_REPORTED', 'ESTIMATE', 'UNCONFIRMED']).default('SELF_REPORTED'),
  note: z.string().max(500).default(''),
  recordedAt: IsoInstantSchema,
});
export type EffortEntry = z.infer<typeof EffortEntrySchema>;

export const AuditEventSchema = z.object({
  id: OpaqueIdSchema,
  routineId: OpaqueIdSchema,
  revision: NonNegIntSchema,
  ordinal: NonNegIntSchema,
  actorId: OpaqueIdSchema,
  operation: z.string().min(1).max(120),
  changedScope: z.string().max(200).default('routine'),
  reason: z.string().max(1000).default(''),
  sourceHashes: z.array(z.string()).default([]),
  result: z.enum(['OK', 'DENIED', 'CONFLICT', 'ERROR', 'UNCERTAIN']),
  summary: z.string().max(500).default(''),
  correlationId: z.string().min(1),
  occurredAt: IsoInstantSchema,
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const JobCheckpointSchema = z.object({
  jobId: OpaqueIdSchema,
  routineId: OpaqueIdSchema,
  routineVersion: PosIntSchema,
  type: z.enum(['CAPTURE_SCOPE', 'CAPTURE_HISTORY', 'REHEARSE', 'RECONCILE', 'MIGRATE']),
  ownerActorId: OpaqueIdSchema,
  periodKey: OpaqueIdSchema.optional(),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'STALE', 'PARTIAL']),
  processedCount: NonNegIntSchema.default(0),
  totalCount: NonNegIntSchema.optional(),
  cursor: z.string().nullable().default(null),
  seenCursors: z.array(z.string()).default([]),
  snapshotId: OpaqueIdSchema.optional(),
  lastError: z.string().max(500).optional(),
  retryCount: NonNegIntSchema.default(0),
  expiresAt: IsoInstantSchema,
  updatedAt: IsoInstantSchema,
  /** Resumable capture state (R02): everything needed to resume exactly this capture after reload. */
  capture: z
    .object({
      captureId: OpaqueIdSchema,
      queryDigest: z.string().min(1),
      projectKeys: z.array(z.string()).default([]),
      explicitIssueIds: z.array(OpaqueIdSchema).default([]),
      fieldIds: z.array(z.string()).default([]),
      changelogFieldIds: z.array(z.string()).default([]),
      historyWeeks: z.number().int().min(1).max(26).default(1),
      boundaryAt: IsoInstantSchema,
      includeWorklogs: z.boolean().default(false),
      phase: z.enum(['ISSUES', 'CHANGELOG', 'WORKLOG', 'FINALIZE', 'DONE', 'CANCELLED']).default('ISSUES'),
      issuePage: NonNegIntSchema.default(0),
      issueCursor: z.string().nullable().default(null),
      issuesDone: z.boolean().default(false),
      changelogPart: NonNegIntSchema.default(0),
      changelogCursor: z.string().nullable().default(null),
      pendingChangelogIssueIds: z.array(OpaqueIdSchema).default([]),
      worklogPart: NonNegIntSchema.default(0),
      pendingWorklogIssueIds: z.array(OpaqueIdSchema).default([]),
      seenChangelogCursors: z.array(z.string()).default([]),
      expectedTotal: NonNegIntSchema.nullable().default(null),
      counts: z
        .object({
          issues: NonNegIntSchema.default(0),
          restricted: NonNegIntSchema.default(0),
          managedExcluded: NonNegIntSchema.default(0),
          events: NonNegIntSchema.default(0),
          worklogs: NonNegIntSchema.default(0),
        })
        .prefault({}),
      completeness: z.enum(['COMPLETE', 'INCOMPLETE', 'PARTIAL_ACCESS', 'PENDING', 'EMPTY']).optional(),
      reasons: z.array(z.string()).default([]),
    })
    .optional(),
});
export type JobCheckpoint = z.infer<typeof JobCheckpointSchema>;
