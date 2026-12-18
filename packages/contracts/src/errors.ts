import { z } from 'zod';

export const ErrorCodeSchema = z.enum([
  'ACCESS_REQUIRED',
  'PARTIAL_SOURCE',
  'FIELD_UNMAPPED',
  'STALE_REVISION',
  'REPLY_MISSING',
  'RECOVERY_WINDOW_CLOSED',
  'WRITE_UNCERTAIN',
  'RATE_LIMITED',
  'SCHEMA_PENDING',
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'CONFLICT',
  'SAMPLE_ID_FORBIDDEN',
  'PLAN_HASH_MISMATCH',
  'INVALID_TRANSITION',
  'APPROVAL_BLOCKED',
  'INSUFFICIENT_EVIDENCE',
  'JOURNAL_CAPACITY_EXCEEDED',
  'CONFLUENCE_UNAVAILABLE',
  'GRAPH_UNAVAILABLE',
  'ROVO_UNAVAILABLE',
  'UNSUPPORTED_ACTION',
  'PREVIEW_STALE',
  'PREVIEW_REQUIRED',
  'AMBIGUOUS_CONTEXT',
  'CLARIFICATION_REQUIRED',
  'RETENTION_BLOCKED',
  'INTERNAL_ERROR',
]);

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorPayloadSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string().min(1),
  retryable: z.boolean(),
  nextAction: z.string().optional(),
  correlationId: z.string().min(1),
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ErrorPayload = z.infer<typeof ErrorPayloadSchema>;

export function isRetryableCode(code: ErrorCode): boolean {
  switch (code) {
    case 'RATE_LIMITED':
    case 'SCHEMA_PENDING':
    case 'STALE_REVISION':
    case 'WRITE_UNCERTAIN':
    case 'PARTIAL_SOURCE':
      return true;
    default:
      return false;
  }
}
