import { digestCanonical } from './hashing';
import { getPlanningSnapshot } from './snapshots';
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
    const isActivePhase = (['PARALLEL','REVIEWING_OUTCOME','ACTIVE', 'EVALUATING', 'STAGING', 'AWAITING_APPROVAL', 'RECOVERING'] as TrialState[]).includes(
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
    if (head.state === 'ACTIVE' && Date.parse(trial.checkGateAt) <= nowMs) {
      const responses = (await deps.store.listResponses(head.installationId, head.routineId, trial.cycleKey)).filter((r) => !r.submittedAt || Date.parse(r.submittedAt) <= nowMs);
      const requiredScopes = Object.entries(trial.modeByScope)
        .filter(([, m]) => m === 'CHECK')
        .map(([s]) => s);
      // A check counts only when the owner confirmed the whole list through the cutoff.
      const missingScopes = requiredScopes.filter((scope) => {
        if (trial.restoredScopes.includes(scope)) return false;
        // The latest whole-group answer wins; a later "cannot verify" supersedes an earlier confirmation.
        const mine = responses.filter((x) => x.scope === scope && x.confirmation !== 'ITEM_DRAFT').sort((a, b) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? ''));
        const latest = mine[mine.length - 1];
        if (!latest || latest.kind === 'PENDING' || latest.kind === 'CANNOT_VERIFY') return true;
        return !(Date.parse(latest.coveredThrough ?? '') >= Date.parse(trial.periodWindow.cutoff));
      });
      if (missingScopes.length > 0) {
        // Independent groups keep their approved instruction; only the groups that failed their gate revert.
        const revoked = [...new Set([...trial.instructionsRevokedScopes, ...missingScopes])];
        const allRevoked = Object.keys(trial.modeByScope).every((s) => revoked.includes(s));
        const alreadyLogged = new Set(
          trial.recoveryLog.filter((l) => l.fact === 'INSTRUCTION_REVOKED').map((l) => l.scope),
        );
        const nextTrial = {
          ...trial,
          instructionsValid: allRevoked ? false : trial.instructionsValid,
          instructionsRevokedScopes: revoked,
          restoredScopes: [...new Set([...trial.restoredScopes, ...missingScopes])],
          recoveryLog: [
            ...trial.recoveryLog,
            ...missingScopes
              .filter((sc) => !alreadyLogged.has(sc))
              .map((sc) => ({ scope: sc, fact: 'INSTRUCTION_REVOKED' as const, at: nowIso, by: 'system:scheduler', reason: `No confirmed answer by ${trial.checkGateAt}` })),
          ],
          recoveryReason: `Recovery gate (${trial.checkGateAt}) reached without a confirmed answer for: ${missingScopes.join(', ')}.`,
          escalated: true,
          escalationReason: 'The fallback gate passed without verification; contact the backup owner immediately.',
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
        if (res.updated) {
          flagged++;
          const cfg=(await deps.store.getVersion(head.installationId,head.routineId,head.activeConfigVersion))?.config;
          for(const scope of missingScopes){
            const group=cfg?.scopes.find(s=>s.id===scope);
            for(const recipientId of new Set([group?.ownerId ?? head.coordinatorId,trial.recoveryOwnerId])){
              await deps.store.claimNotification(head.installationId,{
                dedupeKey:digestCanonical([head.routineId,trial.cycleKey,scope,'CHECK_MISSING',recipientId]),
                recipientId,routineId:head.routineId,kind:'CHECK_MISSING',urgency:'URGENT',status:'OPEN',
                title:'Resume original work for '+(group?.label ?? scope)+' and confirm with the backup. The check is overdue.',
                dueAt:trial.latestFallbackStart,createdAt:nowIso,updatedAt:nowIso,
              });
            }
          }
        }
      }
    }
  }
  return { expired, flagged, purged: 0 };
}
