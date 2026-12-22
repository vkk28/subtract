import { migrationRunner, sql, type Result, type UpdateQueryResponse } from '@forge/sql';
import type {
  ActionIntent,
  AuditEvent,
  EffortEntry,
  JobCheckpoint,
  RoutineConfig,
  SealedReferenceSet,
  TargetedResponse,
  TrialControlData,
  TrialState,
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
import { getSchemaStatus, runMigrations, type MigrationDriver, type SchemaStatus } from '../../db/migrations/runner';

const SNAPSHOT_CHUNK_SIZE = 120_000; // chars per snapshot_part row

interface SqlExecutor {
  query<T>(statement: string, params: unknown[]): Promise<T[]>;
  update(statement: string, params: unknown[]): Promise<number>;
}

export function clampLimit(limit: number, max: number): number {
  const n = Math.trunc(Number(limit));
  return Number.isFinite(n) ? Math.max(1, Math.min(max, n)) : 1;
}

/** Tags a Forge SQL failure with the statement's leading SQL text (never bound params) for redacted logs. */
function tagStatement(err: unknown, statement: string): never {
  if (err && typeof err === 'object') {
    (err as { statementHint?: string }).statementHint = statement.replace(/\s+/g, ' ').trim().slice(0, 72);
  }
  throw err;
}

function createForgeSqlExecutor(): SqlExecutor {
  return {
    async query<T>(statement: string, params: unknown[]): Promise<T[]> {
      try {
        const res = (await sql.prepare<T>(statement).bindParams(...params).execute()) as Result<T>;
        return Array.isArray(res.rows) ? (res.rows as T[]) : [];
      } catch (err) {
        return tagStatement(err, statement);
      }
    },
    async update(statement: string, params: unknown[]): Promise<number> {
      try {
        const res = (await sql.prepare<UpdateQueryResponse>(statement).bindParams(...params).execute()) as Result<UpdateQueryResponse>;
        return res.rows.affectedRows;
      } catch (err) {
        return tagStatement(err, statement);
      }
    },
  };
}

interface RawHeadRow {
  installation_id: string;
  routine_id: string;
  environment: 'SAMPLE' | 'LIVE';
  revision: number;
  coordinator_id: string;
  active_config_version: number;
  plan_hash: string;
  active_cycle_id: string | null;
  state: TrialState;
  control_data: string | null;
  expires_at: string | null;
  next_due_at: string | null;
  anchor_kind: string | null;
  anchor_id: string | null;
  retention_days: number;
  created_at: string;
  updated_at: string;
}

function mapHead(r: RawHeadRow): RoutineHeadRow {
  return {
    installationId: r.installation_id,
    routineId: r.routine_id,
    environment: r.environment,
    revision: Number(r.revision),
    coordinatorId: r.coordinator_id,
    activeConfigVersion: Number(r.active_config_version),
    planHash: r.plan_hash,
    activeCycleId: r.active_cycle_id,
    state: r.state,
    controlData: r.control_data ? (JSON.parse(r.control_data) as TrialControlData) : null,
    expiresAt: r.expires_at,
    nextDueAt: r.next_due_at,
    anchorKind: r.anchor_kind,
    anchorId: r.anchor_id,
    retentionDays: Number(r.retention_days),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class ForgeSqlTrialStore implements TrialStore {
  private readonly exec: SqlExecutor;
  private readonly driver: MigrationDriver;

  constructor(opts?: { executor?: SqlExecutor; migrationDriver?: MigrationDriver }) {
    this.exec = opts?.executor ?? createForgeSqlExecutor();
    this.driver =
      opts?.migrationDriver ??
      ({
        initialize: () => migrationRunner.initialize(),
        enqueue: (name, statement) => {
          migrationRunner.enqueue(name, statement);
          return this.driver;
        },
        list: () => migrationRunner.list(),
        run: () => migrationRunner.run(),
      } satisfies MigrationDriver);
  }

  getSchemaStatus(): Promise<SchemaStatus> {
    return getSchemaStatus(this.driver);
  }

  runMigrations(installationId: string): Promise<SchemaStatus> {
    return runMigrations(this.driver, { installationKey: installationId });
  }

  async listHeads(installationId: string): Promise<RoutineHeadRow[]> {
    const rows = await this.exec.query<RawHeadRow>(
      `SELECT * FROM routine_head WHERE installation_id = ? ORDER BY updated_at DESC`,
      [installationId],
    );
    return rows.map(mapHead);
  }

  async getHead(installationId: string, routineId: string): Promise<RoutineHeadRow | null> {
    const rows = await this.exec.query<RawHeadRow>(
      `SELECT * FROM routine_head WHERE installation_id = ? AND routine_id = ? LIMIT 1`,
      [installationId, routineId],
    );
    return rows[0] ? mapHead(rows[0]) : null;
  }

  async findHeadByAnchor(installationId: string, anchorKind: string, anchorId: string): Promise<RoutineHeadRow | null> {
    const rows = await this.exec.query<RawHeadRow>(
      `SELECT * FROM routine_head WHERE installation_id = ? AND anchor_kind = ? AND anchor_id = ? LIMIT 1`,
      [installationId, anchorKind, anchorId],
    );
    return rows[0] ? mapHead(rows[0]) : null;
  }

  async createRoutine(head: RoutineHeadRow, version: RoutineVersionRow): Promise<void> {
    await this.insertVersion(version);
    await this.exec.update(
      `INSERT IGNORE INTO routine_head (
        installation_id, routine_id, environment, revision, coordinator_id, active_config_version,
        plan_hash, active_cycle_id, state, control_data, expires_at, next_due_at,
        anchor_kind, anchor_id, retention_days, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        head.installationId,
        head.routineId,
        head.environment,
        head.revision,
        head.coordinatorId,
        head.activeConfigVersion,
        head.planHash,
        head.activeCycleId,
        head.state,
        head.controlData ? JSON.stringify(head.controlData) : null,
        head.expiresAt,
        head.nextDueAt,
        head.anchorKind,
        head.anchorId,
        head.retentionDays,
        head.createdAt,
        head.updatedAt,
      ],
    );
  }

  async insertVersion(version: RoutineVersionRow): Promise<{ inserted: boolean; existingHash: string | null }> {
    const affected = await this.exec.update(
      `INSERT IGNORE INTO routine_version (
        installation_id, routine_id, version_id, config_hash, schema_version,
        config_json, created_by, created_at, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        version.installationId,
        version.routineId,
        version.versionId,
        version.configHash,
        version.schemaVersion,
        JSON.stringify(version.config),
        version.createdBy,
        version.createdAt,
        version.reason.slice(0, 500),
      ],
    );
    if (affected === 1) return { inserted: true, existingHash: null };
    const rows = await this.exec.query<{ config_hash: string }>(
      `SELECT config_hash FROM routine_version WHERE installation_id = ? AND routine_id = ? AND version_id = ? LIMIT 1`,
      [version.installationId, version.routineId, version.versionId],
    );
    return { inserted: false, existingHash: rows[0]?.config_hash ?? null };
  }

  async getMaxVersionId(installationId: string, routineId: string): Promise<number> {
    const rows = await this.exec.query<{ max_version: number | null }>(
      `SELECT MAX(version_id) AS max_version FROM routine_version WHERE installation_id = ? AND routine_id = ?`,
      [installationId, routineId],
    );
    return Number(rows[0]?.max_version ?? 0);
  }

  async getVersion(installationId: string, routineId: string, versionId: number): Promise<RoutineVersionRow | null> {
    const rows = await this.exec.query<{
      installation_id: string;
      routine_id: string;
      version_id: number;
      config_hash: string;
      schema_version: number;
      config_json: string;
      created_by: string;
      created_at: string;
      reason: string;
    }>(
      `SELECT * FROM routine_version WHERE installation_id = ? AND routine_id = ? AND version_id = ? LIMIT 1`,
      [installationId, routineId, versionId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      installationId: r.installation_id,
      routineId: r.routine_id,
      versionId: Number(r.version_id),
      configHash: r.config_hash,
      schemaVersion: Number(r.schema_version),
      config: JSON.parse(r.config_json) as RoutineConfig,
      createdBy: r.created_by,
      createdAt: r.created_at,
      reason: r.reason,
    };
  }

  async casUpdateHead(params: CasUpdateParams): Promise<{ updated: boolean; current: RoutineHeadRow | null }> {
    const where: string[] = ['installation_id = ?', 'routine_id = ?', 'revision = ?'];
    const setParams: unknown[] = [
      params.nextState,
      params.nextPlanHash,
      params.nextActiveCycleId,
      params.nextControlData ? JSON.stringify(params.nextControlData) : null,
      params.nextExpiresAt,
      params.nextDueAt,
      params.updatedAt,
    ];
    let setClause = `revision = revision + 1, state = ?, plan_hash = ?, active_cycle_id = ?, control_data = ?, expires_at = ?, next_due_at = ?, updated_at = ?`;
    if (params.nextActiveConfigVersion !== undefined) {
      setClause += `, active_config_version = ?`;
      setParams.push(params.nextActiveConfigVersion);
    }
    const whereParams: unknown[] = [params.installationId, params.routineId, params.expectedRevision];
    if (params.expectedPlanHash !== undefined) {
      where.push('plan_hash = ?');
      whereParams.push(params.expectedPlanHash);
    }
    if (params.expectedState !== undefined) {
      where.push('state = ?');
      whereParams.push(params.expectedState);
    }
    const affected = await this.exec.update(
      `UPDATE routine_head SET ${setClause} WHERE ${where.join(' AND ')}`,
      [...setParams, ...whereParams],
    );
    const current = await this.getHead(params.installationId, params.routineId);
    return { updated: affected === 1, current };
  }

  async listDueHeads(nowIso: string): Promise<RoutineHeadRow[]> {
    const rows = await this.exec.query<RawHeadRow>(
      `SELECT * FROM routine_head WHERE (next_due_at IS NOT NULL AND next_due_at <= ?) OR (expires_at IS NOT NULL AND expires_at <= ?)`,
      [nowIso, nowIso],
    );
    return rows.map(mapHead);
  }

  async saveSnapshot(installationId: string, snapshot: SnapshotPayload): Promise<void> {
    const raw = JSON.stringify(snapshot);
    const totalParts = Math.max(1, Math.ceil(raw.length / SNAPSHOT_CHUNK_SIZE));
    for (let i = 0; i < totalParts; i++) {
      const chunk = raw.slice(i * SNAPSHOT_CHUNK_SIZE, (i + 1) * SNAPSHOT_CHUNK_SIZE);
      await this.exec.update(
        `REPLACE INTO snapshot_part (
          installation_id, snapshot_id, part_number, routine_id, period_key,
          source_revision, access_scope, completeness, is_final_part, payload_digest, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          installationId,
          snapshot.snapshotId,
          i,
          snapshot.routineId,
          snapshot.periodKey,
          snapshot.sourceRevision,
          snapshot.accessScope,
          snapshot.completeness,
          i === totalParts - 1 ? 1 : 0,
          snapshot.digest,
          chunk,
          snapshot.createdAt,
        ],
      );
    }
  }

  private async reassembleSnapshot(installationId: string, snapshotId: string): Promise<SnapshotPayload | null> {
    const parts = await this.exec.query<{ part_number: number; is_final_part: number; payload_json: string }>(
      `SELECT part_number, is_final_part, payload_json FROM snapshot_part WHERE installation_id = ? AND snapshot_id = ? ORDER BY part_number ASC`,
      [installationId, snapshotId],
    );
    if (parts.length === 0) return null;
    const last = parts[parts.length - 1]!;
    if (!last.is_final_part) return null;
    return JSON.parse(parts.map((p) => p.payload_json).join('')) as SnapshotPayload;
  }

  async getLatestSnapshot(installationId: string, routineId: string, periodKey?: string): Promise<SnapshotPayload | null> {
    const rows = periodKey
      ? await this.exec.query<{ snapshot_id: string }>(
          `SELECT snapshot_id FROM snapshot_part WHERE installation_id = ? AND routine_id = ? AND period_key = ? AND is_final_part = 1 AND access_scope != 'response' ORDER BY created_at DESC LIMIT 1`,
          [installationId, routineId, periodKey],
        )
      : await this.exec.query<{ snapshot_id: string }>(
          `SELECT snapshot_id FROM snapshot_part WHERE installation_id = ? AND routine_id = ? AND is_final_part = 1 AND access_scope != 'response' ORDER BY created_at DESC LIMIT 1`,
          [installationId, routineId],
        );
    if (!rows[0]) return null;
    return this.reassembleSnapshot(installationId, rows[0].snapshot_id);
  }

  async listSnapshots(installationId: string, routineId: string): Promise<SnapshotPayload[]> {
    const rows = await this.exec.query<{ snapshot_id: string }>(
      `SELECT snapshot_id FROM snapshot_part WHERE installation_id = ? AND routine_id = ? AND is_final_part = 1 AND access_scope != 'response' ORDER BY created_at DESC LIMIT 20`,
      [installationId, routineId],
    );
    const out: SnapshotPayload[] = [];
    for (const r of rows) {
      const s = await this.reassembleSnapshot(installationId, r.snapshot_id);
      if (s) out.push(s);
    }
    return out;
  }

  async saveResponse(installationId: string, routineId: string, response: TargetedResponse): Promise<void> {
    // Versioned reply history (migration 011). A retry of the same response ID is idempotent.
    await this.exec.update(
      `INSERT IGNORE INTO response_record (
        installation_id, routine_id, period_key, scope_id, obligation_id, response_id, submitted_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        installationId,
        routineId,
        response.periodKey,
        response.scope,
        response.obligationId ?? '*',
        response.id,
        response.submittedAt ?? '',
        JSON.stringify(response),
      ],
    );
  }

  async listResponses(installationId: string, routineId: string, periodKey?: string): Promise<TargetedResponse[]> {
    const current = periodKey
      ? await this.exec.query<{ payload_json: string }>(
          `SELECT payload_json FROM response_record WHERE installation_id = ? AND routine_id = ? AND period_key = ? ORDER BY period_key, scope_id, submitted_at, response_id`,
          [installationId, routineId, periodKey],
        )
      : await this.exec.query<{ payload_json: string }>(
          `SELECT payload_json FROM response_record WHERE installation_id = ? AND routine_id = ? ORDER BY period_key, scope_id, submitted_at, response_id`,
          [installationId, routineId],
        );
    // Legacy replies (pre-011) were stored as snapshot parts; keep them readable without inventing confirmations.
    const legacy = periodKey
      ? await this.exec.query<{ payload_json: string }>(
          `SELECT payload_json FROM snapshot_part WHERE installation_id = ? AND routine_id = ? AND period_key = ? AND access_scope = 'response'`,
          [installationId, routineId, periodKey],
        )
      : await this.exec.query<{ payload_json: string }>(
          `SELECT payload_json FROM snapshot_part WHERE installation_id = ? AND routine_id = ? AND access_scope = 'response'`,
          [installationId, routineId],
        );
    const seen = new Set<string>();
    const out: TargetedResponse[] = [];
    for (const r of [...legacy, ...current]) {
      const parsed = JSON.parse(r.payload_json) as TargetedResponse;
      if (seen.has(parsed.id)) continue;
      seen.add(parsed.id);
      out.push(parsed);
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
    await this.exec.update(
      `REPLACE INTO run (
        installation_id, run_id, routine_id, routine_version, snapshot_digest,
        engine_version, plan_key, plan_hash, prediction_digest, proof_status,
        hypothetical, frozen, created_by, created_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.installationId,
        run.runId,
        run.routineId,
        run.routineVersion,
        run.snapshotDigest,
        run.engineVersion,
        run.planKey.slice(0, 512),
        run.planHash,
        run.predictionDigest,
        run.proofStatus,
        run.hypothetical ? 1 : 0,
        run.frozen ? 1 : 0,
        run.createdBy,
        run.createdAt,
        JSON.stringify(run),
      ],
    );
  }

  async getRun(installationId: string, runId: string): Promise<RunRecord | null> {
    const rows = await this.exec.query<{ payload_json: string }>(
      `SELECT payload_json FROM run WHERE installation_id = ? AND run_id = ? LIMIT 1`,
      [installationId, runId],
    );
    return rows[0] ? (JSON.parse(rows[0].payload_json) as RunRecord) : null;
  }

  async listRuns(installationId: string, routineId: string): Promise<RunRecord[]> {
    const rows = await this.exec.query<{ payload_json: string }>(
      `SELECT payload_json FROM run WHERE installation_id = ? AND routine_id = ? ORDER BY created_at DESC LIMIT 50`,
      [installationId, routineId],
    );
    return rows.map((r) => JSON.parse(r.payload_json) as RunRecord);
  }

  async saveReferenceSet(installationId: string, ref: SealedReferenceSet): Promise<void> {
    for (const entry of ref.entries) {
      for (const [obId, ids] of Object.entries(entry.expectedByObligation)) {
        await this.exec.update(
          `INSERT INTO reference_case (
            installation_id, reference_set_id, routine_id, period_key, obligation_id,
            expected_ids_json, adjudicated_by, adjudicated_at, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            installationId,
            ref.id,
            ref.routineId,
            entry.periodKey,
            obId,
            JSON.stringify(ids),
            entry.adjudicatedBy ?? ref.sealedBy,
            entry.adjudicatedAt ?? ref.sealedAt,
            entry.notes ?? null,
          ],
        );
      }
    }
  }

  async getReferenceSet(installationId: string, referenceSetId: string): Promise<SealedReferenceSet | null> {
    const rows = await this.exec.query<{
      reference_set_id: string;
      routine_id: string;
      period_key: string;
      obligation_id: string;
      expected_ids_json: string;
      adjudicated_by: string;
      adjudicated_at: string;
      notes: string | null;
    }>(
      `SELECT * FROM reference_case WHERE installation_id = ? AND reference_set_id = ?`,
      [installationId, referenceSetId],
    );
    if (rows.length === 0) return null;
    const byPeriod = new Map<string, SealedReferenceSet['entries'][number]>();
    for (const r of rows) {
      const existing = byPeriod.get(r.period_key) ?? {
        periodKey: r.period_key,
        expectedByObligation: {},
        adjudicatedBy: r.adjudicated_by,
        adjudicatedAt: r.adjudicated_at,
        notes: r.notes ?? undefined,
      };
      existing.expectedByObligation[r.obligation_id] = JSON.parse(r.expected_ids_json) as string[];
      byPeriod.set(r.period_key, existing);
    }
    return {
      id: rows[0]!.reference_set_id,
      routineId: rows[0]!.routine_id,
      sealedBy: rows[0]!.adjudicated_by,
      sealedAt: rows[0]!.adjudicated_at,
      entries: [...byPeriod.values()].sort((a, b) => a.periodKey.localeCompare(b.periodKey)),
    };
  }

  async getLatestReferenceSet(installationId: string, routineId: string): Promise<SealedReferenceSet | null> {
    const rows = await this.exec.query<{ reference_set_id: string }>(
      `SELECT reference_set_id FROM reference_case WHERE installation_id = ? AND routine_id = ? ORDER BY adjudicated_at DESC LIMIT 1`,
      [installationId, routineId],
    );
    if (!rows[0]) return null;
    return this.getReferenceSet(installationId, rows[0].reference_set_id);
  }

  async saveCycleRecord(row: CycleRecordRow): Promise<void> {
    await this.exec.update(
      `REPLACE INTO cycle_record (
        installation_id, routine_id, cycle_key, revision, plan_hash, disposition, payload_json, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.installationId, row.routineId, row.cycleKey, row.revision, row.planHash, row.disposition, JSON.stringify(row.controlData), row.recordedAt],
    );
  }

  async listCycleRecords(installationId: string, routineId: string): Promise<CycleRecordRow[]> {
    const rows = await this.exec.query<{
      installation_id: string;
      routine_id: string;
      cycle_key: string;
      revision: number;
      plan_hash: string;
      disposition: string;
      payload_json: string;
      recorded_at: string;
    }>(
      `SELECT * FROM cycle_record WHERE installation_id = ? AND routine_id = ? ORDER BY recorded_at DESC LIMIT 50`,
      [installationId, routineId],
    );
    return rows.map((r) => ({
      installationId: r.installation_id,
      routineId: r.routine_id,
      cycleKey: r.cycle_key,
      revision: Number(r.revision),
      planHash: r.plan_hash,
      disposition: r.disposition,
      controlData: JSON.parse(r.payload_json) as TrialControlData,
      recordedAt: r.recorded_at,
    }));
  }

  async upsertAction(installationId: string, routineId: string, cycleKey: string, action: ActionIntent, updatedAt: string): Promise<void> {
    await this.exec.update(
      `REPLACE INTO action_record (
        installation_id, action_id, effect_key, routine_id, cycle_key, status,
        external_issue_id, external_issue_key, correlation_marker, attempts, last_attempt_at, payload_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        installationId,
        action.actionId,
        action.effectKey,
        routineId,
        cycleKey,
        action.status,
        action.externalIssueId ?? null,
        action.externalIssueKey ?? null,
        action.correlationMarker,
        action.attempts,
        action.lastAttemptAt ?? null,
        JSON.stringify(action),
        updatedAt,
      ],
    );
  }

  async claimAction(
    installationId: string,
    routineId: string,
    cycleKey: string,
    action: ActionIntent,
    updatedAt: string,
  ): Promise<{ claimed: boolean; current: ActionIntent }> {
    // Conditional insert guarded by UNIQUE (installation_id, effect_key): exactly one caller wins.
    const affected = await this.exec.update(
      `INSERT IGNORE INTO action_record (
        installation_id, action_id, effect_key, routine_id, cycle_key, status,
        external_issue_id, external_issue_key, correlation_marker, attempts, last_attempt_at, payload_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        installationId,
        action.actionId,
        action.effectKey,
        routineId,
        cycleKey,
        action.status,
        action.externalIssueId ?? null,
        action.externalIssueKey ?? null,
        action.correlationMarker,
        action.attempts,
        action.lastAttemptAt ?? null,
        JSON.stringify(action),
        updatedAt,
      ],
    );
    if (affected === 1) return { claimed: true, current: action };
    const existing = await this.getActionByEffectKey(installationId, action.effectKey);
    return { claimed: false, current: existing ?? action };
  }

  async transitionAction(
    installationId: string,
    routineId: string,
    cycleKey: string,
    expectedStatus: ActionIntent['status'],
    next: ActionIntent,
    updatedAt: string,
  ): Promise<boolean> {
    const affected = await this.exec.update(
      `UPDATE action_record SET status = ?, external_issue_id = ?, external_issue_key = ?, attempts = ?, last_attempt_at = ?, payload_json = ?, updated_at = ?
       WHERE installation_id = ? AND action_id = ? AND routine_id = ? AND cycle_key = ? AND status = ?`,
      [
        next.status,
        next.externalIssueId ?? null,
        next.externalIssueKey ?? null,
        next.attempts,
        next.lastAttemptAt ?? null,
        JSON.stringify(next),
        updatedAt,
        installationId,
        next.actionId,
        routineId,
        cycleKey,
        expectedStatus,
      ],
    );
    return affected === 1;
  }

  async getAction(installationId: string, actionId: string): Promise<ActionIntent | null> {
    const rows = await this.exec.query<{ payload_json: string }>(
      `SELECT payload_json FROM action_record WHERE installation_id = ? AND action_id = ? LIMIT 1`,
      [installationId, actionId],
    );
    return rows[0] ? (JSON.parse(rows[0].payload_json) as ActionIntent) : null;
  }

  async getActionByEffectKey(installationId: string, effectKey: string): Promise<ActionIntent | null> {
    const rows = await this.exec.query<{ payload_json: string }>(
      `SELECT payload_json FROM action_record WHERE installation_id = ? AND effect_key = ? LIMIT 1`,
      [installationId, effectKey],
    );
    return rows[0] ? (JSON.parse(rows[0].payload_json) as ActionIntent) : null;
  }

  async listActions(installationId: string, routineId: string, cycleKey?: string): Promise<ActionIntent[]> {
    const rows = cycleKey
      ? await this.exec.query<{ payload_json: string }>(
          `SELECT payload_json FROM action_record WHERE installation_id = ? AND routine_id = ? AND cycle_key = ?`,
          [installationId, routineId, cycleKey],
        )
      : await this.exec.query<{ payload_json: string }>(
          `SELECT payload_json FROM action_record WHERE installation_id = ? AND routine_id = ?`,
          [installationId, routineId],
        );
    return rows.map((r) => JSON.parse(r.payload_json) as ActionIntent);
  }

  async saveEffortEntry(installationId: string, entry: EffortEntry): Promise<boolean> {
    const affected = await this.exec.update(
      `INSERT IGNORE INTO effort_entry (
        installation_id, entry_id, routine_id, cycle_key, source_key, actor_id,
        role, scope, phase, category, minutes, evidence_quality, note, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        installationId,
        entry.id,
        entry.routineId,
        entry.cycleKey,
        entry.sourceKey,
        entry.actorId,
        entry.role,
        entry.scope ?? null,
        entry.phase,
        entry.category,
        entry.minutes,
        entry.evidenceQuality,
        entry.note.slice(0, 500),
        entry.recordedAt,
      ],
    );
    return affected === 1;
  }

  async listEffortEntries(installationId: string, routineId: string, cycleKey?: string): Promise<EffortEntry[]> {
    const rows = cycleKey
      ? await this.exec.query<Record<string, unknown>>(
          `SELECT * FROM effort_entry WHERE installation_id = ? AND routine_id = ? AND cycle_key = ? ORDER BY recorded_at DESC`,
          [installationId, routineId, cycleKey],
        )
      : await this.exec.query<Record<string, unknown>>(
          `SELECT * FROM effort_entry WHERE installation_id = ? AND routine_id = ? ORDER BY recorded_at DESC`,
          [installationId, routineId],
        );
    return rows.map((r) => ({
      id: String(r.entry_id),
      routineId: String(r.routine_id),
      cycleKey: String(r.cycle_key),
      sourceKey: String(r.source_key),
      actorId: String(r.actor_id),
      role: r.role as EffortEntry['role'],
      scope: r.scope ? String(r.scope) : undefined,
      phase: r.phase as EffortEntry['phase'],
      category: r.category as EffortEntry['category'],
      minutes: Number(r.minutes),
      evidenceQuality: r.evidence_quality as EffortEntry['evidenceQuality'],
      note: String(r.note ?? ''),
      recordedAt: String(r.recorded_at),
    }));
  }

  async appendAuditEvents(installationId: string, events: AuditEvent[]): Promise<void> {
    for (const e of events) {
      // Never drop an audit entry on an ordinal collision; a retry of the same event ID is idempotent.
      for (let attempt = 0, ord = e.ordinal; attempt < 64; attempt++, ord++) {
        const affected = await this.exec.update(
          `INSERT IGNORE INTO audit_event (
            installation_id, routine_id, revision, ordinal, event_id, actor_id,
            operation, changed_scope, reason, source_hashes_json, result, summary, correlation_id, occurred_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            installationId,
            e.routineId,
            e.revision,
            ord,
            e.id,
            e.actorId,
            e.operation,
            e.changedScope,
            e.reason.slice(0, 500),
            JSON.stringify(e.sourceHashes),
            e.result,
            e.summary.slice(0, 500),
            e.correlationId,
            e.occurredAt,
          ],
        );
        if (affected === 1) break;
        const dup = await this.exec.query<{ event_id: string }>(
          `SELECT event_id FROM audit_event WHERE installation_id = ? AND routine_id = ? AND event_id = ? LIMIT 1`,
          [installationId, e.routineId, e.id],
        );
        if (dup.length > 0) break;
      }
    }
  }

  async listAuditEvents(installationId: string, routineId: string, limit = 100): Promise<AuditEvent[]> {
    const rows = await this.exec.query<Record<string, unknown>>(
      // Forge SQL rejects a bound placeholder for LIMIT, so inline a clamped integer instead.
      `SELECT * FROM audit_event WHERE installation_id = ? AND routine_id = ? ORDER BY revision DESC, ordinal DESC LIMIT ${clampLimit(limit, 500)}`,
      [installationId, routineId],
    );
    return rows.map((r) => ({
      id: String(r.event_id),
      routineId: String(r.routine_id),
      revision: Number(r.revision),
      ordinal: Number(r.ordinal),
      actorId: String(r.actor_id),
      operation: String(r.operation),
      changedScope: String(r.changed_scope),
      reason: String(r.reason ?? ''),
      sourceHashes: JSON.parse(String(r.source_hashes_json ?? '[]')) as string[],
      result: r.result as AuditEvent['result'],
      summary: String(r.summary ?? ''),
      correlationId: String(r.correlation_id),
      occurredAt: String(r.occurred_at),
    }));
  }

  async saveJobCheckpoint(installationId: string, job: JobCheckpoint): Promise<void> {
    await this.exec.update(
      `REPLACE INTO job_checkpoint (
        installation_id, job_id, routine_id, routine_version, type, owner_actor_id,
        status, cursor_token, retry_count, expires_at, payload_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        installationId,
        job.jobId,
        job.routineId,
        job.routineVersion,
        job.type,
        job.ownerActorId,
        job.status,
        job.cursor,
        job.retryCount,
        job.expiresAt,
        JSON.stringify(job),
        job.updatedAt,
      ],
    );
  }

  async getJobCheckpoint(installationId: string, jobId: string): Promise<JobCheckpoint | null> {
    const rows = await this.exec.query<{ payload_json: string }>(
      `SELECT payload_json FROM job_checkpoint WHERE installation_id = ? AND job_id = ? LIMIT 1`,
      [installationId, jobId],
    );
    return rows[0] ? (JSON.parse(rows[0].payload_json) as JobCheckpoint) : null;
  }

  async setArchived(installationId: string, routineId: string, by: string, at: string, reason: string): Promise<void> {
    await this.exec.update(
      `REPLACE INTO routine_archive (installation_id, routine_id, archived_by, archived_at, reason) VALUES (?, ?, ?, ?, ?)`,
      [installationId, routineId, by, at, reason.slice(0, 500)],
    );
  }
  async getArchive(installationId: string, routineId: string) {
    const rows = await this.exec.query<{ archived_by: string; archived_at: string; reason: string }>(
      `SELECT archived_by, archived_at, reason FROM routine_archive WHERE installation_id = ? AND routine_id = ? LIMIT 1`,
      [installationId, routineId],
    );
    return rows[0] ? { archivedBy: rows[0].archived_by, archivedAt: rows[0].archived_at, reason: rows[0].reason } : null;
  }
  async clearArchived(installationId: string, routineId: string): Promise<void> {
    await this.exec.update(`DELETE FROM routine_archive WHERE installation_id = ? AND routine_id = ?`, [installationId, routineId]);
  }
  async addTombstone(installationId: string, routineId: string, by: string, at: string): Promise<void> {
    await this.exec.update(`INSERT IGNORE INTO retention_tombstone (installation_id, routine_id, purged_by, purged_at) VALUES (?, ?, ?, ?)`, [installationId, routineId, by, at]);
  }
  async hasTombstone(installationId: string, routineId: string): Promise<boolean> {
    const rows = await this.exec.query<{ routine_id: string }>(`SELECT routine_id FROM retention_tombstone WHERE installation_id = ? AND routine_id = ? LIMIT 1`, [installationId, routineId]);
    return rows.length > 0;
  }

  async saveSharedTask(installationId: string, row: SharedTaskRow): Promise<void> {
    await this.exec.update(
      `REPLACE INTO shared_task (installation_id, task_key, routine_id, step_id, status, confirmed_by, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [installationId, row.taskKey, row.routineId, row.stepId, row.status, row.confirmedBy, JSON.stringify(row), row.updatedAt],
    );
  }
  async listSharedTasks(installationId: string): Promise<SharedTaskRow[]> {
    const rows = await this.exec.query<{ payload_json: string }>(`SELECT payload_json FROM shared_task WHERE installation_id = ?`, [installationId]);
    return rows.map((r) => JSON.parse(r.payload_json) as SharedTaskRow);
  }

  async claimNotification(installationId: string, row: NotificationRow): Promise<{ claimed: boolean; current: NotificationRow }> {
    const affected = await this.exec.update(
      `INSERT IGNORE INTO notification (installation_id, dedupe_key, routine_id, recipient_id, status, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [installationId, row.dedupeKey.slice(0, 255), row.routineId, row.recipientId, row.status, JSON.stringify(row), row.createdAt, row.updatedAt],
    );
    if (affected === 1) return { claimed: true, current: row };
    const rows = await this.exec.query<{ payload_json: string }>(`SELECT payload_json FROM notification WHERE installation_id = ? AND dedupe_key = ? LIMIT 1`, [installationId, row.dedupeKey.slice(0, 255)]);
    return { claimed: false, current: rows[0] ? (JSON.parse(rows[0].payload_json) as NotificationRow) : row };
  }
  async listNotifications(installationId: string, recipientId: string): Promise<NotificationRow[]> {
    const rows = await this.exec.query<{ payload_json: string }>(
      `SELECT payload_json FROM notification WHERE installation_id = ? AND recipient_id = ? ORDER BY created_at ASC`,
      [installationId, recipientId],
    );
    return rows.map((r) => JSON.parse(r.payload_json) as NotificationRow);
  }
  async resolveNotifications(installationId: string, routineId: string, predicate: { dedupePrefix: string }, at: string): Promise<number> {
    const rows = await this.exec.query<{ dedupe_key: string; payload_json: string }>(
      `SELECT dedupe_key, payload_json FROM notification WHERE installation_id = ? AND routine_id = ? AND status = 'OPEN'`,
      [installationId, routineId],
    );
    let n = 0;
    for (const r of rows) {
      if (!r.dedupe_key.startsWith(predicate.dedupePrefix)) continue;
      const row = { ...(JSON.parse(r.payload_json) as NotificationRow), status: 'RESOLVED' as const, updatedAt: at };
      n += await this.exec.update(`UPDATE notification SET status = 'RESOLVED', payload_json = ?, updated_at = ? WHERE installation_id = ? AND dedupe_key = ?`, [JSON.stringify(row), at, installationId, r.dedupe_key]);
    }
    return n;
  }

  async saveSetupDraft(installationId: string, draft: SetupDraftRow): Promise<void> {
    await this.exec.update(
      `REPLACE INTO setup_draft (installation_id, owner_actor_id, draft_id, environment, step, payload_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [installationId, draft.ownerActorId, draft.draftId, draft.environment, draft.step, JSON.stringify(draft.draft), draft.updatedAt],
    );
  }

  async listSetupDrafts(installationId: string, ownerActorId: string): Promise<SetupDraftRow[]> {
    const rows = await this.exec.query<Record<string, unknown>>(
      `SELECT * FROM setup_draft WHERE installation_id = ? AND owner_actor_id = ? ORDER BY updated_at DESC LIMIT 50`,
      [installationId, ownerActorId],
    );
    return rows.map((r) => ({
      draftId: String(r.draft_id),
      ownerActorId: String(r.owner_actor_id),
      environment: r.environment as SetupDraftRow['environment'],
      step: Number(r.step),
      draft: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
      updatedAt: String(r.updated_at),
    }));
  }

  async deleteSetupDraft(installationId: string, ownerActorId: string, draftId: string): Promise<void> {
    await this.exec.update(`DELETE FROM setup_draft WHERE installation_id = ? AND owner_actor_id = ? AND draft_id = ?`, [installationId, ownerActorId, draftId]);
  }

  async saveCapturePart(installationId: string, part: CapturePart): Promise<void> {
    await this.exec.update(
      `REPLACE INTO capture_part (
        installation_id, capture_id, part_kind, part_number, routine_id, cursor_in, cursor_out,
        item_count, payload_digest, payload_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        installationId,
        part.captureId,
        part.kind,
        part.partNumber,
        part.routineId,
        part.cursorIn ? part.cursorIn.slice(0, 512) : null,
        part.cursorOut ? part.cursorOut.slice(0, 512) : null,
        part.itemCount,
        part.digest,
        JSON.stringify(part.payload),
        part.createdAt,
      ],
    );
  }

  async listCaptureParts(installationId: string, captureId: string): Promise<CapturePart[]> {
    const rows = await this.exec.query<Record<string, unknown>>(
      `SELECT * FROM capture_part WHERE installation_id = ? AND capture_id = ? ORDER BY part_kind ASC, part_number ASC`,
      [installationId, captureId],
    );
    return rows.map((r) => ({
      captureId: String(r.capture_id),
      routineId: String(r.routine_id),
      kind: r.part_kind as CapturePart['kind'],
      partNumber: Number(r.part_number),
      cursorIn: r.cursor_in ? String(r.cursor_in) : null,
      cursorOut: r.cursor_out ? String(r.cursor_out) : null,
      itemCount: Number(r.item_count),
      digest: String(r.payload_digest),
      payload: JSON.parse(String(r.payload_json)) as unknown,
      createdAt: String(r.created_at),
    }));
  }

  async saveDecisionRecord(installationId: string, record: DecisionRecordRow): Promise<void> {
    await this.exec.update(
      `INSERT IGNORE INTO decision_record (
        installation_id, record_id, routine_id, period_key, config_version, created_by, created_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        installationId,
        record.recordId,
        record.routineId,
        record.periodKey,
        record.configVersion,
        record.createdBy,
        record.createdAt,
        JSON.stringify(record.payload),
      ],
    );
  }

  async getDecisionRecord(installationId: string, recordId: string): Promise<DecisionRecordRow | null> {
    const rows = await this.exec.query<Record<string, unknown>>(
      `SELECT * FROM decision_record WHERE installation_id = ? AND record_id = ? LIMIT 1`,
      [installationId, recordId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      recordId: String(r.record_id),
      routineId: String(r.routine_id),
      periodKey: String(r.period_key),
      configVersion: Number(r.config_version),
      createdBy: String(r.created_by),
      createdAt: String(r.created_at),
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
    };
  }

  async listDecisionRecords(installationId: string, routineId: string): Promise<DecisionRecordRow[]> {
    const rows = await this.exec.query<Record<string, unknown>>(
      `SELECT * FROM decision_record WHERE installation_id = ? AND routine_id = ? ORDER BY created_at DESC LIMIT ${clampLimit(50, 200)}`,
      [installationId, routineId],
    );
    return rows.map((r) => ({
      recordId: String(r.record_id),
      routineId: String(r.routine_id),
      periodKey: String(r.period_key),
      configVersion: Number(r.config_version),
      createdBy: String(r.created_by),
      createdAt: String(r.created_at),
      payload: JSON.parse(String(r.payload_json)) as Record<string, unknown>,
    }));
  }

  async saveAdjudication(installationId: string, row: AdjudicationRecordRow): Promise<void> {
    await this.exec.update(
      `INSERT IGNORE INTO adjudication_record (
        installation_id, adjudication_id, routine_id, run_id, period_key, obligation_id,
        subject_id, kind, author_id, created_at, supersedes_id, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        installationId,
        row.adjudicationId,
        row.routineId,
        row.runId,
        row.periodKey,
        row.obligationId,
        row.subjectId,
        row.kind,
        row.authorId,
        row.createdAt,
        row.supersedesId,
        JSON.stringify({ rationale: row.rationale, evidenceRef: row.evidenceRef }),
      ],
    );
  }

  async listAdjudications(installationId: string, routineId: string, runId?: string): Promise<AdjudicationRecordRow[]> {
    const rows = runId
      ? await this.exec.query<Record<string, unknown>>(
          `SELECT * FROM adjudication_record WHERE installation_id = ? AND routine_id = ? AND run_id = ? ORDER BY created_at ASC`,
          [installationId, routineId, runId],
        )
      : await this.exec.query<Record<string, unknown>>(
          `SELECT * FROM adjudication_record WHERE installation_id = ? AND routine_id = ? ORDER BY created_at ASC`,
          [installationId, routineId],
        );
    return rows.map((r) => {
      const extra = JSON.parse(String(r.payload_json)) as { rationale?: string; evidenceRef?: string };
      return {
        adjudicationId: String(r.adjudication_id),
        routineId: String(r.routine_id),
        runId: String(r.run_id),
        periodKey: String(r.period_key),
        obligationId: String(r.obligation_id),
        subjectId: r.subject_id ? String(r.subject_id) : null,
        kind: r.kind as AdjudicationRecordRow['kind'],
        authorId: String(r.author_id),
        createdAt: String(r.created_at),
        supersedesId: r.supersedes_id ? String(r.supersedes_id) : null,
        rationale: extra.rationale ?? '',
        evidenceRef: extra.evidenceRef ?? '',
      };
    });
  }

  async purgeRoutine(installationId: string, routineId: string): Promise<void> {
    const tables = [
      'adjudication_record',
      'decision_record',
      'response_record',
      'capture_part',
      'shared_task',
      'notification',
      'routine_archive',
      'job_checkpoint',
      'audit_event',
      'effort_entry',
      'action_record',
      'cycle_record',
      'reference_case',
      'run',
      'snapshot_part',
      'routine_version',
      'routine_head',
    ];
    for (const t of tables) {
      await this.exec.update(`DELETE FROM ${t} WHERE installation_id = ? AND routine_id = ?`, [installationId, routineId]);
    }
  }

  async purgeNamespace(installationId: string): Promise<void> {
    const tables = [
      'response_record',
      'capture_part',
      'job_checkpoint',
      'audit_event',
      'effort_entry',
      'action_record',
      'cycle_record',
      'reference_case',
      'run',
      'snapshot_part',
      'routine_version',
      'routine_head',
    ];
    for (const t of tables) {
      await this.exec.update(`DELETE FROM ${t} WHERE installation_id = ?`, [installationId]);
    }
    for (const t of ['setup_draft', 'adjudication_record', 'decision_record', 'response_record', 'capture_part', 'shared_task', 'notification', 'routine_archive', 'retention_tombstone']) {
      await this.exec.update(`DELETE FROM ${t} WHERE installation_id = ?`, [installationId]);
    }
  }
}
