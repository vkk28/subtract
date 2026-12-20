import { SubtractService } from '../application/service';
import { makeOpaqueId } from '../application/errors';
import { runRetentionSweep } from '../application/extensions';
import { runOverdueRecoverySweep } from '../application/jobs';
import { getForgeDependencies, normalizeInstallationId, type ForgeRawContext } from './runtime';

export async function scheduledSweep(
  _event?: unknown,
  context?: ForgeRawContext,
): Promise<{ expired: number; flagged: number; purged: number }> {
  const deps = getForgeDependencies();
  const installationId = normalizeInstallationId(context) || 'default';
  // Periodic schema readiness check for missed runs and minor releases (§10).
  const status = await deps.store.getSchemaStatus();
  if (!status.ready) {
    try {
      await deps.queue.push(
        'subtract-migrations',
        { type: 'MIGRATE', installationId, jobId: makeOpaqueId('mig-sched') },
        { concurrencyKey: 'migrations' },
      );
      console.info(JSON.stringify({ level: 'info', event: 'scheduled_migration_enqueued', tenant: installationId.slice(0, 12) }));
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 160) : 'Unknown queue error';
      console.error(JSON.stringify({ level: 'error', event: 'scheduled_migration_enqueue_failed', tenant: installationId.slice(0, 12), message: msg }));
      const fallback = await deps.store.runMigrations(installationId);
      console.info(
        JSON.stringify({
          level: fallback.ready ? 'info' : 'warn',
          event: 'scheduled_migration_direct_fallback',
          tenant: installationId.slice(0, 12),
          ready: fallback.ready,
          appliedCount: fallback.appliedMigrations.length,
          pendingCount: fallback.pendingMigrations.length,
          error: fallback.error?.slice(0, 160),
        }),
      );
    }
    return { expired: 0, flagged: 0, purged: 0 };
  }
  const recovery = await runOverdueRecoverySweep(deps);
  try {
    await new SubtractService(deps).sweepReplacements(installationId);
  } catch {
    console.error(JSON.stringify({level:'error',event:'replacement_recheck_failed'}));
  }
  // Retention is installation-scoped and retryable; a failure here never blocks expiry enforcement above.
  try {
    const retained = await runRetentionSweep(deps, installationId);
    return { ...recovery, purged: retained.purged.length };
  } catch {
    console.error(JSON.stringify({ level: 'error', event: 'retention_sweep_failed', tenant: installationId.slice(0, 12) }));
    return recovery;
  }
}
