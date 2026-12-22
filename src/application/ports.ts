import type {
  ActionIntent,
  AuditEvent,
  BaselineState,
  DisclosureLevel,
  DiscoveryLink,
  EffortEntry,
  EnvironmentMode,
  EventRecord,
  JobCheckpoint,
  PeriodSpec,
  PeriodWindow,
  RoutineConfig,
  SealedReferenceSet,
  Subject,
  TargetedResponse,
  TrialControlData,
  TrialState,
} from '@subtract/contracts';
import type { ComparisonResult, PlanResult, ReplacementObservation, ReplacementStatus, ReplayResult } from '@subtract/engine';
import type { SchemaStatus } from '../db/migrations/runner';

export interface Clock {
  now(): string; // UTC ISO instant
  nowMs(): number;
}

export interface RoutineHeadRow {
  installationId: string;
  routineId: string;
  environment: EnvironmentMode;
  revision: number;
  coordinatorId: string;
  activeConfigVersion: number;
  planHash: string;
  activeCycleId: string | null;
  state: TrialState;
  controlData: TrialControlData | null;
  expiresAt: string | null;
  nextDueAt: string | null;
  anchorKind: string | null;
  anchorId: string | null;
  retentionDays: number;
  createdAt: string;
  updatedAt: string;
}

export interface RoutineVersionRow {
  installationId: string;
  routineId: string;
  versionId: number;
  configHash: string;
  schemaVersion: number;
  config: RoutineConfig;
  createdBy: string;
  createdAt: string;
  reason: string;
}

export interface SnapshotPayload {
  activeStudy?: {runId:string; cycleKey:string; planHash:string; configHash:string};
  snapshotId: string;
  routineId: string;
  periodKey: string;
  sourceRevision: string;
  accessScope: string;
  completeness: 'COMPLETE' | 'INCOMPLETE' | 'PARTIAL_ACCESS' | 'PENDING';
  digest: string;
  baseline: BaselineState;
  events: EventRecord[];
  responses: TargetedResponse[];
  periods: PeriodWindow[];
  periodSpecs: PeriodSpec[];
  createdAt: string;
}

export interface RunRecord {
  policyHash?: string;
  population?: Record<string,string[]>;
  runId: string;
  installationId: string;
  routineId: string;
  routineVersion: number;
  snapshotDigest: string;
  engineVersion: string;
  planKey: string;
  planHash: string;
  predictionDigest: string;
  proofStatus: PlanResult['proofStatus'];
  hypothetical: boolean;
  frozen: boolean;
  createdBy: string;
  createdAt: string;
  planResult: PlanResult;
  replayResult: ReplayResult;
  comparison?: ComparisonResult;
  referenceSetId?: string;
  evaluatedBy?: string;
  /** True only when a distinct evaluator scored a complete reference for exactly the predicted periods. */
  independent?: boolean;
  periodProblems?: string[];
  predictionsHidden?: boolean;
}

export interface CycleRecordRow {
  installationId: string;
  routineId: string;
  cycleKey: string;
  revision: number;
  planHash: string;
  disposition: string;
  controlData: TrialControlData;
  recordedAt: string;
}

export interface CasUpdateParams {
  installationId: string;
  routineId: string;
  expectedRevision: number;
  expectedPlanHash?: string;
  expectedState?: TrialState;
  nextState: TrialState;
  nextPlanHash: string;
  nextActiveCycleId: string | null;
  nextActiveConfigVersion?: number;
  nextControlData: TrialControlData | null;
  nextExpiresAt: string | null;
  nextDueAt: string | null;
  updatedAt: string;
}

export interface SharedTaskRow {
  taskKey: string;
  routineId: string;
  stepId: string;
  status: 'SUGGESTED' | 'CONFIRMED' | 'DISMISSED';
  confirmedBy: string | null;
  /** Owner of the step in its routine (the only person who can confirm the identity). */
  ownerActorId: string;
  label: string;
  updatedAt: string;
  /** Defaults to SHARED. REPLACEMENT rows track evidence that could replace a check at its source. */
  kind?: 'SHARED' | 'REPLACEMENT';
  replacement?: ReplacementRecord;
}

