import type { APIResponse } from '@forge/api';
import { AppError } from '../../application/errors';

export interface RetryOptions {
  /** Only reads / verified-idempotent calls may be retried automatically (§13). */
  idempotent: boolean;
  maxAttempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  operationName: string;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 10_000);
  const dateMs = Date.parse(headerVal);
  if (!Number.isNaN(dateMs)) return Math.max(0, Math.min(dateMs - Date.now(), 10_000));
  return null;
}

/**
 * Executes an Atlassian product API request with bounded retries for safe reads,
 * honoring Retry-After on 429 and NEVER retrying non-idempotent write mutations.
 */
export async function executeProductCall(
  fn: () => Promise<APIResponse>,
  opts: RetryOptions,
): Promise<APIResponse> {
  const maxAttempts = opts.idempotent ? (opts.maxAttempts ?? 3) : 1;
  const baseDelayMs = opts.baseDelayMs ?? 150;
  const sleep = opts.sleep ?? defaultSleep;

  let lastStatus = 0;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let resp: APIResponse;
    try {
      resp = await fn();
    } catch {
      if (!opts.idempotent || attempt === maxAttempts) {
        throw new AppError(
          opts.idempotent ? 'PARTIAL_SOURCE' : 'WRITE_UNCERTAIN',
          opts.idempotent
            ? `${opts.operationName} failed due to a network or upstream interruption.`
            : `${opts.operationName} did not receive a response; outcome is uncertain. Reconcile before retrying.`,
          { retryable: opts.idempotent },
        );
      }
      await sleep(baseDelayMs * Math.pow(2, attempt - 1));
      continue;
    }

    lastStatus = resp.status;
    if (resp.ok) return resp;

    if (resp.status === 401 || resp.status === 403) {
      throw new AppError(
        'ACCESS_REQUIRED',
        `Atlassian denied access (${resp.status}) during ${opts.operationName}.`,
        { retryable: false, nextAction: 'Verify your Jira/Confluence permissions and re-authorize the app if prompted.' },
      );
    }

    if (resp.status === 404) {
      throw new AppError(
        'NOT_FOUND',
        `Requested Atlassian resource was not found during ${opts.operationName}.`,
        { retryable: false },
      );
    }

    if (resp.status === 429) {
      if (!opts.idempotent || attempt === maxAttempts) {
        throw new AppError(
          'RATE_LIMITED',
          `Atlassian rate limit reached during ${opts.operationName}.`,
          { retryable: true, nextAction: 'Wait briefly and retry.' },
        );
      }
      const retryAfter = parseRetryAfterMs(resp.headers.get('retry-after')) ?? baseDelayMs * Math.pow(2, attempt - 1);
      await sleep(retryAfter);
      continue;
    }

    if (resp.status >= 500 && resp.status < 600) {
      if (!opts.idempotent) {
        throw new AppError(
          'WRITE_UNCERTAIN',
          `Atlassian returned HTTP ${resp.status} during ${opts.operationName}; the write outcome is uncertain. Reconcile before retrying.`,
          { retryable: true },
        );
      }
      if (attempt < maxAttempts) {
        await sleep(baseDelayMs * Math.pow(2, attempt - 1));
        continue;
      }
      throw new AppError(
        'PARTIAL_SOURCE',
        `Atlassian returned HTTP ${resp.status} during ${opts.operationName} after ${maxAttempts} attempts.`,
        { retryable: true },
      );
    }

    // Other 4xx client errors (400, 409, 422) — definite failure, do not retry.
    throw new AppError(
      'VALIDATION_ERROR',
      `Atlassian rejected ${opts.operationName} (HTTP ${resp.status}).`,
      { retryable: false },
    );
  }

  throw new AppError('PARTIAL_SOURCE', `${opts.operationName} failed (HTTP ${lastStatus}).`, { retryable: opts.idempotent });
}
