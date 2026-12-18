import { getPlanningSnapshot } from './service';
import type { AuditEvent, TrialState } from '@subtract/contracts';
import { choose, compile, replay } from '@subtract/engine';
import { makeCorrelationId, makeOpaqueId } from './errors';
import type { QueueJobPayload, ServiceDependencies } from './ports';

export interface JobProcessResult {
  handled: boolean;
  skipped?: boolean;
  reason?: string;
}

/**
 * Pure async-event consumer processor (§10).
 * Tolerates duplicate delivery, obsolete routine versions, and partial results.
 * Never performs user-bound Jira mutations (those stay in authorized interactive calls).
 */
export async function processQueueJob(
  deps: ServiceDependencies,
  payload: QueueJobPayload,
): Promise<JobProcessResult> {
  if (payload.type === 'MIGRATE') {
    const status = await deps.store.runMigrations(payload.installationId);
    return {
      handled: status.ready,
      reason: status.ready ? 'Schema ready' : status.error ?? 'Schema pending',
    };
  }

  if (payload.type === 'REHEARSE' && payload.routineId) {
    const head = await deps.store.getHead(payload.installationId, payload.routineId);
    if (!head) return { handled: true, skipped: true, reason: 'Routine not found' };
    if (payload.routineVersion && head.activeConfigVersion !== payload.routineVersion) {
      return { handled: true, skipped: true, reason: 'Obsolete routine version; ignored safely' };
    }
    const version = await deps.store.getVersion(payload.installationId, payload.routineId, head.activeConfigVersion);
    const snapshot = await getPlanningSnapshot(deps.store, payload.installationId, payload.routineId);
    if (!version || !snapshot) {
      return { handled: true, skipped: true, reason: 'Missing version or snapshot' };
    }
    const responses = await deps.store.listResponses(payload.installationId, payload.routineId);
    const period = snapshot.periods[snapshot.periods.length - 1];
    if (!period) return { handled: true, skipped: true, reason: 'No periods in snapshot' };

    const compiled = compile(version.config, period);
    if (!compiled.ok) return { handled: true, skipped: true, reason: 'Model invalid' };
    const planResult = choose(compiled.model);
    const plan = planResult.chosenPlan ?? planResult.baselinePlan;
    const replayResult = replay(plan, compiled.model, snapshot.baseline, snapshot.events, responses, snapshot.periods, {
      periodSpecs: snapshot.periodSpecs,
    });

    // Idempotent run ID derived from jobId so duplicate delivery overwrites identically.
    await deps.store.saveRun({
      runId: `run-${payload.jobId}`,
      installationId: payload.installationId,
      routineId: payload.routineId,
      routineVersion: version.versionId,
      snapshotDigest: snapshot.digest,
      engineVersion: planResult.engineVersion,
      planKey: plan.planKey,
      planHash: plan.planHash,
      predictionDigest: replayResult.predictionDigest,
      proofStatus: planResult.proofStatus,
      hypothetical: false,
      frozen: false,
      createdBy: 'system:async-worker',
      createdAt: deps.clock.now(),
      planResult,
      replayResult,
    });
    return { handled: true, reason: `Completed background run run-${payload.jobId}` };
  }

  if (payload.type === 'RECONCILE' && payload.routineId) {
    // Bookkeeping only: no user-bound Jira calls here; mark checkpoint stale/needs-interactive-reconcile.
    const existing = await deps.store.getJobCheckpoint(payload.installationId, payload.jobId);
    if (existing && existing.status === 'COMPLETED') {
      return { handled: true, skipped: true, reason: 'Duplicate reconcile job' };
    }
    const head = await deps.store.getHead(payload.installationId, payload.routineId);
    if (!head) return { handled: true, skipped: true, reason: 'Routine missing' };
    await deps.store.saveJobCheckpoint(payload.installationId, {
      jobId: payload.jobId,
      routineId: payload.routineId,
      routineVersion: head.activeConfigVersion,
      type: 'RECONCILE',
      ownerActorId: head.coordinatorId,
      status: 'COMPLETED',
      processedCount: 1,
      cursor: null,
      seenCursors: [],
      retryCount: 0,
      expiresAt: new Date(deps.clock.nowMs() + 86_400_000).toISOString(),
      updatedAt: deps.clock.now(),
    });
    return { handled: true, reason: 'Reconciliation bookkeeping updated' };
  }

  if (payload.type === 'RECOVERY_SWEEP') {
    const count = await runOverdueRecoverySweep(deps);
    return { handled: true, reason: `Swept ${count.expired} expired, ${count.flagged} overdue trials` };
  }

  return { handled: false, reason: `Unknown job type` };
}