export interface ReplacementRecord {
  scopeId: string;
  sourceRuleId: string;
  previousOrigin: 'REQUIRES_STEP' | 'UNKNOWN' | 'INDEPENDENT';
  startedBy: string;
  startedAt: string;
  observations: ReplacementObservation[];
  status: ReplacementStatus;
  appliedAt?: string;
}

export interface NotificationRow {
  dedupeKey: string;
  routineId: string;
  recipientId: string;
  kind: string;
  urgency: 'URGENT' | 'ROUTINE';
  status: 'OPEN' | 'RESOLVED';
  title: string;
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SetupDraftRow {
  draftId: string;
  ownerActorId: string;
  environment: EnvironmentMode;
  step: number;
  draft: Record<string, unknown>;
  updatedAt: string;
}

export interface DecisionRecordRow {
  recordId: string;
  routineId: string;
  periodKey: string;
  configVersion: number;
  createdBy: string;
  createdAt: string;
  payload: Record<string, unknown>;
}

export interface AdjudicationRecordRow {
  adjudicationId: string;
  routineId: string;
  runId: string;
  periodKey: string;
  obligationId: string;
  subjectId: string | null;
  kind: 'CORRECTION' | 'DISCREPANCY_OPEN' | 'DISCREPANCY_RESOLVED' | 'CONFIRM_MISS' | 'CONFIRM_EXTRA';
  authorId: string;
  createdAt: string;
  supersedesId: string | null;
  rationale: string;
  evidenceRef: string;
}

export interface CapturePart {
  captureId: string;
  routineId: string;
  kind: 'ISSUES' | 'CHANGELOG' | 'WORKLOG' | 'RECHECK';
  partNumber: number;
  cursorIn: string | null;
  cursorOut: string | null;
  itemCount: number;
  digest: string;
  payload: unknown;
  createdAt: string;
}

export const MAX_CONTROL_DATA_BYTES = 512 * 1024; // 512 KiB bounded authoritative control journal

export interface TrialStore {
  getSchemaStatus(): Promise<SchemaStatus>;
  runMigrations(installationId: string): Promise<SchemaStatus>;

  listHeads(installationId: string): Promise<RoutineHeadRow[]>;
  getHead(installationId: string, routineId: string): Promise<RoutineHeadRow | null>;
  findHeadByAnchor(installationId: string, anchorKind: string, anchorId: string): Promise<RoutineHeadRow | null>;
  createRoutine(head: RoutineHeadRow, version: RoutineVersionRow): Promise<void>;
  /**
   * Insert-only publication of an immutable candidate version. Returns `inserted: false` with the
   * existing hash when the slot is taken; the same hash is an idempotent retry, a different hash is
   * a lost race and the caller must not publish. Never overwrites an existing version payload.
   */
  insertVersion(version: RoutineVersionRow): Promise<{ inserted: boolean; existingHash: string | null }>;
  /** Highest version slot used for the routine (including candidates that lost a publication race). */
  getMaxVersionId(installationId: string, routineId: string): Promise<number>;
  getVersion(installationId: string, routineId: string, versionId: number): Promise<RoutineVersionRow | null>;
  casUpdateHead(params: CasUpdateParams): Promise<{ updated: boolean; current: RoutineHeadRow | null }>;
  listDueHeads(nowIso: string): Promise<RoutineHeadRow[]>;

  saveSnapshot(installationId: string, snapshot: SnapshotPayload): Promise<void>;
  getLatestSnapshot(installationId: string, routineId: string, periodKey?: string): Promise<SnapshotPayload | null>;
  listSnapshots(installationId: string, routineId: string): Promise<SnapshotPayload[]>;

  saveResponse(installationId: string, routineId: string, response: TargetedResponse): Promise<void>;
  listResponses(installationId: string, routineId: string, periodKey?: string): Promise<TargetedResponse[]>;

