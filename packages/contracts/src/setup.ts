import { z } from 'zod';
import {
  FieldMapSchema,
  IanaZoneSchema,
  LocalDateSchema,
  LocalTimeSchema,
  NonNegIntSchema,
  OpaqueIdSchema,
  RoleSchema,
  SourceOriginSchema,
} from './domain';

/**
 * The four setup questions (§6) captured as data. A pure builder turns these answers into a
 * RoutineConfig, so a new team creates a multi-owner routine from its own data through normal forms.
 *
 * 1. Who uses this report?        -> recipients, decisions, close controls
 * 2. Who supplies it?             -> groups (with real owners, backups and field values)
 * 3. What does everyone do today? -> current packs, outputs, alternatives, durations and schedule
 * 4. What would disappear?        -> per-group origin of each tracked field (owner-confirmed or unsure)
 */
export const SetupPersonSchema = z.object({
  actorId: OpaqueIdSchema,
  displayName: z.string().min(1).max(160),
  roles: z.array(RoleSchema).min(1),
  available: z.boolean().default(true),
  backupFor: z.array(OpaqueIdSchema).default([]),
});
export type SetupPerson = z.infer<typeof SetupPersonSchema>;

export const SetupGroupSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/, 'Group IDs use lowercase letters, digits and dashes'),
  label: z.string().min(1).max(120),
  ownerId: OpaqueIdSchema,
  backupOwnerId: OpaqueIdSchema.optional(),
  /** Raw values of the Jira group field that map to this group (case-insensitive; renamed values allowed). */
  fieldValues: z.array(z.string().min(1).max(160)).default([]),
  packLabel: z.string().max(160).optional(),
  packMinutes: NonNegIntSchema,
  packElapsedMinutes: NonNegIntSchema.optional(),
  packAvailable: z.boolean().default(true),
  /** null = no targeted check exists for this group. */
  checkMinutes: NonNegIntSchema.nullable().default(15),
  checkAvailable: z.boolean().default(true),
  checkQuestion: z.string().max(1000).optional(),
  statusOrigin: SourceOriginSchema.default('INDEPENDENT'),
  dateOrigin: SourceOriginSchema.default('UNKNOWN'),
  /** Origins only count as answers when the group owner confirmed them. */
  originConfirmedBy: OpaqueIdSchema.optional(),
  /** The source of a dependent edit is private to the group (e.g. an account log). */
  privateDateSource: z.boolean().default(false),
  dateSourceReference: z.string().max(500).default(''),
});
export type SetupGroup = z.infer<typeof SetupGroupSchema>;

export const SetupOutputSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
  label: z.string().min(1).max(160),
  ownerId: OpaqueIdSchema,
  minutes: NonNegIntSchema,
  /** Audience key for the recipients of this output (e.g. "leadership"). */
  audience: z.string().min(1).max(60),
  recipientActorId: OpaqueIdSchema,
  /** Decisions this output supports for its recipient. */
  decisions: z.array(z.enum(['status', 'date'])).min(1).default(['status', 'date']),
});
export type SetupOutput = z.infer<typeof SetupOutputSchema>;

export const RoutineSetupSchema = z.object({
  id: OpaqueIdSchema,
  title: z.string().min(1).max(200),
  description: z.string().max(2000).default(''),
  coordinatorId: OpaqueIdSchema,
  evaluatorIds: z.array(OpaqueIdSchema).default([]),
  backupId: OpaqueIdSchema.optional(),
  people: z.array(SetupPersonSchema).min(1),
  anchor: z
    .object({
      kind: z.enum(['JIRA_PROJECT', 'JIRA_ISSUE', 'CONFLUENCE_PAGE', 'SAMPLE']),
      id: OpaqueIdSchema,
      key: z.string().optional(),
      title: z.string().optional(),
    })
    .optional(),
  sourceProjectKeys: z.array(z.string().min(1).max(64)).default([]),
  targetProjectKey: z.string().optional(),
  targetIssueTypeId: z.string().optional(),
  fieldMap: FieldMapSchema.prefault({}),
  statusLabel: z.string().min(1).max(120).default('Blocked items'),
  dateLabel: z.string().min(1).max(120).default('Date changes'),
  zone: IanaZoneSchema.default('UTC'),
  dayOfWeek: z.number().int().min(1).max(7).default(5),
  cutoff: LocalTimeSchema.default('13:00'),
  delivery: LocalTimeSchema.default('17:00'),
  closeRule: z.enum(['LAST_OCCURRENCE_OF_MONTH', 'NONE', 'EXPLICIT']).default('LAST_OCCURRENCE_OF_MONTH'),
  explicitCloseDates: z.array(LocalDateSchema).default([]),
  groups: z.array(SetupGroupSchema).min(1).max(40),
  outputs: z.array(SetupOutputSchema).min(1).max(10),
  alternatives: z
    .object({
      history: z.object({ minutes: NonNegIntSchema, ownerId: OpaqueIdSchema, available: z.boolean().default(true) }).nullable().default(null),
      snapshot: z.object({ minutes: NonNegIntSchema, ownerId: OpaqueIdSchema, available: z.boolean().default(true) }).nullable().default(null),
    })
    .prefault({}),
  /** Month-end (or explicit close) control: full packs for these groups ('*' = all) go to the named recipient. */
  close: z
    .object({
      recipientActorId: OpaqueIdSchema,
      label: z.string().min(1).max(200).default('Full packs for month-end close'),
      groups: z.union([z.literal('*'), z.array(z.string())]).default('*'),
      sourceRef: z.string().max(500).optional(),
    })
    .nullable()
    .default(null),
  /** Groups whose Jira date itself must be kept current for a downstream system (not only reported). */
  jiraDateDeliverableGroups: z.array(z.string()).default([]),
  retentionDays: z.number().int().min(1).max(3650).default(90),
});
export type RoutineSetup = z.infer<typeof RoutineSetupSchema>;

