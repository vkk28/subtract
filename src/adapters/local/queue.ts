import type { JobQueue, QueueJobPayload } from '../../application/ports';

export class LocalJobQueue implements JobQueue {
  readonly pushed: Array<{ queueKey: string; payload: QueueJobPayload; concurrencyKey?: string; delayInSeconds?: number }> = [];

  async push(
    queueKey: string,
    payload: QueueJobPayload,
    opts?: { concurrencyKey?: string; delayInSeconds?: number },
  ): Promise<{ jobId: string }> {
    this.pushed.push({ queueKey, payload: { ...payload }, concurrencyKey: opts?.concurrencyKey, delayInSeconds: opts?.delayInSeconds });
    return { jobId: payload.jobId };
  }
}