  saveRun(run: RunRecord): Promise<void>;
  getRun(installationId: string, runId: string): Promise<RunRecord | null>;
  listRuns(installationId: string, routineId: string): Promise<RunRecord[]>;

  saveReferenceSet(installationId: string, ref: SealedReferenceSet): Promise<void>;
  getLatestReferenceSet(installationId: string, routineId: string): Promise<SealedReferenceSet | null>;
  getReferenceSet(installationId: string, referenceSetId: string): Promise<SealedReferenceSet | null>;

  saveCycleRecord(row: CycleRecordRow): Promise<void>;
  listCycleRecords(installationId: string, routineId: string): Promise<CycleRecordRow[]>;

  upsertAction(installationId: string, routineId: string, cycleKey: string, action: ActionIntent, updatedAt: string): Promise<void>;
  /**
   * Durable reservation of one logical effect BEFORE any external write: conditional insert keyed by
   * (installation, effectKey). Only the caller that receives `claimed: true` may dispatch.
   */
  claimAction(installationId: string, routineId: string, cycleKey: string, action: ActionIntent, updatedAt: string): Promise<{ claimed: boolean; current: ActionIntent }>;
  /** Compare-and-set on an existing action's status (e.g. FAILED -> DISPATCHED for a guarded re-dispatch). */
  transitionAction(
    installationId: string,
    routineId: string,
    cycleKey: string,
    expectedStatus: ActionIntent['status'],
    next: ActionIntent,
    updatedAt: string,
  ): Promise<boolean>;
  getAction(installationId: string, actionId: string): Promise<ActionIntent | null>;
  getActionByEffectKey(installationId: string, effectKey: string): Promise<ActionIntent | null>;
  listActions(installationId: string, routineId: string, cycleKey?: string): Promise<ActionIntent[]>;

  saveEffortEntry(installationId: string, entry: EffortEntry): Promise<boolean>; // false if duplicate sourceKey
  listEffortEntries(installationId: string, routineId: string, cycleKey?: string): Promise<EffortEntry[]>;

  /** Appends audit events. Never drops an event on ordinal collision; a retry with the same event ID is idempotent. */
  appendAuditEvents(installationId: string, events: AuditEvent[]): Promise<void>;
  listAuditEvents(installationId: string, routineId: string, limit?: number): Promise<AuditEvent[]>;

  saveJobCheckpoint(installationId: string, job: JobCheckpoint): Promise<void>;
  getJobCheckpoint(installationId: string, jobId: string): Promise<JobCheckpoint | null>;

  /** Archive state and purge tombstones (retention, §4). */
  setArchived(installationId: string, routineId: string, by: string, at: string, reason: string): Promise<void>;
  getArchive(installationId: string, routineId: string): Promise<{ archivedBy: string; archivedAt: string; reason: string } | null>;
  clearArchived(installationId: string, routineId: string): Promise<void>;
  addTombstone(installationId: string, routineId: string, by: string, at: string): Promise<void>;
  hasTombstone(installationId: string, routineId: string): Promise<boolean>;

  /** Installation-scoped index of shared tasks across routines (§13). */
  saveSharedTask(installationId: string, row: SharedTaskRow): Promise<void>;
  listSharedTasks(installationId: string): Promise<SharedTaskRow[]>;

  /** Deduplicated reminders keyed by occurrence, obligation, meaningful change and recipient (§14). */
  claimNotification(installationId: string, row: NotificationRow): Promise<{ claimed: boolean; current: NotificationRow }>;
  listNotifications(installationId: string, recipientId: string): Promise<NotificationRow[]>;
  resolveNotifications(installationId: string, routineId: string, predicate: { dedupePrefix: string }, at: string): Promise<number>;

  /** Setup drafts scoped to the installation and the account that owns them (§6). */
  saveSetupDraft(installationId: string, draft: SetupDraftRow): Promise<void>;
  listSetupDrafts(installationId: string, ownerActorId: string): Promise<SetupDraftRow[]>;
  deleteSetupDraft(installationId: string, ownerActorId: string, draftId: string): Promise<void>;

