import { authorityCurrent,visiblePopulation } from './validation';
import { ENGINE_VERSION, AutomationModeInputSchema, type AutomationMode } from '@subtract/contracts';
import { resolveOccurrenceDate } from '@subtract/engine';
import type { TrustedContext } from './context';
import { resolveInstruction } from './instructions';
import type { ServiceDependencies } from './ports';

export interface AutomationModeResult {
  mode: AutomationMode;
  reason: string;
  planHash: string | null;
  cycleKey: string | null;
  expiresAt: string | null;
  verified: boolean;
  /** When this answer was computed. A rule must call the action again before relying on a reduction later. */
  checkedAt: string | null;
}

/** Generic answer for any caller who lacks authority: never reveals whether the routine or group exists. */
const GENERIC_REASON = 'No verified reduction is available to this rule; do the original work.';

/**
 * Opt-in Automation action (§14): returns `FULL`, `CHECK` or `SKIP` from the same server resolver
 * every SUBTRACT surface uses. It re-reads current authority on every call and fails safe to an
 * unverified `FULL` (never throws to halt a rule) when anything is absent, stale, unauthorized,
 * expired, revoked, unverified or uncertain.
 */
export async function handleCheckAutomationMode(
  deps: ServiceDependencies,
  ctx: TrustedContext,
  rawInput: unknown,
  opts?: { allowSample?: boolean },
): Promise<AutomationModeResult> {
  const nowIso = deps.clock.now();
  const failSafe = (reason: string): AutomationModeResult => ({
    mode: 'FULL',
    reason,
    planHash: null,
    cycleKey: null,
    expiresAt: null,
    verified: false,
    checkedAt: nowIso,
  });

  try {
    if (!ctx.installationId) return failSafe(GENERIC_REASON);
    if (!ctx.isAuthenticated && !opts?.allowSample) return failSafe(GENERIC_REASON);
    const parsed = AutomationModeInputSchema.safeParse(rawInput ?? {});
    if (!parsed.success || !parsed.data.reviewId || !parsed.data.region) {
      return failSafe('The rule is missing its saved review or group configuration; do the original work.');
    }
    const { reviewId, region } = parsed.data;
    if (!opts?.allowSample && (reviewId.startsWith('sample:') || reviewId.startsWith('sample-'))) {
      return failSafe(GENERIC_REASON);
    }

    const store = opts?.allowSample && deps.sampleStore ? deps.sampleStore : deps.store;
    const head = await store.getHead(ctx.installationId, reviewId);
    if (!head) return failSafe(GENERIC_REASON);
    const version = await store.getVersion(ctx.installationId, reviewId, head.activeConfigVersion);
    if (!version) return failSafe(GENERIC_REASON);
    const config = version.config;

    // Authorization at the data boundary: participant in this routine with current source access.
    if (!opts?.allowSample) {
      const actorId = ctx.actorId;
      if (!actorId || !config.participants.some((p) => p.actorId === actorId)) return failSafe(GENERIC_REASON);
      if (config.anchor && config.anchor.kind !== 'SAMPLE') {
        const ok = await deps.workSource.canAccessAnchor({ actorId, kind: config.anchor.kind, id: config.anchor.id }).catch(() => false);
        if (!ok) return failSafe(GENERIC_REASON);
      }
      const actor=config.participants.find(p=>p.actorId===actorId);
      if(!actor || actor.roles.includes('EVALUATOR') || (!actor.roles.some(r=>['COORDINATOR','BACKUP','RECIPIENT'].includes(r)) && !actor.scopes.includes(region))) return failSafe(GENERIC_REASON);
      if(!head.controlData || !await authorityCurrent(store,ctx.installationId,config,head.controlData,nowIso,ENGINE_VERSION) || !await visiblePopulation(deps.workSource,config,actorId)) return failSafe(GENERIC_REASON);
      if (!config.scopes.some((s) => s.id === region)) return failSafe(GENERIC_REASON);
    }

    // An occurrence given as any date resolves to its scheduled occurrence in the routine's calendar.
    const occurrence = parsed.data.occurrence ? resolveOccurrenceDate(parsed.data.occurrence, config.dayOfWeek) : undefined;

    const stored = head.controlData ? await store.listActions(ctx.installationId, reviewId, head.controlData.cycleKey) : [];
    const resolved = resolveInstruction({ head, config, scope: region, occurrence, nowIso, storedActions: stored });
    return {
      mode: resolved.mode,
      reason: resolved.verified
        ? `${resolved.reason} Checked ${nowIso}; re-check before relying on it later.`
        : resolved.reason,
      planHash: resolved.verified ? resolved.planHash : null,
      cycleKey: resolved.verified ? resolved.cycleKey : null,
      expiresAt: resolved.verified ? resolved.expiresAt : null,
      verified: resolved.verified && resolved.code === 'IN_FORCE',
      checkedAt: nowIso,
    };
  } catch {
    return failSafe('SUBTRACT could not check the current instruction; do the original work.');
  }
}
