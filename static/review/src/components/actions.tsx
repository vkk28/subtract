import { createContext, useContext } from 'react';
import type { CommandResponse, ErrorPayload, ResolverCommand } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import type { Destination, DeepLink } from '../bridge.js';

export type RunResult = { ok: true } | { ok: false; error: ErrorPayload; stale?: boolean };

export interface ActionsApi {
  view: ReviewViewPayload | null;
  busy: boolean;
  /** Runs a mutating command for the open review. The screen changes only after the server confirms. */
  run(cmd: ResolverCommand, extra: Record<string, unknown>, announceOnSuccess: string): Promise<RunResult>;
  /** Runs a read or a command whose result the caller consumes itself (the open review is untouched). */
  read<T>(cmd: ResolverCommand, extra?: Record<string, unknown>, opts?: { withReview?: boolean }): Promise<CommandResponse<T>>;
  announce(message: string): void;
  go(destination: Destination, link?: Partial<DeepLink>): void;
  reload(): Promise<void>;
  isSample: boolean;
}

export const ActionsContext = createContext<ActionsApi | null>(null);

export function useActions(): ActionsApi {
  const v = useContext(ActionsContext);
  if (!v) throw new Error('useActions must be used inside the workspace');
  return v;
}

/** Plain-language rendering of a failed command for normal work (technical detail stays in diagnostics). */
export function describeError(e: ErrorPayload): { headline: string; hint?: string; retryable: boolean } {
  const headline: Record<string, string> = {
    STALE_REVISION: 'Someone else changed this review first.',
    ACCESS_REQUIRED: 'You do not have access to do that.',
    NOT_FOUND: 'That item could not be found.',
    APPROVAL_BLOCKED: 'This cannot go ahead yet.',
    PLAN_HASH_MISMATCH: 'The plan changed after it was proposed.',
    PREVIEW_STALE: 'Something changed since the preview.',
    PREVIEW_REQUIRED: 'Preview the exact work before creating it.',
    RECOVERY_WINDOW_CLOSED: 'It is too late to start this cycle.',
    CLARIFICATION_REQUIRED: 'A detail is missing.',
    AMBIGUOUS_CONTEXT: 'More than one review matches.',
    RETENTION_BLOCKED: 'Finish the current cycle first.',
    VALIDATION_ERROR: 'Something in the form needs attention.',
    SCHEMA_PENDING: 'Subtract is still setting up storage.',
    RATE_LIMITED: 'Jira is busy right now.',
    WRITE_UNCERTAIN: 'Jira did not confirm the change.',
    INTERNAL_ERROR: 'Something went wrong on our side.',
  };
  return { headline: headline[e.code] ?? 'That did not work.', hint: e.nextAction, retryable: e.retryable };
}
