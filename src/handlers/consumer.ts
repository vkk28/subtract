import { InvocationError, InvocationErrorCode, type AsyncEvent } from '@forge/events';
import type { QueueJobPayload } from '../application/ports';
import { processQueueJob } from '../application/jobs';
import { getForgeDependencies } from './runtime';

/**
 * Forge Async Events v2/v3 consumer handlers (bound directly via `function:` in manifest.yml,
 * receiving `AsyncEvent` with payload in `event.body`).
 */
export async function migrationConsumer(event: AsyncEvent<Record<string, unknown>>) {
  const job = (event?.body ?? {}) as unknown as QueueJobPayload;
  const result = await processQueueJob(getForgeDependencies(), { ...job, type: 'MIGRATE' });
  console.info(
    JSON.stringify({
      level: result.handled ? 'info' : 'warn',
      event: 'migration_consumer_result',
      handled: result.handled,
      reason: result.reason?.slice(0, 160),
    }),
  );
  if (!result.handled) {
    return new InvocationError({
      retryAfter: 30,
      retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
    });
  }
  return result;
}

export async function computeConsumer(event: AsyncEvent<Record<string, unknown>>) {
  const job = (event?.body ?? {}) as unknown as QueueJobPayload;
  const result = await processQueueJob(getForgeDependencies(), job);
  if (!result.handled && !result.skipped) {
    return new InvocationError({
      retryAfter: 60,
      retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
    });
  }
  return result;
}
