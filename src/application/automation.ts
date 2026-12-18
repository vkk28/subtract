import { AutomationModeInputSchema, type AutomationMode } from '@subtract/contracts';
import type { TrustedContext } from './context';
import type { ServiceDependencies } from './ports';

export interface AutomationModeResult {
  mode: AutomationMode;
  reason: string;
  planHash: string | null;
  cycleKey: string | null;
  expiresAt: string | null;
  verified: boolean;
}

/**
 * Opt-in Automation action (§9.4): returns a typed `mode` smart value of
 * `FULL`, `CHECK`, or `SKIP` from a fresh, verified trial state.
 *
 * ALWAYS fails safe to `FULL` (never throws to halt a rule) when the plan is
 * absent, stale, unauthenticated, expired, revoked, unverified, or uncertain.
 */
export async function handleCheckAutomationMode(
  deps: ServiceDependencies,
  ctx: TrustedContext,
  rawInput: unknown,
  opts?: { allowSample?: boolean },
): Promise<AutomationModeResult> {
  const failSafe = (reason: string): AutomationModeResult => ({
    mode: 'FULL',
    reason,
    planHash: null,
    cycleKey: null,
    expiresAt: null,
    verified: false,
  });

  try {
    if (!ctx.installationId) {
      return failSafe('Missing trusted installation context; defaulting to FULL.');
    }
    if (!ctx.isAuthenticated && !opts?.allowSample) {
      return failSafe('Unauthenticated rule invocation; defaulting to FULL.');
    }
    const parsed = AutomationModeInputSchema.safeParse(rawInput ?? {});
    if (!parsed.success || !parsed.data.reviewId || !parsed.data.region) {
      return failSafe('Missing required reviewId or region configuration; defaulting to FULL.');
    }
    const { reviewId, occurrence, region } = parsed.data;
    if (!opts?.allowSample && (reviewId.startsWith('sample:') || reviewId.startsWith('sample-'))) {
      return failSafe('Sample review ID is not valid for live automation; defaulting to FULL.');
    }

    const store = opts?.allowSample && deps.sampleStore ? deps.sampleStore : deps.store;
    const head = await store.getHead(ctx.installationId, reviewId);
    if (!head || !head.controlData) {
      return failSafe('No active verified trial exists for this review; defaulting to FULL.');
    }

    const trial = head.controlData;
    const nowIso = deps.clock.now();
    const nowMs = Date.parse(nowIso);

    if (head.state !== 'ACTIVE') {
      return failSafe(`Trial state is ${head.state} (not ACTIVE); defaulting to FULL.`);
    }
    if (!trial.instructionsValid) {
      return failSafe('Cycle instruction authority is revoked or inactive; defaulting to FULL.');
    }
    if (Date.parse(trial.expiresAt) <= nowMs) {
      return failSafe(`Trial authority expired at ${trial.expiresAt}; defaulting to FULL.`);
    }
    if (occurrence && occurrence !== trial.cycleKey) {
      return failSafe(`Requested occurrence ${occurrence} does not match active cycle ${trial.cycleKey}; defaulting to FULL.`);
    }
    if (trial.planHash !== head.planHash || !trial.planHash) {
      return failSafe('Trial plan hash mismatch (stale state); defaulting to FULL.');
    }
    if (trial.instructionsRevokedScopes.includes(region) || trial.restoredScopes.includes(region)) {
      return failSafe(`Scope ${region} has been restored to original work; defaulting to FULL.`);
    }

    // Ensure every staged replacement task is verified (no UNCERTAIN / PENDING / FAILED).
    const stagedTasks = trial.actionIntents.filter(
      (a) => a.kind === 'STAGE_REVIEW_TASK' || a.kind === 'STAGE_CHECK_TASK',
    );
    if (stagedTasks.length === 0 || stagedTasks.some((a) => a.status !== 'VERIFIED')) {
      return failSafe('Replacement tasks are not all verified; defaulting to FULL.');
    }

    // Ensure required signatures remain intact and un-withdrawn.
    if (trial.signatures.length === 0 || trial.signatures.some((s) => !s.signedAt || Boolean(s.withdrawnAt))) {
      return failSafe('Required approvals are incomplete or withdrawn; defaulting to FULL.');
    }

    const mode = trial.modeByScope[region];
    if (!mode) {
      return failSafe(`Region "${region}" is not mapped in the active trial; defaulting to FULL.`);
    }

    return {
      mode,
      reason: `Verified active trial ${trial.cycleKey} authorizes ${mode} for ${region} until ${trial.expiresAt}.`,
      planHash: trial.planHash,
      cycleKey: trial.cycleKey,
      expiresAt: trial.expiresAt,
      verified: true,
    };
  } catch {
    return failSafe('Unexpected error checking trial state; defaulting safely to FULL.');
  }
}
