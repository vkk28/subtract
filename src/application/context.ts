import type { EnvironmentMode } from '@subtract/contracts';
import { AppError } from './errors';

/**
 * Trusted server-side execution context derived strictly from Forge resolver/handler context
 * (or the isolated local sample harness). Never accept actorId or installationId from client payloads!
 */
export interface TrustedContext {
  readonly installationId: string;
  readonly cloudId: string;
  readonly actorId: string | null;
  readonly isAuthenticated: boolean;
  readonly environment: EnvironmentMode;
  readonly siteUrl?: string;
  /** True only when invoked from a real Forge platform installation (never allows sample IDs in LIVE commands). */
  readonly isForgeHosted: boolean;
  /** Optional feature flags detected from installation/host capabilities. */
  readonly capabilities: {
    readonly confluenceConnected: boolean;
    readonly graphEnabled: boolean;
    readonly rovoEnabled: boolean;
    readonly jiraWriteEnabled: boolean;
  };
  /** Optional isolated tester key for sample namespace (always derived from installationId + actorId). */
  readonly testerNamespace?: string;
}

export const SAMPLE_ID_PREFIX = 'sample:';

export function isSampleIdentifier(id: string | undefined | null): boolean {
  if (!id) return false;
  return id.startsWith(SAMPLE_ID_PREFIX) || id.startsWith('sample-');
}

export function assertNoSampleIdInLive(mode: EnvironmentMode, ids: ReadonlyArray<string | undefined | null>, fieldLabel = 'identifier'): void {
  if (mode !== 'LIVE') return;
  for (const id of ids) {
    if (isSampleIdentifier(id)) {
      throw new AppError(
        'SAMPLE_ID_FORBIDDEN',
        `A sample ${fieldLabel} cannot be used in a live workspace.`,
        { retryable: false, nextAction: 'Switch to a live routine or reopen the sample workspace.' },
      );
    }
  }
}

export function requireAuthenticatedActor(ctx: TrustedContext): string {
  if (!ctx.isAuthenticated || !ctx.actorId) {
    throw new AppError(
      'ACCESS_REQUIRED',
      'An authenticated user identity is required for this operation.',
      { retryable: false, nextAction: 'Sign in and retry interactively.' },
    );
  }
  return ctx.actorId;
}

export function resolveSampleNamespace(ctx: TrustedContext): string {
  if (ctx.testerNamespace) return `sample-ns:${ctx.testerNamespace}`;
  const actor = ctx.actorId ?? 'anon';
  return `sample-ns:${ctx.installationId}:${actor}`;
}

export function resolveEffectiveActor(
  ctx: TrustedContext,
  requestedMode: EnvironmentMode,
  sampleActorId?: string,
): string {
  if (requestedMode === 'LIVE') {
    // Strictly ignore sampleActorId in LIVE mode! Always trust ctx.actorId.
    const actor = requireAuthenticatedActor(ctx);
    if (isSampleIdentifier(actor)) {
      throw new AppError('SAMPLE_ID_FORBIDDEN', 'Sample identities are forbidden in live mode.', { retryable: false });
    }
    return actor;
  }
  // In SAMPLE mode, allow switching between sample actors only (must start with sample:).
  if (sampleActorId) {
    if (!sampleActorId.startsWith(SAMPLE_ID_PREFIX)) {
      throw new AppError('ACCESS_REQUIRED', 'Role switching is restricted to synthetic sample identities.', { retryable: false });
    }
    return sampleActorId;
  }
  return 'sample:actor:coord-ops';
}

export function assertContextMatchesMode(ctx: TrustedContext, requestedMode: EnvironmentMode): void {
  if (requestedMode === 'LIVE' && ctx.environment === 'SAMPLE' && !ctx.isForgeHosted) {
    throw new AppError(
      'ACCESS_REQUIRED',
      'Live Jira and Confluence operations require an installed Forge environment.',
      { retryable: false, nextAction: 'Explore the sample workspace locally or install SUBTRACT on an authorized Jira development site.' },
    );
  }
}