/**
 * Schema for building a blank-state, unfamiliar custom routine inside the isolated sample workspace
 * (no Jira writes, zero precomputed answers — runs through the real engine).
 */
export const SandboxEventInputSchema = z.object({
  subjectId: OpaqueIdSchema,
  field: z.string().min(1).max(120),
  oldValue: z.string().nullable().default(null),
  newValue: z.string().nullable(),
  observableAt: z.string().min(10).max(40),
  authorId: OpaqueIdSchema.optional(),
});

export const SandboxReplyInputSchema = z.object({
  periodDate: LocalDateSchema,
  scopeId: OpaqueIdSchema,
  kind: z.enum(['ITEMS', 'NONE', 'CANNOT_VERIFY', 'PENDING']),
  subjectIds: z.array(OpaqueIdSchema).default([]),
  evidencePointer: z.string().max(300).default(''),
});

export const SandboxSubjectInputSchema = z.object({
  id: OpaqueIdSchema,
  key: z.string().min(1).max(60),
  label: z.string().min(1).max(160),
  scopeId: OpaqueIdSchema,
  initialStatus: z.string().max(80).default('Open'),
  initialDate: z.string().max(40).nullable().default(null),
});

export const CustomSandboxRoutineSchema = z.object({
  title: z.string().min(1).max(160),
  description: z.string().max(1000).default(''),
  zone: IanaZoneSchema.default('UTC'),
  dayOfWeek: z.number().int().min(1).max(7).default(5),
  cutoff: LocalTimeSchema.default('13:00'),
  delivery: LocalTimeSchema.default('17:00'),
  closeRule: z.enum(['LAST_OCCURRENCE_OF_MONTH', 'NONE', 'EXPLICIT']).default('LAST_OCCURRENCE_OF_MONTH'),
  explicitCloseDates: z.array(LocalDateSchema).default([]),
  periodDates: z.array(LocalDateSchema).min(1).max(8),
  outputLabel: z.string().min(1).max(120).default('Weekly decision list'),
  outputMinutes: NonNegIntSchema.default(15),
  historyMinutes: NonNegIntSchema.nullable().default(15),
  snapshotMinutes: NonNegIntSchema.nullable().default(10),
  includeCloseControl: z.boolean().default(true),
  decisionKind: z.enum(['DATE_AND_STATUS', 'STATUS_ONLY', 'UNCONFIRMED_FACT']).default('DATE_AND_STATUS'),
  statusFieldLabel: z.string().min(1).max(80).default('Blocked items'),
  dateFieldLabel: z.string().min(1).max(80).default('Date changes'),
  groups: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
        label: z.string().min(1).max(100),
        ownerName: z.string().min(1).max(100),
        packMinutes: NonNegIntSchema,
        checkMinutes: NonNegIntSchema.nullable().default(15),
        dateOrigin: SourceOriginSchema.default('UNKNOWN'),
        statusOrigin: SourceOriginSchema.default('INDEPENDENT'),
        privateDateSource: z.boolean().default(false),
      }),
    )
    .min(1)
    .max(8),
  subjects: z.array(SandboxSubjectInputSchema).max(40).default([]),
  events: z.array(SandboxEventInputSchema).max(80).default([]),
  replies: z.array(SandboxReplyInputSchema).max(40).default([]),
  jiraDateDeliverableGroups: z.array(z.string()).default([]),
});
export type CustomSandboxRoutine = z.infer<typeof CustomSandboxRoutineSchema>;
