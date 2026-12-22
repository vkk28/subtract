import type {
  ActionIntent,
  AuditEvent,
  EffortEntry,
  JobCheckpoint,
  SealedReferenceSet,
  TargetedResponse,
} from '@subtract/contracts';
import type {
  AdjudicationRecordRow,
  CapturePart,
  CasUpdateParams,
  CycleRecordRow,
  DecisionRecordRow,
  RoutineHeadRow,
  RoutineVersionRow,
  NotificationRow,
  RunRecord,
  SetupDraftRow,
  SharedTaskRow,
  SnapshotPayload,
  TrialStore,
} from '../../application/ports';
import {
  createInMemoryMigrationDriver,
  getSchemaStatus,
  runMigrations,
  type MigrationDriver,
  type SchemaStatus,
} from '../../db/migrations/runner';
import { REQUIRED_MIGRATION_NAME } from '../../db/migrations/index';

interface SerializedState {
  heads: Array<[string, RoutineHeadRow]>;
  versions: Array<[string, RoutineVersionRow]>;
  snapshots: Array<[string, SnapshotPayload]>;
  responses: Array<[string, TargetedResponse]>;
  runs: Array<[string, RunRecord]>;
  references: Array<[string, SealedReferenceSet]>;
  cycles: Array<[string, CycleRecordRow]>;
  actions: Array<[string, ActionIntent]>;
  actionsByEffect: Array<[string, string]>;
  actionMeta?: Array<[string, { routineId: string; cycleKey: string }]>;
  efforts: Array<[string, EffortEntry]>;
  audits: Array<[string, AuditEvent]>;
  jobs: Array<[string, JobCheckpoint]>;
  captureParts?: Array<[string, CapturePart]>;
  setupDrafts?: Array<[string, SetupDraftRow]>;
  archives?: Array<[string, { archivedBy: string; archivedAt: string; reason: string }]>;
  tombstones?: Array<[string, { by: string; at: string }]>;
  sharedTasks?: Array<[string, SharedTaskRow]>;
  notifications?: Array<[string, NotificationRow]>;
  decisionRecords?: Array<[string, DecisionRecordRow]>;
  adjudications?: Array<[string, AdjudicationRecordRow]>;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export class LocalTrialStore implements TrialStore {
  private readonly heads = new Map<string, RoutineHeadRow>();
  private readonly versions = new Map<string, RoutineVersionRow>();
  private readonly snapshots = new Map<string, SnapshotPayload>();
  private readonly responses = new Map<string, TargetedResponse>();
  private readonly runs = new Map<string, RunRecord>();
  private readonly references = new Map<string, SealedReferenceSet>();
  private readonly cycles = new Map<string, CycleRecordRow>();
  private readonly actions = new Map<string, ActionIntent>();
  private readonly actionsByEffect = new Map<string, string>();
  private readonly actionMeta = new Map<string, { routineId: string; cycleKey: string }>();
  private readonly efforts = new Map<string, EffortEntry>();
  private readonly audits = new Map<string, AuditEvent>();
  private readonly jobs = new Map<string, JobCheckpoint>();
  private readonly captureParts = new Map<string, CapturePart>();
  private readonly setupDrafts = new Map<string, SetupDraftRow>();
  private readonly archives = new Map<string, { archivedBy: string; archivedAt: string; reason: string }>();
  private readonly tombstones = new Map<string, { by: string; at: string }>();
  private readonly sharedTasks = new Map<string, SharedTaskRow>();
  private readonly notifications = new Map<string, NotificationRow>();
  private readonly decisionRecords = new Map<string, DecisionRecordRow>();
  private readonly adjudications = new Map<string, AdjudicationRecordRow>();
  private readonly migrationDriver: MigrationDriver;
  private readonly onPersist?: (json: string) => void;
  private schemaReadyOverride?: boolean;

  constructor(opts?: {
    migrationDriver?: MigrationDriver;
    autoMigrate?: boolean;
    initialJson?: string | null;
    onPersist?: (json: string) => void;
  }) {
    this.migrationDriver = opts?.migrationDriver ?? createInMemoryMigrationDriver();
    this.onPersist = opts?.onPersist;
    if (opts?.autoMigrate !== false) {
      this.schemaReadyOverride = true;
    }
    if (opts?.initialJson) {
      this.loadJson(opts.initialJson);
    }
  }

  private persist(): void {
    if (!this.onPersist) return;
    try {
      this.onPersist(this.exportJson());
    } catch {
      // ignore storage quota errors in sandboxed browsers
    }
  }

  exportJson(): string {
    const data: SerializedState = {
      heads: [...this.heads.entries()],
      versions: [...this.versions.entries()],
      snapshots: [...this.snapshots.entries()],
      responses: [...this.responses.entries()],
      runs: [...this.runs.entries()],
      references: [...this.references.entries()],
      cycles: [...this.cycles.entries()],
      actions: [...this.actions.entries()],
      actionsByEffect: [...this.actionsByEffect.entries()],
      actionMeta: [...this.actionMeta.entries()],
      efforts: [...this.efforts.entries()],
      audits: [...this.audits.entries()],
      jobs: [...this.jobs.entries()],
      captureParts: [...this.captureParts.entries()],
      setupDrafts: [...this.setupDrafts.entries()],
      archives: [...this.archives.entries()],
      tombstones: [...this.tombstones.entries()],
      sharedTasks: [...this.sharedTasks.entries()],
      notifications: [...this.notifications.entries()],
      decisionRecords: [...this.decisionRecords.entries()],
      adjudications: [...this.adjudications.entries()],
    };
    return JSON.stringify(data);
  }

  loadJson(json: string): void {
    try {
      const data = JSON.parse(json) as Partial<SerializedState>;
      this.heads.clear();
      this.versions.clear();
      this.snapshots.clear();
      this.responses.clear();
      this.runs.clear();
      this.references.clear();
      this.cycles.clear();
      this.actions.clear();
      this.actionsByEffect.clear();
      this.efforts.clear();
      this.audits.clear();
      this.jobs.clear();
      for (const [k, v] of data.heads ?? []) this.heads.set(k, v);
      for (const [k, v] of data.versions ?? []) this.versions.set(k, v);
      for (const [k, v] of data.snapshots ?? []) this.snapshots.set(k, v);
      for (const [k, v] of data.responses ?? []) this.responses.set(k, v);
      for (const [k, v] of data.runs ?? []) this.runs.set(k, v);
      for (const [k, v] of data.references ?? []) this.references.set(k, v);
      for (const [k, v] of data.cycles ?? []) this.cycles.set(k, v);
      for (const [k, v] of data.actions ?? []) this.actions.set(k, v);
      for (const [k, v] of data.actionsByEffect ?? []) this.actionsByEffect.set(k, v);
      this.actionMeta.clear();
      for (const [k, v] of data.actionMeta ?? []) this.actionMeta.set(k, v);
      for (const [k, v] of data.efforts ?? []) this.efforts.set(k, v);
      for (const [k, v] of data.audits ?? []) this.audits.set(k, v);
      for (const [k, v] of data.jobs ?? []) this.jobs.set(k, v);
      this.captureParts.clear();
      for (const [k, v] of data.captureParts ?? []) this.captureParts.set(k, v);
      this.setupDrafts.clear();
      for (const [k, v] of data.setupDrafts ?? []) this.setupDrafts.set(k, v);
      this.archives.clear();
      this.tombstones.clear();
      this.sharedTasks.clear();
      this.notifications.clear();
      for (const [k, v] of data.archives ?? []) this.archives.set(k, v);
      for (const [k, v] of data.tombstones ?? []) this.tombstones.set(k, v);
      for (const [k, v] of data.sharedTasks ?? []) this.sharedTasks.set(k, v);
      for (const [k, v] of data.notifications ?? []) this.notifications.set(k, v);
      this.decisionRecords.clear();
      this.adjudications.clear();
      for (const [k, v] of data.decisionRecords ?? []) this.decisionRecords.set(k, v);
      for (const [k, v] of data.adjudications ?? []) this.adjudications.set(k, v);
    } catch {
      // ignore corrupt persisted snapshot and let sample re-seed cleanly
    }
  }

  setSchemaReady(ready: boolean): void {
    this.schemaReadyOverride = ready;
  }

  async getSchemaStatus(): Promise<SchemaStatus> {
    if (this.schemaReadyOverride === true) {
      return { ready: true, requiredMigration: REQUIRED_MIGRATION_NAME, appliedMigrations: [], pendingMigrations: [] };
    }
    return getSchemaStatus(this.migrationDriver);
  }

  async runMigrations(installationId: string): Promise<SchemaStatus> {
    const status = await runMigrations(this.migrationDriver, { installationKey: installationId, baseDelayMs: 5 });
    if (status.ready) this.schemaReadyOverride = true;
    return status;
  }

  private k(installationId: string, ...parts: Array<string | number>): string {
    return `${installationId}\u0000${parts.join('\u0000')}`;
  }

  async listHeads(installationId: string): Promise<RoutineHeadRow[]> {
    const out: RoutineHeadRow[] = [];
    for (const h of this.heads.values()) {
      if (h.installationId === installationId) out.push(clone(h));
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getHead(installationId: string, routineId: string): Promise<RoutineHeadRow | null> {
    const h = this.heads.get(this.k(installationId, routineId));
    return h ? clone(h) : null;
  }

  async findHeadByAnchor(installationId: string, anchorKind: string, anchorId: string): Promise<RoutineHeadRow | null> {
    for (const h of this.heads.values()) {
      if (h.installationId === installationId && h.anchorKind === anchorKind && h.anchorId === anchorId) {
        return clone(h);
      }
    }
    return null;
  }

  async createRoutine(head: RoutineHeadRow, version: RoutineVersionRow): Promise<void> {
    const hk = this.k(head.installationId, head.routineId);
    if (this.heads.has(hk)) return;
    this.heads.set(hk, clone(head));
    this.versions.set(this.k(version.installationId, version.routineId, version.versionId), clone(version));
    this.persist();
  }

  async insertVersion(version: RoutineVersionRow): Promise<{ inserted: boolean; existingHash: string | null }> {
    const vk = this.k(version.installationId, version.routineId, version.versionId);
    const existing = this.versions.get(vk);
    if (existing) return { inserted: false, existingHash: existing.configHash };
    this.versions.set(vk, clone(version));
    this.persist();
    return { inserted: true, existingHash: null };
  }

  async getMaxVersionId(installationId: string, routineId: string): Promise<number> {
    let max = 0;
    for (const v of this.versions.values()) {
      if (v.installationId === installationId && v.routineId === routineId && v.versionId > max) max = v.versionId;
    }
    return max;
  }

  async getVersion(installationId: string, routineId: string, versionId: number): Promise<RoutineVersionRow | null> {
    const v = this.versions.get(this.k(installationId, routineId, versionId));
    return v ? clone(v) : null;
  }

  async casUpdateHead(params: CasUpdateParams): Promise<{ updated: boolean; current: RoutineHeadRow | null }> {
    const hk = this.k(params.installationId, params.routineId);
    const cur = this.heads.get(hk);
    if (!cur) return { updated: false, current: null };
    if (cur.revision !== params.expectedRevision) return { updated: false, current: clone(cur) };
    if (params.expectedPlanHash !== undefined && cur.planHash !== params.expectedPlanHash) {
      return { updated: false, current: clone(cur) };
    }
    if (params.expectedState !== undefined && cur.state !== params.expectedState) {
      return { updated: false, current: clone(cur) };
    }
    const next: RoutineHeadRow = {
      ...cur,
      revision: cur.revision + 1,
      state: params.nextState,
      planHash: params.nextPlanHash,
      activeCycleId: params.nextActiveCycleId,
      activeConfigVersion: params.nextActiveConfigVersion ?? cur.activeConfigVersion,
      controlData: clone(params.nextControlData),
      expiresAt: params.nextExpiresAt,
      nextDueAt: params.nextDueAt,
      updatedAt: params.updatedAt,
    };
    this.heads.set(hk, next);
    this.persist();
    return { updated: true, current: clone(next) };
  }

  async listDueHeads(nowIso: string): Promise<RoutineHeadRow[]> {
    const nowMs = Date.parse(nowIso);
    const out: RoutineHeadRow[] = [];
    for (const h of this.heads.values()) {
      const due = h.nextDueAt ? Date.parse(h.nextDueAt) <= nowMs : false;
      const exp = h.expiresAt ? Date.parse(h.expiresAt) <= nowMs : false;
      if (due || exp) out.push(clone(h));
    }
    return out;
  }

  async saveSnapshot(installationId: string, snapshot: SnapshotPayload): Promise<void> {
    this.snapshots.set(this.k(installationId, snapshot.snapshotId), clone(snapshot));
    this.persist();
  }

  async getLatestSnapshot(installationId: string, routineId: string, periodKey?: string): Promise<SnapshotPayload | null> {
    const all = await this.listSnapshots(installationId, routineId);
    const filtered = periodKey ? all.filter((s) => s.periodKey === periodKey) : all;
    return filtered[0] ?? null;
  }

  async listSnapshots(installationId: string, routineId: string): Promise<SnapshotPayload[]> {
    const prefix = `${installationId}\u0000`;
    const out: SnapshotPayload[] = [];
    for (const [k, s] of this.snapshots.entries()) {
      if (k.startsWith(prefix) && s.routineId === routineId) out.push(clone(s));
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async saveResponse(installationId: string, routineId: string, response: TargetedResponse): Promise<void> {
    // Versioned: every submission is kept (correction history); readers pick the latest per obligation.
    const key = this.k(installationId, routineId, response.periodKey, response.scope, response.obligationId ?? '*', response.id);
    this.responses.set(key, clone(response));
    this.persist();
  }

  async listResponses(installationId: string, routineId: string, periodKey?: string): Promise<TargetedResponse[]> {
    const prefix = `${installationId}\u0000${routineId}\u0000`;
    const out: TargetedResponse[] = [];
    for (const [k, r] of this.responses.entries()) {
      if (!k.startsWith(prefix)) continue;
      if (periodKey && r.periodKey !== periodKey) continue;
      out.push(clone(r));
    }
    return out.sort(
      (a, b) =>
        a.periodKey.localeCompare(b.periodKey) ||
        a.scope.localeCompare(b.scope) ||
        (a.submittedAt ?? '').localeCompare(b.submittedAt ?? '') ||
        a.id.localeCompare(b.id),
    );
  }

  async saveRun(run: RunRecord): Promise<void> {
    this.runs.set(this.k(run.installationId, run.runId), clone(run));
    this.persist();
  }

  async getRun(installationId: string, runId: string): Promise<RunRecord | null> {
    const r = this.runs.get(this.k(installationId, runId));
    return r ? clone(r) : null;
  }

  async listRuns(installationId: string, routineId: string): Promise<RunRecord[]> {
    const out: RunRecord[] = [];
    for (const r of this.runs.values()) {
      if (r.installationId === installationId && r.routineId === routineId) out.push(clone(r));
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async saveReferenceSet(installationId: string, ref: SealedReferenceSet): Promise<void> {
    if (ref.id.startsWith('seal-') && this.references.has(this.k(installationId,ref.id))) throw new Error('Already sealed');
    this.references.set(this.k(installationId, ref.id), clone(ref));
    this.persist();
  }

  async getLatestReferenceSet(installationId: string, routineId: string): Promise<SealedReferenceSet | null> {
    const prefix = `${installationId}\u0000`;
    const out: SealedReferenceSet[] = [];
    for (const [k, r] of this.references.entries()) {
      if (k.startsWith(prefix) && r.routineId === routineId) out.push(clone(r));
    }
    out.sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
    return out[0] ?? null;
  }

  async getReferenceSet(installationId: string, referenceSetId: string): Promise<SealedReferenceSet | null> {
    const r = this.references.get(this.k(installationId, referenceSetId));
    return r ? clone(r) : null;
  }

  async saveCycleRecord(row: CycleRecordRow): Promise<void> {
    this.cycles.set(this.k(row.installationId, row.routineId, row.cycleKey, row.revision), clone(row));
    this.persist();
  }

  async listCycleRecords(installationId: string, routineId: string): Promise<CycleRecordRow[]> {
    const out: CycleRecordRow[] = [];
    for (const c of this.cycles.values()) {
      if (c.installationId === installationId && c.routineId === routineId) out.push(clone(c));
    }
    return out.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  }

  async upsertAction(
    installationId: string,
    routineId: string,
    cycleKey: string,
    action: ActionIntent,
  ): Promise<void> {
    const ak = this.k(installationId, action.actionId);
    this.actions.set(ak, clone(action));
    this.actionMeta.set(ak, { routineId, cycleKey });
    this.actionsByEffect.set(this.k(installationId, action.effectKey), action.actionId);
    this.persist();
  }

  async claimAction(
    installationId: string,
    routineId: string,
    cycleKey: string,
    action: ActionIntent,
  ): Promise<{ claimed: boolean; current: ActionIntent }> {
    // Synchronous check-and-set: JavaScript runs this block atomically, matching SQL's conditional insert.
    const ek = this.k(installationId, action.effectKey);
    const existingId = this.actionsByEffect.get(ek);
    if (existingId) {
      const cur = this.actions.get(this.k(installationId, existingId))!;
      return { claimed: false, current: clone(cur) };
    }
    const ak = this.k(installationId, action.actionId);
    this.actions.set(ak, clone(action));
    this.actionMeta.set(ak, { routineId, cycleKey });
    this.actionsByEffect.set(ek, action.actionId);
    this.persist();
    return { claimed: true, current: clone(action) };
  }

  async transitionAction(
    installationId: string,
    routineId: string,
    cycleKey: string,
    expectedStatus: ActionIntent['status'],
    next: ActionIntent,
  ): Promise<boolean> {
    const ak = this.k(installationId, next.actionId);
    const cur = this.actions.get(ak);
    if (!cur || cur.status !== expectedStatus) return false;
    this.actions.set(ak, clone(next));
    this.actionMeta.set(ak, { routineId, cycleKey });
    this.persist();
    return true;
  }

  async getAction(installationId: string, actionId: string): Promise<ActionIntent | null> {
    const a = this.actions.get(this.k(installationId, actionId));
    return a ? clone(a) : null;
  }

  async getActionByEffectKey(installationId: string, effectKey: string): Promise<ActionIntent | null> {
    const aid = this.actionsByEffect.get(this.k(installationId, effectKey));
    if (!aid) return null;
    return this.getAction(installationId, aid);
  }

  async listActions(installationId: string, routineId: string, cycleKey?: string): Promise<ActionIntent[]> {
    const prefix = `${installationId}\u0000`;
    const out: ActionIntent[] = [];
    for (const [k, a] of this.actions.entries()) {
      if (!k.startsWith(prefix)) continue;
      const meta = this.actionMeta.get(k);
      const rid = meta?.routineId ?? a.effectKey.split('|')[1];
      if (rid !== routineId) continue;
      if (cycleKey && (meta?.cycleKey ?? a.effectKey.split('|')[2]) !== cycleKey) continue;
      out.push(clone(a));
    }
    return out.sort((x, y) => x.effectKey.localeCompare(y.effectKey));
  }

  async saveEffortEntry(installationId: string, entry: EffortEntry): Promise<boolean> {
    const uk = this.k(installationId, entry.routineId, entry.cycleKey, entry.sourceKey);
    if (this.efforts.has(uk) || [...this.efforts].some(([key,row]) => key.startsWith(installationId+"\u0000") && row.id===entry.id)) return false;
    this.efforts.set(uk, clone(entry));
    this.persist();
    return true;
  }

  async listEffortEntries(installationId: string, routineId: string, cycleKey?: string): Promise<EffortEntry[]> {
    const prefix = `${installationId}\u0000${routineId}\u0000`;
    const out: EffortEntry[] = [];
    for (const [k, e] of this.efforts.entries()) {
      if (!k.startsWith(prefix)) continue;
      if (cycleKey && e.cycleKey !== cycleKey) continue;
      out.push(clone(e));
    }
    return out.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
  }

  async appendAuditEvents(installationId: string, events: AuditEvent[]): Promise<void> {
    for (const e of events) {
      if ([...this.audits.values()].some((a) => a.id === e.id && a.routineId === e.routineId)) continue; // idempotent retry
      let ord = e.ordinal;
      while (this.audits.has(this.k(installationId, e.routineId, e.revision, ord))) {
        ord++;
      }
      this.audits.set(this.k(installationId, e.routineId, e.revision, ord), clone({ ...e, ordinal: ord }));
    }
    this.persist();
  }

  async listAuditEvents(installationId: string, routineId: string, limit = 100): Promise<AuditEvent[]> {
    const prefix = `${installationId}\u0000${routineId}\u0000`;
    const out: AuditEvent[] = [];
    for (const [k, e] of this.audits.entries()) {
      if (k.startsWith(prefix)) out.push(clone(e));
    }
    out.sort((a, b) => b.revision - a.revision || b.ordinal - a.ordinal);
    return out.slice(0, limit);
  }

  async saveJobCheckpoint(installationId: string, job: JobCheckpoint): Promise<void> {
    this.jobs.set(this.k(installationId, job.jobId), clone(job));
    this.persist();
  }

  async getJobCheckpoint(installationId: string, jobId: string): Promise<JobCheckpoint | null> {
    const j = this.jobs.get(this.k(installationId, jobId));
    return j ? clone(j) : null;
  }

  async setArchived(installationId: string, routineId: string, by: string, at: string, reason: string): Promise<void> {
    this.archives.set(this.k(installationId, routineId), { archivedBy: by, archivedAt: at, reason });
    this.persist();
  }
  async getArchive(installationId: string, routineId: string) {
    const a = this.archives.get(this.k(installationId, routineId));
    return a ? clone(a) : null;
  }
  async clearArchived(installationId: string, routineId: string): Promise<void> {
    this.archives.delete(this.k(installationId, routineId));
    this.persist();
  }
  async addTombstone(installationId: string, routineId: string, by: string, at: string): Promise<void> {
    this.tombstones.set(this.k(installationId, routineId), { by, at });
    this.persist();
  }
  async hasTombstone(installationId: string, routineId: string): Promise<boolean> {
    return this.tombstones.has(this.k(installationId, routineId));
  }

  async saveSharedTask(installationId: string, row: SharedTaskRow): Promise<void> {
    this.sharedTasks.set(this.k(installationId, row.taskKey, row.routineId, row.stepId), clone(row));
    this.persist();
  }
  async listSharedTasks(installationId: string): Promise<SharedTaskRow[]> {
    const prefix = `${installationId}\u0000`;
    return [...this.sharedTasks.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => clone(v));
  }

  async claimNotification(installationId: string, row: NotificationRow): Promise<{ claimed: boolean; current: NotificationRow }> {
    const key = this.k(installationId, row.dedupeKey);
    const cur = this.notifications.get(key);
    if (cur) return { claimed: false, current: clone(cur) };
    this.notifications.set(key, clone(row));
    this.persist();
    return { claimed: true, current: clone(row) };
  }
  async listNotifications(installationId: string, recipientId: string): Promise<NotificationRow[]> {
    const prefix = `${installationId}\u0000`;
    return [...this.notifications.entries()]
      .filter(([k, v]) => k.startsWith(prefix) && v.recipientId === recipientId)
      .map(([, v]) => clone(v))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async resolveNotifications(installationId: string, routineId: string, predicate: { dedupePrefix: string }, at: string): Promise<number> {
    let n = 0;
    const prefix = `${installationId}\u0000`;
    for (const [k, v] of this.notifications.entries()) {
      if (!k.startsWith(prefix) || v.routineId !== routineId || v.status !== 'OPEN' || !v.dedupeKey.startsWith(predicate.dedupePrefix)) continue;
      this.notifications.set(k, { ...v, status: 'RESOLVED', updatedAt: at });
      n++;
    }
    if (n) this.persist();
    return n;
  }

  async saveSetupDraft(installationId: string, draft: SetupDraftRow): Promise<void> {
    this.setupDrafts.set(this.k(installationId, draft.ownerActorId, draft.draftId), clone(draft));
    this.persist();
  }

  async listSetupDrafts(installationId: string, ownerActorId: string): Promise<SetupDraftRow[]> {
    const prefix = `${installationId}\u0000${ownerActorId}\u0000`;
    const out: SetupDraftRow[] = [];
    for (const [k, d] of this.setupDrafts.entries()) if (k.startsWith(prefix)) out.push(clone(d));
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async deleteSetupDraft(installationId: string, ownerActorId: string, draftId: string): Promise<void> {
    this.setupDrafts.delete(this.k(installationId, ownerActorId, draftId));
    this.persist();
  }

  async saveCapturePart(installationId: string, part: CapturePart): Promise<void> {
    // Idempotent per (capture, kind, part number): a retried page overwrites itself with identical content.
    this.captureParts.set(this.k(installationId, part.captureId, part.kind, part.partNumber), clone(part));
    this.persist();
  }

  async listCaptureParts(installationId: string, captureId: string): Promise<CapturePart[]> {
    const prefix = `${installationId}\u0000${captureId}\u0000`;
    const out: CapturePart[] = [];
    for (const [k, p] of this.captureParts.entries()) if (k.startsWith(prefix)) out.push(clone(p));
    return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.partNumber - b.partNumber);
  }

  /** Test hook: remove one stored part to simulate a lost write. */
  dropCapturePart(installationId: string, captureId: string, kind: CapturePart['kind'], partNumber: number): void {
    this.captureParts.delete(this.k(installationId, captureId, kind, partNumber));
  }

  async saveDecisionRecord(installationId: string, record: DecisionRecordRow): Promise<void> {
    const key = this.k(installationId, record.recordId);
    if (!this.decisionRecords.has(key)) {
      this.decisionRecords.set(key, clone(record));
      this.persist();
    }
  }

  async getDecisionRecord(installationId: string, recordId: string): Promise<DecisionRecordRow | null> {
    const r = this.decisionRecords.get(this.k(installationId, recordId));
    return r ? clone(r) : null;
  }

  async listDecisionRecords(installationId: string, routineId: string): Promise<DecisionRecordRow[]> {
    const prefix = `${installationId}\u0000`;
    return [...this.decisionRecords.entries()]
      .filter(([k, r]) => k.startsWith(prefix) && r.routineId === routineId)
      .map(([, r]) => clone(r))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async saveAdjudication(installationId: string, row: AdjudicationRecordRow): Promise<void> {
    const key = this.k(installationId, row.adjudicationId);
    if (!this.adjudications.has(key)) {
      this.adjudications.set(key, clone(row));
      this.persist();
    }
  }

  async listAdjudications(installationId: string, routineId: string, runId?: string): Promise<AdjudicationRecordRow[]> {
    const prefix = `${installationId}\u0000`;
    return [...this.adjudications.entries()]
      .filter(([k, r]) => k.startsWith(prefix) && r.routineId === routineId && (!runId || r.runId === runId))
      .map(([, r]) => clone(r))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async purgeRoutine(installationId: string, routineId: string): Promise<void> {
    for (const [k, v] of [...this.decisionRecords.entries()]) if (k.startsWith(`${installationId}\u0000`) && v.routineId === routineId) this.decisionRecords.delete(k);
    for (const [k, v] of [...this.adjudications.entries()]) if (k.startsWith(`${installationId}\u0000`) && v.routineId === routineId) this.adjudications.delete(k);
    for (const [k, v] of [...this.captureParts.entries()]) if (k.startsWith(`${installationId}\u0000`) && v.routineId === routineId) this.captureParts.delete(k);
    this.archives.delete(this.k(installationId, routineId));
    for (const [k, v] of [...this.sharedTasks.entries()]) if (k.startsWith(`${installationId}\u0000`) && v.routineId === routineId) this.sharedTasks.delete(k);
    for (const [k, v] of [...this.notifications.entries()]) if (k.startsWith(`${installationId}\u0000`) && v.routineId === routineId) this.notifications.delete(k);
    const instPrefix = `${installationId}\u0000`;
    const routPrefix = `${installationId}\u0000${routineId}\u0000`;
    this.heads.delete(this.k(installationId, routineId));
    for (const k of [...this.versions.keys()]) if (k.startsWith(routPrefix)) this.versions.delete(k);
    for (const [k, v] of [...this.snapshots.entries()]) if (k.startsWith(instPrefix) && v.routineId === routineId) this.snapshots.delete(k);
    for (const k of [...this.responses.keys()]) if (k.startsWith(routPrefix)) this.responses.delete(k);
    for (const [k, v] of [...this.runs.entries()]) if (k.startsWith(instPrefix) && v.routineId === routineId) this.runs.delete(k);
    for (const [k, v] of [...this.references.entries()]) if (k.startsWith(instPrefix) && v.routineId === routineId) this.references.delete(k);
    for (const k of [...this.cycles.keys()]) if (k.startsWith(routPrefix)) this.cycles.delete(k);
    for (const [k, v] of [...this.actions.entries()]) if (k.startsWith(instPrefix) && v.effectKey.includes(`|${routineId}|`)) this.actions.delete(k);
    for (const k of [...this.actionsByEffect.keys()]) if (k.startsWith(instPrefix) && k.includes(`|${routineId}|`)) this.actionsByEffect.delete(k);
    for (const [k, v] of [...this.actionMeta.entries()]) if (k.startsWith(instPrefix) && v.routineId === routineId) this.actionMeta.delete(k);
    for (const k of [...this.efforts.keys()]) if (k.startsWith(routPrefix)) this.efforts.delete(k);
    for (const k of [...this.audits.keys()]) if (k.startsWith(routPrefix)) this.audits.delete(k);
    for (const [k, v] of [...this.jobs.entries()]) if (k.startsWith(instPrefix) && v.routineId === routineId) this.jobs.delete(k);
    this.persist();
  }

  async purgeNamespace(installationId: string): Promise<void> {
    const prefix = `${installationId}\u0000`;
    for (const m of [
      this.heads,
      this.versions,
      this.snapshots,
      this.responses,
      this.runs,
      this.references,
      this.cycles,
      this.actions,
      this.actionsByEffect,
      this.efforts,
      this.audits,
      this.jobs,
      this.captureParts,
      this.actionMeta,
      this.setupDrafts,
      this.archives,
      this.tombstones,
      this.sharedTasks,
      this.notifications,
      this.decisionRecords,
      this.adjudications,
    ]) {
      for (const k of [...m.keys()]) {
        if (k.startsWith(prefix)) m.delete(k);
      }
    }
    this.persist();
  }
}
