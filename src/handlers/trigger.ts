import { makeOpaqueId } from '../application/errors';
import { getForgeDependencies, normalizeInstallationId, type ForgeRawContext } from './runtime';

export async function lifecycleTrigger(
  event: { context?: ForgeRawContext; installContext?: string; cloudId?: string },
  context?: ForgeRawContext,
): Promise<{ queued: boolean; ready?: boolean }> {
  const ctx = context ?? event?.context;
  const installationId =
    normalizeInstallationId(ctx) || normalizeInstallationId(event) || 'default';
  const deps = getForgeDependencies();
  try {
    await deps.queue.push(
      'subtract-migrations',
      {
        type: 'MIGRATE',
        installationId,
        jobId: makeOpaqueId('mig'),
      },
      { concurrencyKey: 'migrations' },
    );
    console.info(JSON.stringify({ level: 'info', event: 'migration_enqueued', tenant: installationId.slice(0, 12) }));
    return { queued: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 160) : 'Unknown queue error';
    console.error(JSON.stringify({ level: 'error', event: 'migration_enqueue_failed', tenant: installationId.slice(0, 12), message: msg }));
    // Fall back to direct migration attempt; scheduledSweep will also retry if SQL is still provisioning.
    const status = await deps.store.runMigrations(installationId);
    console.info(
      JSON.stringify({
        level: 'info',
        event: 'migration_direct_fallback',
        tenant: installationId.slice(0, 12),
        ready: status.ready,
        appliedCount: status.appliedMigrations.length,
        pendingCount: status.pendingMigrations.length,
      }),
    );
    return { queued: false, ready: status.ready };
  }
}
