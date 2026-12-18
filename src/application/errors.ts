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
