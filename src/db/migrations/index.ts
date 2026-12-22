/**
 * Ordered, immutable, idempotent DDL migrations for Forge SQL (MySQL engine).
 * Implements all 10 tables required by SUBTRACT_IMPLEMENTATION_PLAN.md §10.
 *
 * Rules:
 * - Never edit an already-shipped migration name/statement; append a new one.
 * - One statement per operation (Forge SQL constraint).
 * - Parameterized queries and application-enforced cleanup/relationships.
 */

export interface MigrationOperation {
  readonly name: string;
  readonly statement: string;
}

export const REQUIRED_MIGRATION_NAME = '019_create_adjudication_record';

export const MIGRATIONS: ReadonlyArray<MigrationOperation> = [
  {
    name: '001_create_routine_head',
    statement: `
      CREATE TABLE IF NOT EXISTS routine_head (
        installation_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        environment VARCHAR(16) NOT NULL,
        revision INT NOT NULL DEFAULT 1,
        coordinator_id VARCHAR(191) NOT NULL,
        active_config_version INT NOT NULL DEFAULT 1,
        plan_hash VARCHAR(128) NOT NULL DEFAULT '',
        active_cycle_id VARCHAR(128) NULL,
        state VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
        control_data MEDIUMTEXT NULL,
        expires_at VARCHAR(40) NULL,
        next_due_at VARCHAR(40) NULL,
        anchor_kind VARCHAR(32) NULL,
        anchor_id VARCHAR(191) NULL,
        retention_days INT NOT NULL DEFAULT 90,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, routine_id),
        INDEX idx_routine_head_due (installation_id, next_due_at),
        INDEX idx_routine_head_anchor (installation_id, anchor_kind, anchor_id)
      )
    `.trim(),
  },
  {
    name: '002_create_routine_version',
    statement: `
      CREATE TABLE IF NOT EXISTS routine_version (
        installation_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        version_id INT NOT NULL,
        config_hash VARCHAR(128) NOT NULL,
        schema_version INT NOT NULL DEFAULT 1,
        config_json MEDIUMTEXT NOT NULL,
        created_by VARCHAR(191) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        reason VARCHAR(500) NOT NULL DEFAULT '',
        PRIMARY KEY (installation_id, routine_id, version_id)
      )
    `.trim(),
  },
  {
    name: '003_create_snapshot_part',
    statement: `
      CREATE TABLE IF NOT EXISTS snapshot_part (
        installation_id VARCHAR(191) NOT NULL,
        snapshot_id VARCHAR(191) NOT NULL,
        part_number INT NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        period_key VARCHAR(64) NOT NULL,
        source_revision VARCHAR(191) NOT NULL,
        access_scope VARCHAR(191) NOT NULL,
        completeness VARCHAR(32) NOT NULL,
        is_final_part TINYINT(1) NOT NULL DEFAULT 0,
        payload_digest VARCHAR(128) NOT NULL,
        payload_json MEDIUMTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, snapshot_id, part_number),
        INDEX idx_snapshot_routine_period (installation_id, routine_id, period_key)
      )
    `.trim(),
  },
  {
    name: '004_create_run',
    statement: `
      CREATE TABLE IF NOT EXISTS run (
        installation_id VARCHAR(191) NOT NULL,
        run_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        routine_version INT NOT NULL,
        snapshot_digest VARCHAR(128) NOT NULL,
        engine_version VARCHAR(32) NOT NULL,
        plan_key VARCHAR(512) NOT NULL,
        plan_hash VARCHAR(128) NOT NULL,
        prediction_digest VARCHAR(128) NOT NULL,
        proof_status VARCHAR(32) NOT NULL,
        hypothetical TINYINT(1) NOT NULL DEFAULT 0,
        frozen TINYINT(1) NOT NULL DEFAULT 0,
        created_by VARCHAR(191) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        payload_json MEDIUMTEXT NOT NULL,
        PRIMARY KEY (installation_id, run_id),
        INDEX idx_run_routine (installation_id, routine_id, created_at)
      )
    `.trim(),
  },
  {
    name: '005_create_reference_case',
    statement: `
      CREATE TABLE IF NOT EXISTS reference_case (
        installation_id VARCHAR(191) NOT NULL,
        reference_set_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        period_key VARCHAR(64) NOT NULL,
        obligation_id VARCHAR(128) NOT NULL,
        expected_ids_json TEXT NOT NULL,
        adjudicated_by VARCHAR(191) NOT NULL,
        adjudicated_at VARCHAR(40) NOT NULL,
        notes VARCHAR(500) NULL,
        PRIMARY KEY (installation_id, reference_set_id, period_key, obligation_id),
        INDEX idx_ref_routine (installation_id, routine_id)
      )
    `.trim(),
  },
  {
    name: '006_create_cycle_record',
    statement: `
      CREATE TABLE IF NOT EXISTS cycle_record (
        installation_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        cycle_key VARCHAR(128) NOT NULL,
        revision INT NOT NULL,
        plan_hash VARCHAR(128) NOT NULL,
        disposition VARCHAR(32) NOT NULL,
        payload_json MEDIUMTEXT NOT NULL,
        recorded_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, routine_id, cycle_key, revision)
      )
    `.trim(),
  },
  {
    name: '007_create_action_record',
    statement: `
      CREATE TABLE IF NOT EXISTS action_record (
        installation_id VARCHAR(191) NOT NULL,
        action_id VARCHAR(191) NOT NULL,
        effect_key VARCHAR(255) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        cycle_key VARCHAR(128) NOT NULL,
        status VARCHAR(32) NOT NULL,
        external_issue_id VARCHAR(128) NULL,
        external_issue_key VARCHAR(64) NULL,
        correlation_marker VARCHAR(191) NOT NULL,
        attempts INT NOT NULL DEFAULT 0,
        last_attempt_at VARCHAR(40) NULL,
        payload_json MEDIUMTEXT NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, action_id),
        UNIQUE INDEX idx_action_effect_key (installation_id, effect_key),
        INDEX idx_action_routine_cycle (installation_id, routine_id, cycle_key)
      )
    `.trim(),
  },
  {
    name: '008_create_effort_entry',
    statement: `
      CREATE TABLE IF NOT EXISTS effort_entry (
        installation_id VARCHAR(191) NOT NULL,
        entry_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        cycle_key VARCHAR(128) NOT NULL,
        source_key VARCHAR(191) NOT NULL,
        actor_id VARCHAR(191) NOT NULL,
        role VARCHAR(32) NOT NULL,
        scope VARCHAR(128) NULL,
        phase VARCHAR(32) NOT NULL,
        category VARCHAR(32) NOT NULL,
        minutes INT NOT NULL,
        evidence_quality VARCHAR(32) NOT NULL,
        note VARCHAR(500) NOT NULL DEFAULT '',
        recorded_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, entry_id),
        UNIQUE INDEX idx_effort_source_scope (installation_id, routine_id, cycle_key, source_key)
      )
    `.trim(),
  },
  {
    name: '009_create_audit_event',
    statement: `
      CREATE TABLE IF NOT EXISTS audit_event (
        installation_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        revision INT NOT NULL,
        ordinal INT NOT NULL,
        event_id VARCHAR(191) NOT NULL,
        actor_id VARCHAR(191) NOT NULL,
        operation VARCHAR(128) NOT NULL,
        changed_scope VARCHAR(191) NOT NULL,
        reason VARCHAR(500) NOT NULL DEFAULT '',
        source_hashes_json TEXT NOT NULL,
        result VARCHAR(32) NOT NULL,
        summary VARCHAR(500) NOT NULL DEFAULT '',
        correlation_id VARCHAR(128) NOT NULL,
        occurred_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, routine_id, revision, ordinal),
        INDEX idx_audit_time (installation_id, routine_id, occurred_at)
      )
    `.trim(),
  },
  {
    name: '010_create_job_checkpoint',
    statement: `
      CREATE TABLE IF NOT EXISTS job_checkpoint (
        installation_id VARCHAR(191) NOT NULL,
        job_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        routine_version INT NOT NULL,
        type VARCHAR(32) NOT NULL,
        owner_actor_id VARCHAR(191) NOT NULL,
        status VARCHAR(32) NOT NULL,
        cursor_token TEXT NULL,
        retry_count INT NOT NULL DEFAULT 0,
        expires_at VARCHAR(40) NOT NULL,
        payload_json MEDIUMTEXT NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, job_id),
        INDEX idx_job_routine (installation_id, routine_id, status)
      )
    `.trim(),
  },
  {
    name: '011_create_response_record',
    // Versioned replies: every submission and correction is retained (R11). Legacy replies stored in
    // snapshot_part with access_scope = 'response' remain readable; nothing is backfilled or invented.
    statement: `
      CREATE TABLE IF NOT EXISTS response_record (
        installation_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        period_key VARCHAR(64) NOT NULL,
        scope_id VARCHAR(128) NOT NULL,
        obligation_id VARCHAR(128) NOT NULL,
        response_id VARCHAR(191) NOT NULL,
        submitted_at VARCHAR(40) NOT NULL DEFAULT '',
        payload_json MEDIUMTEXT NOT NULL,
        PRIMARY KEY (installation_id, routine_id, response_id),
        INDEX idx_response_period (installation_id, routine_id, period_key, scope_id)
      )
    `.trim(),
  },
  {
    name: '012_create_capture_part',
    // Resumable capture pages (R02): issue pages, changelog pages and worklog pages under one capture ID.
    statement: `
      CREATE TABLE IF NOT EXISTS capture_part (
        installation_id VARCHAR(191) NOT NULL,
        capture_id VARCHAR(191) NOT NULL,
        part_kind VARCHAR(16) NOT NULL,
        part_number INT NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        cursor_in VARCHAR(512) NULL,
        cursor_out VARCHAR(512) NULL,
        item_count INT NOT NULL DEFAULT 0,
        payload_digest VARCHAR(128) NOT NULL,
        payload_json MEDIUMTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, capture_id, part_kind, part_number),
        INDEX idx_capture_routine (installation_id, routine_id)
      )
    `.trim(),
  },
  {
    name: '013_create_routine_archive',
    statement: `
      CREATE TABLE IF NOT EXISTS routine_archive (
        installation_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        archived_by VARCHAR(191) NOT NULL,
        archived_at VARCHAR(40) NOT NULL,
        reason VARCHAR(500) NOT NULL DEFAULT '',
        PRIMARY KEY (installation_id, routine_id)
      )
    `.trim(),
  },
  {
    name: '014_create_shared_task',
    // Installation-scoped index of owner-confirmed shared tasks across routines (§13).
    statement: `
      CREATE TABLE IF NOT EXISTS shared_task (
        installation_id VARCHAR(191) NOT NULL,
        task_key VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        step_id VARCHAR(191) NOT NULL,
        status VARCHAR(32) NOT NULL,
        confirmed_by VARCHAR(191) NULL,
        payload_json MEDIUMTEXT NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, task_key, routine_id, step_id),
        INDEX idx_shared_task_routine (installation_id, routine_id)
      )
    `.trim(),
  },
  {
    name: '015_create_notification',
    // Deduplicated reminders keyed by occurrence, obligation, meaningful change and recipient (§14).
    statement: `
      CREATE TABLE IF NOT EXISTS notification (
        installation_id VARCHAR(191) NOT NULL,
        dedupe_key VARCHAR(255) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        recipient_id VARCHAR(191) NOT NULL,
        status VARCHAR(32) NOT NULL,
        payload_json MEDIUMTEXT NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, dedupe_key),
        INDEX idx_notification_recipient (installation_id, recipient_id, status)
      )
    `.trim(),
  },
  {
    name: '016_create_retention_tombstone',
    // Purged routines leave a tombstone so delayed jobs cannot resurrect deleted data (§4).
    statement: `
      CREATE TABLE IF NOT EXISTS retention_tombstone (
        installation_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        purged_by VARCHAR(191) NOT NULL,
        purged_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, routine_id)
      )
    `.trim(),
  },
  {
    name: '017_create_setup_draft',
    // Setup drafts are scoped to one account; nothing in a draft creates commitments or Jira writes.
    statement: `
      CREATE TABLE IF NOT EXISTS setup_draft (
        installation_id VARCHAR(191) NOT NULL,
        owner_actor_id VARCHAR(191) NOT NULL,
        draft_id VARCHAR(191) NOT NULL,
        environment VARCHAR(16) NOT NULL,
        step INT NOT NULL DEFAULT 0,
        payload_json MEDIUMTEXT NOT NULL,
        updated_at VARCHAR(40) NOT NULL,
        PRIMARY KEY (installation_id, owner_actor_id, draft_id)
      )
    `.trim(),
  },
  {
    name: '018_create_decision_record',
    // Reopenable, immutable occurrence decision snapshots checked against live authority on read.
    statement: `
      CREATE TABLE IF NOT EXISTS decision_record (
        installation_id VARCHAR(191) NOT NULL,
        record_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        period_key VARCHAR(64) NOT NULL,
        config_version INT NOT NULL,
        created_by VARCHAR(191) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        payload_json MEDIUMTEXT NOT NULL,
        PRIMARY KEY (installation_id, record_id),
        INDEX idx_decision_record_routine (installation_id, routine_id, created_at)
      )
    `.trim(),
  },
  {
    name: '019_create_adjudication_record',
    // Insert-only correction and adjudication history tied to a specific frozen run and occurrence.
    statement: `
      CREATE TABLE IF NOT EXISTS adjudication_record (
        installation_id VARCHAR(191) NOT NULL,
        adjudication_id VARCHAR(191) NOT NULL,
        routine_id VARCHAR(191) NOT NULL,
        run_id VARCHAR(191) NOT NULL,
        period_key VARCHAR(64) NOT NULL,
        obligation_id VARCHAR(128) NOT NULL,
        subject_id VARCHAR(191) NULL,
        kind VARCHAR(40) NOT NULL,
        author_id VARCHAR(191) NOT NULL,
        created_at VARCHAR(40) NOT NULL,
        supersedes_id VARCHAR(191) NULL,
        payload_json MEDIUMTEXT NOT NULL,
        PRIMARY KEY (installation_id, adjudication_id),
        INDEX idx_adjudication_run (installation_id, run_id, created_at)
      )
    `.trim(),
  },
];