/**
 * Scheduled trigger sweep (§10): no current user, may run late or multiple times.
 * Enforces expiry and flags overdue recovery checks via CAS updates.
 * Note: expiry is ALSO evaluated lazily on every read, command, and rule invocation!
 */
export async function runOverdueRecoverySweep(
  deps: ServiceDependencies,
): Promise<{ expired: number; flagged: number; purged: number }> {
  const nowIso = deps.clock.now();
  const nowMs = deps.clock.nowMs();
  const dueHeads = await deps.store.listDueHeads(nowIso);
  let expired = 0;
  let flagged = 0;

  for (const head of dueHeads) {
    const trial = head.controlData;
    if (!trial) continue;
    const isActivePhase = (['ACTIVE', 'EVALUATING', 'STAGING', 'AWAITING_APPROVAL', 'RECOVERING'] as TrialState[]).includes(
      head.state,
    );
    if (!isActivePhase) continue;

    if (Date.parse(trial.expiresAt) <= nowMs) {
      const nextTrial = {
        ...trial,
        instructionsValid: false,
        disposition: 'EXPIRED' as const,
        closedAt: trial.closedAt ?? nowIso,
      };
      const res = await deps.store.casUpdateHead({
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
      if (res.updated) {
        expired++;
        const audit: AuditEvent = {
          id: makeOpaqueId('aud'),
          routineId: head.routineId,
          revision: head.revision + 1,
          ordinal: 0,
          actorId: 'system:scheduler',
          operation: 'EXPIRE_TRIAL',
          changedScope: trial.cycleKey,
          reason: `Cycle authority expired at ${trial.expiresAt}; original instructions restored automatically.`,
          sourceHashes: [trial.planHash],
          result: 'OK',
          summary: 'Expired trial defaulted to original work.',
          correlationId: makeCorrelationId(),
          occurredAt: nowIso,
        };
        await deps.store.appendAuditEvents(head.installationId, [audit]);
        await deps.store.saveCycleRecord({
          installationId: head.installationId,
          routineId: head.routineId,
          cycleKey: trial.cycleKey,
          revision: head.revision + 1,
          planHash: trial.planHash,
          disposition: 'EXPIRED',
          controlData: nextTrial,
          recordedAt: nowIso,
        });
      }
      continue;
    }

    // If check gate passed while ACTIVE and required responses are missing, transition to RECOVERING.
    if (head.state === 'ACTIVE' && Date.parse(trial.latestFallbackStart) <= nowMs) {
      const responses = await deps.store.listResponses(head.installationId, head.routineId, trial.cycleKey);
      const requiredScopes = Object.entries(trial.modeByScope)
        .filter(([, m]) => m === 'CHECK')
        .map(([s]) => s);
      const missingScopes = requiredScopes.filter((scope) => {
        const r = responses.find((x) => x.scope === scope);
        return !r || r.kind === 'PENDING' || r.kind === 'CANNOT_VERIFY';
      });
      if (missingScopes.length > 0) {
        const nextTrial = {
          ...trial,
          instructionsValid: false,
          instructionsRevokedScopes: [...new Set([...trial.instructionsRevokedScopes, ...missingScopes])],
          recoveryReason: `Recovery gate (${trial.latestFallbackStart}) reached without verified replies for: ${missingScopes.join(', ')}.`,
          escalated: true,
          escalationReason: 'Fallback gate passed without verification; contact backup owner immediately.',
        };
        const res = await deps.store.casUpdateHead({
          installationId: head.installationId,
          routineId: head.routineId,
          expectedRevision: head.revision,
          expectedState: 'ACTIVE',
          nextState: 'RECOVERING',
          nextPlanHash: head.planHash,
          nextActiveCycleId: head.activeCycleId,
          nextControlData: nextTrial,
          nextExpiresAt: trial.expiresAt,
          nextDueAt: trial.expiresAt,
          updatedAt: nowIso,
        });
        if (res.updated) flagged++;
      }
    }
  }

  return { expired, flagged, purged: 0 };
}
