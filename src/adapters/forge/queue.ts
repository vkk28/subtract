import { Queue, type PushEvent } from '@forge/events';
import type { JobQueue, QueueJobPayload } from '../../application/ports';
import { sha256Hex } from '../../application/hashing';

const SAFE_KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Forge Async Events concurrency keys are strictly alphanumeric plus `-` and `_`
 * (and already implicitly scoped to the installation). Raw ARIs containing `:` or `/`
 * are rejected with HTTP 400 Bad Request, so normalize and hash-suffix any other key.
 */
export function sanitizeConcurrencyKey(raw: string): string {
  const trimmed = raw.trim();
  if (SAFE_KEY_RE.test(trimmed)) return trimmed;
  const base = trimmed.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'key';
  return `${base}-${sha256Hex(trimmed).slice(0, 12)}`;
}

export class ForgeJobQueue implements JobQueue {
  private readonly queues = new Map<string, Queue<Record<string, unknown>>>();

  private getQueue(key: string): Queue<Record<string, unknown>> {
    let q = this.queues.get(key);
    if (!q) {
      q = new Queue<Record<string, unknown>>({ key });
      this.queues.set(key, q);
    }
    return q;
  }

  async push(
    queueKey: string,
    payload: QueueJobPayload,
    opts?: { concurrencyKey?: string; delayInSeconds?: number },
  ): Promise<{ jobId: string }> {
    const queue = this.getQueue(queueKey);
    const event: PushEvent<Record<string, unknown>> = {
      body: { ...payload },
    };
    if (opts?.delayInSeconds !== undefined) {
      event.delayInSeconds = opts.delayInSeconds;
    }
    if (opts?.concurrencyKey) {
      event.concurrency = { key: sanitizeConcurrencyKey(opts.concurrencyKey), limit: 1 };
    }
    const res = await queue.push(event);
    return { jobId: res.jobId };
  }
}
