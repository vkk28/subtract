import { describe, expect, it } from 'vitest';
import { createInMemoryMigrationDriver, runMigrations } from '../../src/db/migrations/runner.js';
import { MIGRATIONS } from '../../src/db/migrations/index.js';
import { processQueueJob, runOverdueRecoverySweep } from '../../src/application/jobs.js';
import { stagePreview, passValidation, createLiveHarness, makeLiveCtx, seedLiveRoutine } from './helpers.js';

describe('Persistence, migrations, CAS concurrency, crash recovery, and jobs', () => {
  it('applies all ordered migrations idempotently and retries transient provisioning failures', async () => {
    const driver = createInMemoryMigrationDriver({ failTransientTimes: 2 });
    const first = await runMigrations(driver, { installationKey: 'inst-1', baseDelayMs: 1 });
    expect(first.ready).toBe(true);
    expect(first.appliedMigrations).toHaveLength(MIGRATIONS.length);

    // Reapply cleanly (0 duplicates/errors)
    const second = await runMigrations(driver, { installationKey: 'inst-1', baseDelayMs: 1 });
    expect(second.ready).toBe(true);
    expect(second.appliedMigrations).toHaveLength(MIGRATIONS.length);
  });

  it('races two signers on the same revision: one succeeds, one gets STALE_REVISION, neither overwrites', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-1', 'inst-1', 'user-coord');
    const prop = await h.service.proposeTrial(makeLiveCtx('inst-1', 'user-coord'), {
      parallelRunId:await passValidation(h,'live-1'), commandId: 'p1',
      expectedRevision: 1,
      reviewId: 'live-1',
      mode: 'LIVE',
      cycleKey: '2026-12-04',
    });
    if (!prop.ok || !prop.data.trial) throw new Error('propose failed');
    const rev = prop.data.revision;
    const hash = prop.data.trial.planHash;

    const [r1, r2] = await Promise.all([
      h.service.signTrial(makeLiveCtx('inst-1', 'user-coord'), { commandId: 's1', expectedRevision: rev, reviewId: 'live-1', mode: 'LIVE', role: 'COORDINATOR', planHash: hash, cycleKey: '2026-12-04' }),
      h.service.signTrial(makeLiveCtx('inst-1', 'user-west'), { commandId: 's2', expectedRevision: rev, reviewId: 'live-1', mode: 'LIVE', role: 'PRODUCER', scope: 'west', planHash: hash, cycleKey: '2026-12-04' }),
    ]);

    const okCount = [r1, r2].filter((r) => r.ok).length;
    const staleCount = [r1, r2].filter((r) => !r.ok && r.error.code === 'STALE_REVISION').length;
    expect(okCount).toBe(1);
    expect(staleCount).toBe(1);

    // Retrying the same winning commandId returns ok idempotently!
    const retry = await h.service.signTrial(makeLiveCtx('inst-1', 'user-coord'), { commandId: 's1', expectedRevision: rev, reviewId: 'live-1', mode: 'LIVE', role: 'COORDINATOR', planHash: hash, cycleKey: '2026-12-04' });
    if (r1.ok) expect(retry.ok).toBe(true);

    // Outdated planHash rejected
    const head = await h.store.getHead('inst-1', 'live-1');
    const badHash = await h.service.signTrial(makeLiveCtx('inst-1', 'user-west'), { commandId: 's3', expectedRevision: head!.revision, reviewId: 'live-1', mode: 'LIVE', role: 'PRODUCER', scope: 'west', planHash: 'wrong-hash', cycleKey: '2026-12-04' });
    expect(badHash.ok).toBe(false);
    if (!badHash.ok) expect(badHash.error.code).toBe('PLAN_HASH_MISMATCH');
  });

  it('handles crash after Jira create: marks WRITE_UNCERTAIN, tolerates indexing lag without duplicating, reconciles to VERIFIED', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-1', 'inst-1', 'user-coord');
    const prop = await h.service.proposeTrial(makeLiveCtx('inst-1', 'user-coord'), {
      parallelRunId:await passValidation(h,'live-1'), commandId: 'p1',
      expectedRevision: 1,
      reviewId: 'live-1',
      mode: 'LIVE',
      cycleKey: '2026-12-04',
    });
    if (!prop.ok || !prop.data.trial) throw new Error('propose failed');
    let rev = prop.data.revision;
    const hash = prop.data.trial.planHash;
    for (const sig of prop.data.trial.signatures) {
      const s = await h.service.signTrial(makeLiveCtx('inst-1', sig.requiredActorId), {
        commandId: `sig-${sig.role}-${sig.scope ?? 'all'}`,
        expectedRevision: rev,
        reviewId: 'live-1',
        mode: 'LIVE',
        role: sig.role,
        scope: sig.scope,
        planHash: hash,
        cycleKey: '2026-12-04',
      });
      if (!s.ok) throw new Error(`sign failed: ${s.error.message}`);
      rev = s.data.revision;
    }

    // Crash after first Jira issue is created!
    h.jira.faults.crashAfterCreate = true;
    h.jira.faults.hideFromSearchOnce = true;

    const staged = await h.service.stageTrial(makeLiveCtx('inst-1', 'user-coord'), {
      ...await stagePreview(h,'live-1',rev,hash), commandId: 'st-1',
      expectedRevision: rev,
      reviewId: 'live-1',
      mode: 'LIVE',
      planHash: hash,
    });
    expect(staged.ok).toBe(true);
    if (!staged.ok || !('trial' in staged.data) || !staged.data.trial) return;
    rev = staged.data.revision;
    const uncertain = staged.data.trial.actionIntents.find((a) => a.status === 'UNCERTAIN');
    expect(uncertain).toBeDefined();
    expect(h.jira.createCallCount).toBe(2); // 1 crashed-after-create + 1 succeeded

    // Activation must fail while one staged task is UNCERTAIN!
    const actFail = await h.service.activateTrial(makeLiveCtx('inst-1', 'user-coord'), {
      commandId: 'act-fail',
      expectedRevision: rev,
      reviewId: 'live-1',
      mode: 'LIVE',
      planHash: hash,
    });
    expect(actFail.ok).toBe(false);
    if (!actFail.ok) expect(actFail.error.code).toBe('APPROVAL_BLOCKED');

    // First reconcile hits indexing lag (empty search) -> stays UNCERTAIN, NO second create!
    const rec1 = await h.service.reconcileAction(makeLiveCtx('inst-1', 'user-coord'), {
      commandId: 'rec-1',
      expectedRevision: rev,
      reviewId: 'live-1',
      mode: 'LIVE',
      actionId: uncertain!.actionId,
    });
    if (!rec1.ok || !rec1.data.trial) throw new Error('rec1 failed');
    rev = rec1.data.revision;
    expect(rec1.data.trial.actionIntents.find((a) => a.actionId === uncertain!.actionId)?.status).toBe('UNCERTAIN');
    expect(h.jira.createCallCount).toBe(2);

    // Second reconcile finds the exact single marker -> VERIFIED, still NO second create!
    const rec2 = await h.service.reconcileAction(makeLiveCtx('inst-1', 'user-coord'), {
      commandId: 'rec-2',
      expectedRevision: rev,
      reviewId: 'live-1',
      mode: 'LIVE',
      actionId: uncertain!.actionId,
    });
    if (!rec2.ok || !rec2.data.trial) throw new Error('rec2 failed');
    expect(rec2.data.trial.actionIntents.find((a) => a.actionId === uncertain!.actionId)?.status).toBe('VERIFIED');
    expect(h.jira.createCallCount).toBe(2);
  });

  it('tolerates duplicate async jobs, skips obsolete versions, sweeps expired trials, and purges on title confirmation', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'live-1', 'inst-1', 'user-coord');

    const j1 = await processQueueJob(h.deps, { type: 'REHEARSE', installationId: 'inst-1', routineId: 'live-1', routineVersion: 1, jobId: 'job-1' });
    expect(j1.handled).toBe(true);
    const jDup = await processQueueJob(h.deps, { type: 'REHEARSE', installationId: 'inst-1', routineId: 'live-1', routineVersion: 1, jobId: 'job-1' });
    expect(jDup.handled).toBe(true);
    expect((await h.store.listRuns('inst-1', 'live-1'))).toHaveLength(1);

    const jObsolete = await processQueueJob(h.deps, { type: 'REHEARSE', installationId: 'inst-1', routineId: 'live-1', routineVersion: 99, jobId: 'job-2' });
    expect(jObsolete.skipped).toBe(true);

    // Propose and advance past expiry -> scheduled sweep expires it.
    await h.service.proposeTrial(makeLiveCtx('inst-1', 'user-coord'), { commandId: 'p1', expectedRevision: 1, reviewId: 'live-1', mode: 'LIVE', cycleKey: '2026-12-04' });
    h.clock.setIso('2026-12-04T18:00:00Z');
    const swept = await runOverdueRecoverySweep(h.deps);
    expect(swept.expired).toBe(1);
    expect((await h.store.getHead('inst-1', 'live-1'))?.state).toBe('EXPIRED');

    // Purge with wrong title fails; matching title deletes all records.
    const badPurge = await h.service.purgeReview(makeLiveCtx('inst-1', 'user-coord'), { commandId: 'pg1', reviewId: 'live-1', mode: 'LIVE', confirmTitle: 'Wrong' });
    expect(badPurge.ok).toBe(false);
    const okPurge = await h.service.purgeReview(makeLiveCtx('inst-1', 'user-coord'), { commandId: 'pg2', reviewId: 'live-1', mode: 'LIVE', confirmTitle: 'Weekly Regional Campaign Update' });
    expect(okPurge.ok).toBe(true);
    expect(await h.store.getHead('inst-1', 'live-1')).toBeNull();
  });
});