  /** Resumable capture parts (issue, changelog and worklog pages) under one capture ID (R02). */
  saveCapturePart(installationId: string, part: CapturePart): Promise<void>;
  listCaptureParts(installationId: string, captureId: string): Promise<CapturePart[]>;

  /** Reopenable occurrence decision records (migration 018). */
  saveDecisionRecord(installationId: string, record: DecisionRecordRow): Promise<void>;
  getDecisionRecord(installationId: string, recordId: string): Promise<DecisionRecordRow | null>;
  listDecisionRecords(installationId: string, routineId: string): Promise<DecisionRecordRow[]>;

  /** Insert-only run-specific corrections and adjudications (migration 019). */
  saveAdjudication(installationId: string, row: AdjudicationRecordRow): Promise<void>;
  listAdjudications(installationId: string, routineId: string, runId?: string): Promise<AdjudicationRecordRow[]>;

  purgeRoutine(installationId: string, routineId: string): Promise<void>;
  purgeNamespace(installationId: string): Promise<void>;
}

export interface JiraProjectSummary {
  id: string;
  key: string;
  name: string;
}

export interface JiraFieldSummary {
  id: string;
  name: string;
  custom: boolean;
  schemaType?: string;
}

export interface JiraSearchPage {
  issues: Array<{
    id: string;
    key: string;
    summary: string;
    fields: Record<string, string | null>;
    projectKey: string;
    updatedAt?: string;
    createdAt?: string;
    labels?: string[];
    restricted?: boolean;
  }>;
  nextPageToken: string | null;
  isLast: boolean;
  sourceRevision: string;
  total?: number;
}

export interface JiraChangelogPage {
  events: EventRecord[];
  nextPageToken: string | null;
  missingIssueIds: string[];
  deniedIssueIds: string[];
  zeroEditIssueIds: string[];
}

export interface JiraWorklogRecord {
  worklogId: string;
  issueId: string;
  authorId: string;
  timeSpentSeconds: number;
  startedAt: string;
  restricted?: boolean;
}

export interface JiraCreateMeta {
  projectKey: string;
  issueTypeId: string;
  requiredFields: string[];
  allowsLabels: boolean;
  allowsAssignee: boolean;
  allowsDueDate: boolean;
  assignableAccountIds?: string[];
  metadataVersion: string;
}

export interface WorkSource {
  checkPermissions(params: { projectKeys: string[]; permissions: string[]; actorId: string }): Promise<{
    granted: Record<string, boolean>;
    denied: string[];
  }>;
  listProjects(actorId: string): Promise<JiraProjectSummary[]>;
  listFields(actorId: string): Promise<JiraFieldSummary[]>;
  searchIssuesPage(params: {
    actorId: string;
    projectKeys: string[];
    explicitIssueIds?: string[];
    fields: string[];
    nextPageToken?: string | null;
    maxResults?: number;
    /** Only issues updated at or after this instant (used to recheck changes during a capture). */
    updatedAfter?: string;
  }): Promise<JiraSearchPage>;
  bulkFetchChangelogs(params: {
    actorId: string;
    issueIds: string[];
    fieldIds: string[];
    nextPageToken?: string | null;
  }): Promise<JiraChangelogPage>;
  getIssue(params: { actorId: string; issueIdOrKey: string }): Promise<{
    id: string;
    key: string;
    projectKey: string;
    summary: string;
    status: string;
    assigneeId: string | null;
    labels: string[];
    links: string[];
    fields: Record<string, string | null>;
  } | null>;
  searchByCorrelationMarker(params: { actorId: string; projectKey: string; marker: string }): Promise<
    Array<{ id: string; key: string; summary: string; assigneeId: string | null; labels: string[] }>
  >;
  getWorklogs(params: { actorId: string; issueId: string }): Promise<JiraWorklogRecord[]>;
  getCreateMeta(params: { actorId: string; projectKey: string; issueTypeId: string }): Promise<JiraCreateMeta>;
  getTransitions(params: { actorId: string; issueId: string }): Promise<Array<{ id: string; name: string; toStatus: string }>>;
  canAccessAnchor(params: { actorId: string; kind: string; id: string }): Promise<boolean>;
  /** Resolves Atlassian account IDs to active accounts visible to the actor (unknown IDs are omitted). */
  resolveAccounts(params: { actorId: string; accountIds: string[] }): Promise<Array<{ accountId: string; displayName: string; active: boolean }>>;
  /** People search for owner/recipient pickers (requires read:jira-user). */
  searchPeople(params: { actorId: string; query: string; maxResults?: number }): Promise<Array<{ accountId: string; displayName: string }>>;
}

export interface WorkWriter {
  createIssue(params: {
    actorId: string;
    projectKey: string;
    issueTypeId: string;
    summary: string;
    description: string;
    assigneeId: string | null;
    dueDate?: string;
    labels: string[];
  }): Promise<{ id: string; key: string }>;
  linkIssues(params: {
    actorId: string;
    inwardIssueId: string;
    outwardIssueId: string;
    linkType?: string;
  }): Promise<{ linked: boolean; reason?: string }>;
  transitionIssue(params: { actorId: string; issueId: string; transitionId: string }): Promise<void>;
}

export interface ConfluencePageRecord {
  id: string;
  title: string;
  spaceKey: string;
  version: number;
  visibleText: string;
  updatedAt: string;
  disclosureLevel: DisclosureLevel;
  restricted?: boolean;
}

export interface PageSource {
  getPage(params: { actorId: string; pageId: string }): Promise<ConfluencePageRecord | null>;
  getPageVersion(params: { actorId: string; pageId: string; version: number }): Promise<ConfluencePageRecord | null>;
  listPageVersions(params: { actorId: string; pageId: string }): Promise<Array<{ number: number; createdAt: string; message?: string }>>;
}

export interface GraphDiscoveryResult {
  links: DiscoveryLink[];
  hasNextPage: boolean;
  endCursor: string | null;
  partial: boolean;
  warnings: string[];
}

export interface GraphDiscovery {
  findLinkedConfluencePages(params: {
    actorId: string;
    cloudId: string;
    pageId: string;
    cursor?: string | null;
    limit?: number;
  }): Promise<GraphDiscoveryResult>;
  findConfluencePageOwners(params: {
    actorId: string;
    cloudId: string;
    pageId: string;
  }): Promise<Array<{ actorId: string; displayName: string }>>;
  findJiraWorkItemHierarchy(params: {
    actorId: string;
    cloudId: string;
    issueId: string;
    cursor?: string | null;
    limit?: number;
    allowedProjectKeys?: string[];
  }): Promise<GraphDiscoveryResult>;
}

export interface QueueJobPayload {
  type: 'MIGRATE' | 'REHEARSE' | 'RECONCILE' | 'RECOVERY_SWEEP';
  installationId: string;
  routineId?: string;
  routineVersion?: number;
  expectedRevision?: number;
  actionId?: string;
  jobId: string;
}

export interface JobQueue {
  push(queueKey: string, payload: QueueJobPayload, opts?: { concurrencyKey?: string; delayInSeconds?: number }): Promise<{ jobId: string }>;
}

export interface ServiceDependencies {
  store: TrialStore;
  workSource: WorkSource;
  workWriter: WorkWriter;
  pageSource: PageSource;
  graphDiscovery: GraphDiscovery;
  queue: JobQueue;
  clock: Clock;
  /** Optional sample-isolated store (for sandboxed sample workspace never touching live store). */
  sampleStore?: TrialStore;
  /** Optional sample-isolated virtual clock map keyed by namespace. */
  sampleClocks?: Map<string, { now(): string; nowMs(): number; setIso(iso: string): void; advanceMinutes(m: number): void }>;
}

export type SubjectMap = Map<string, Subject>;
