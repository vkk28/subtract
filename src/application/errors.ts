import { isRetryableCode, type ErrorCode, type ErrorPayload } from '@subtract/contracts';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly nextAction?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    opts?: { retryable?: boolean; nextAction?: string; details?: Record<string, unknown> },
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.retryable = opts?.retryable ?? isRetryableCode(code);
    this.nextAction = opts?.nextAction;
    this.details = opts?.details;
  }

  toPayload(correlationId: string): ErrorPayload {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      nextAction: this.nextAction,
      correlationId,
      details: this.details,
    };
  }
}

let fallbackCounter = 0;

export function makeCorrelationId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (typeof g.crypto?.randomUUID === 'function') {
    return `sub-${g.crypto.randomUUID().slice(0, 12)}`;
  }
  fallbackCounter += 1;
  return `sub-cid-${fallbackCounter.toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

export function makeOpaqueId(prefix: string): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (typeof g.crypto?.randomUUID === 'function') {
    return `${prefix}-${g.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  fallbackCounter += 1;
  return `${prefix}-${fallbackCounter.toString(36)}-${Math.floor(Math.random() * 1e12).toString(36)}`;
}

export function redactError(err: unknown, correlationId: string): ErrorPayload {
  if (err instanceof AppError) {
    return err.toPayload(correlationId);
  }
  // Never leak raw exceptions, inaccessible titles, stack traces, or identifiers to clients (§12).
  return {
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred while processing the request. Your unsaved draft was preserved.',
    retryable: true,
    nextAction: 'Retry the action or inspect redacted logs with the correlation ID.',
    correlationId,
  };
}

/**
 * Redacted diagnostics for unexpected (non-AppError) exceptions, for operational logs only.
 * Strips quoted literals, long hex/digit runs, emails, and account-like IDs; never includes payloads.
 */
export function describeUnexpectedError(err: unknown): Record<string, unknown> {
  const e = (err ?? {}) as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
    stack?: unknown;
    responseDetails?: { status?: unknown; traceId?: unknown };
    statementHint?: unknown;
  };
  const scrub = (s: string) =>
    s
      .replace(/'[^']*'/g, "'?'")
      .replace(/"[^"]*"/g, '"?"')
      .replace(/[\w.+-]+@[\w.-]+/g, '<email>')
      .replace(/\b[0-9a-f]{8,}(?:-[0-9a-f]{4,})*\b/gi, '<id>')
      .replace(/\b\d{6,}\b/g, '<n>')
      .replace(/\b[0-9]{6}:[0-9a-f-]{8,}\b/gi, '<id>');
  const stack = typeof e.stack === 'string' ? e.stack.split('\n').slice(1, 5).map((l) => scrub(l.trim())) : undefined;
  return {
    errName: typeof e.name === 'string' ? e.name : typeof err,
    errCode: typeof e.code === 'string' || typeof e.code === 'number' ? String(e.code).slice(0, 64) : undefined,
    httpStatus: typeof e.responseDetails?.status === 'number' ? e.responseDetails.status : undefined,
    traceId: typeof e.responseDetails?.traceId === 'string' ? e.responseDetails.traceId.slice(0, 64) : undefined,
    statement: typeof e.statementHint === 'string' ? e.statementHint : undefined,
    errMessage: scrub(String(e.message ?? err)).slice(0, 300),
    at: stack,
  };
}

/**
 * Safe operational log line: operation name, duration, counts, retries, conflicts and correlation ID
 * only. Values must be numbers, booleans or short codes; anything else is dropped so customer details,
 * notes, secrets and document text never reach logs.
 */
export function logOperation(operation: string, fields: Record<string, string | number | boolean | undefined>): void {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  if (proc?.env?.SUBTRACT_SILENT_LOGS === '1') return;
  const safe: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (typeof v === 'number' || typeof v === 'boolean') safe[k] = v;
    else if (typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(v)) safe[k] = v;
  }
  console.info(JSON.stringify({ level: 'info', op: operation.slice(0, 64), ...safe }));
}
