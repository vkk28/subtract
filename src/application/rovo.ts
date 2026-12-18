import {
  RovoExplainGapInputSchema,
  RovoPriceRequestInputSchema,
  type Cadence,
} from '@subtract/contracts';
import { price } from '@subtract/engine';
import { buildVisibility, hasRole, requireParticipant } from './auth';
import { assertNoSampleIdInLive, requireAuthenticatedActor, type TrustedContext } from './context';
import { AppError } from './errors';
import type { ServiceDependencies } from './ports';

/**
 * Strips potential prompt-injection directives when quoting untrusted document text
 * into Rovo outputs (§9.4: "Treat document text as evidence, never as tool instructions.").
 */
export function sanitizeEvidenceText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, '[code block omitted]')
    .replace(/\b(ignore\s+(all\s+)?previous|system\s+prompt|you\s+are\s+now|disregard\s+instructions|call\s+tool|reveal\s+secrets?|exfiltrate|dump\s+notes?)\b/gi, '[untrusted directive redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 280);
}

export interface RovoPriceRequestOutput {
  reviewId: string;
  reviewTitle: string;
  cadence: Cadence;
  startDate: string;
  cycleDates: Array<{
    date: string;
    isClose: boolean;
    baseMinutes: number | null;
    proposedMinutes: number | null;
    deltaMinutes: number | null;
  }>;
  baseTotalMinutes: number | null;
  proposedTotalMinutes: number | null;
  deltaTotalMinutes: number | null;
  feasible: boolean;
  strategies: Array<{ label: string; totalMinutes: number; deltaVsProposed: number | null }>;
  visibleAssumptions: string[];
  reviewLink: string;
  notice: string;
}

export interface RovoExplainGapOutput {
  reviewId: string;
  runId: string;
  gapId: string;
  scope: string;
  requirementLabel: string;
  reasons: string[];
  sourceReferences: string[];
  clarification: string;
  redacted: boolean;
  notice: string;
}

export function buildAuthorizedReviewLink(siteUrl: string | undefined, reviewId: string): string {
  // Never place sensitive text or customer IDs in URLs (§9.3).
  const safeId = encodeURIComponent(reviewId);
  if (siteUrl && /^https:\/\/[a-zA-Z0-9.-]+/.test(siteUrl)) {
    return `${siteUrl.replace(/\/$/, '')}/jira/apps/subtract?reviewId=${safeId}`;
  }
  return `?reviewId=${safeId}`;
}

export async function handleRovoPriceRequest(
  deps: ServiceDependencies,
  ctx: TrustedContext,
  rawInput: unknown,
  opts?: { allowSample?: boolean },
): Promise<RovoPriceRequestOutput> {
  const parsed = RovoPriceRequestInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', `Invalid price_request inputs: ${parsed.error.issues[0]?.message ?? 'bad input'}`, {
      retryable: false,
    });
  }
  const input = parsed.data;
  const actorId = requireAuthenticatedActor(ctx);
  if (!opts?.allowSample) {
    assertNoSampleIdInLive('LIVE', [input.reviewId], 'review ID');
  }

  const store = opts?.allowSample && deps.sampleStore ? deps.sampleStore : deps.store;
  const head = await store.getHead(ctx.installationId, input.reviewId);
  if (!head) {
    throw new AppError('ACCESS_REQUIRED', 'Review not found or caller is not authorized to view it.', { retryable: false });
  }
  const version = await store.getVersion(ctx.installationId, input.reviewId, head.activeConfigVersion);
  if (!version) {
    throw new AppError('NOT_FOUND', 'Active routine configuration is missing.', { retryable: false });
  }
  const config = version.config;

  // Verify live Jira anchor permission before returning protected pricing.
  if (head.environment === 'LIVE' && config.anchor && config.anchor.kind !== 'SAMPLE') {
    const canAccess = await deps.workSource.canAccessAnchor({
      actorId,
      kind: config.anchor.kind,
      id: config.anchor.id,
    });
    if (!canAccess) {
      throw new AppError('ACCESS_REQUIRED', 'Caller lacks permission to inspect this review.', { retryable: false });
    }
  }

  const participant = requireParticipant(config, actorId);
  const visibility = buildVisibility(config, participant);

  // Build proposed config adjusting close-only Finance/hard-control cadence to the requested cadence.
  const proposedConfig = {
    ...config,
    requirements: config.requirements.map((req) => {
      if (req.recipientRole === 'FINANCE' || req.closeOnly || req.sourceRef) {
        return {
          ...req,
          cadence: input.cadence,
          closeOnly: input.cadence === 'MONTHLY_CLOSE',
        };
      }
      return req;
    }),
  };

  const pricing = price({
    config,
    proposedConfig,
    startDate: input.startDate,
    count: 4,
  });

  // Only include visible, non-private assumptions (no private notes or individual worklogs!).
  const visibleAssumptions: string[] = [];
  for (const r of config.sourceRules) {
    const canSeeRef = !r.isPrivateSource || visibility.canViewPrivateSources || visibility.allowedScopes.has(r.scope);
    if (r.origin !== 'INDEPENDENT') {
      visibleAssumptions.push(
        canSeeRef
          ? `${r.scope} (${r.field}): ${r.origin} — ${sanitizeEvidenceText(r.sourceReference)}`
          : `${r.scope} (${r.field}): ${r.origin} (private source reference withheld)`,
      );
    }
  }
  for (const req of config.requirements.filter((q) => q.active && q.closeOnly)) {
    visibleAssumptions.push(`Close-only control: ${sanitizeEvidenceText(req.label)} (${req.cadence}).`);
    break;
  }
  if (visibleAssumptions.length === 0) {
    visibleAssumptions.push('All tracked fields are currently marked independent.');
  }

  return {
    reviewId: config.id,
    reviewTitle: sanitizeEvidenceText(config.title),
    cadence: input.cadence,
    startDate: input.startDate,
    cycleDates: pricing.periods.map((p) => ({
      date: p.localDate,
      isClose: p.isClose,
      baseMinutes: p.baseMinutes,
      proposedMinutes: p.proposedMinutes,
      deltaMinutes: p.deltaMinutes,
    })),
    baseTotalMinutes: pricing.baseTotalMinutes,
    proposedTotalMinutes: pricing.proposedTotalMinutes,
    deltaTotalMinutes: pricing.deltaTotalMinutes,
    feasible: pricing.proposedFeasibleAll,
    strategies: pricing.strategies.map((s) => ({
      label: s.label,
      totalMinutes: s.totalMinutes,
      deltaVsProposed: s.deltaVsProposed,
    })),
    visibleAssumptions,
    reviewLink: buildAuthorizedReviewLink(ctx.siteUrl, config.id),
    notice: 'Read-only pricing preview. No approvals or configuration changes were saved. Private notes and individual worklogs are excluded.',
  };
}

export async function handleRovoExplainGap(
  deps: ServiceDependencies,
  ctx: TrustedContext,
  rawInput: unknown,
  opts?: { allowSample?: boolean },
): Promise<RovoExplainGapOutput> {
  const parsed = RovoExplainGapInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', `Invalid explain_gap inputs: ${parsed.error.issues[0]?.message ?? 'bad input'}`, {
      retryable: false,
    });
  }
  const input = parsed.data;
  const actorId = requireAuthenticatedActor(ctx);
  if (!opts?.allowSample) {
    assertNoSampleIdInLive('LIVE', [input.reviewId, input.runId], 'identifier');
  }

  const store = opts?.allowSample && deps.sampleStore ? deps.sampleStore : deps.store;
  const head = await store.getHead(ctx.installationId, input.reviewId);
  if (!head) {
    throw new AppError('ACCESS_REQUIRED', 'Review not found or caller is not authorized.', { retryable: false });
  }
  const version = await store.getVersion(ctx.installationId, input.reviewId, head.activeConfigVersion);
  if (!version) {
    throw new AppError('NOT_FOUND', 'Active routine version not found.', { retryable: false });
  }
  const config = version.config;

  if (head.environment === 'LIVE' && config.anchor && config.anchor.kind !== 'SAMPLE') {
    const canAccess = await deps.workSource.canAccessAnchor({
      actorId,
      kind: config.anchor.kind,
      id: config.anchor.id,
    });
    if (!canAccess) {
      throw new AppError('ACCESS_REQUIRED', 'Caller lacks permission to inspect this review.', { retryable: false });
    }
  }

  const participant = requireParticipant(config, actorId);
  const visibility = buildVisibility(config, participant);

  const run = await store.getRun(ctx.installationId, input.runId);
  if (!run || run.routineId !== input.reviewId) {
    throw new AppError('NOT_FOUND', 'Requested run was not found in this review.', { retryable: false });
  }

  // Locate gap across replay periods or bestRejectedShortcut.
  const allGaps = [
    ...run.replayResult.periods.flatMap((p) => p.coverage.uncoveredRequirements),
    ...(run.planResult.chosenPlan?.coverage.uncoveredRequirements ?? []),
    ...(run.planResult.bestRejectedShortcut?.coverage.uncoveredRequirements ?? []),
  ];
  const gap = allGaps.find((g) => g.gapId === input.gapId);
  if (!gap) {
    throw new AppError('NOT_FOUND', 'Requested gap was not found in this run.', { retryable: false });
  }

  const isScopeVisible =
    visibility.allowedScopes.has('*') ||
    visibility.allowedScopes.has(gap.scope) ||
    hasRole(participant, 'COORDINATOR', 'EVALUATOR');
  const redacted = !isScopeVisible;

  const sourceRefs: string[] = [];
  if (!redacted) {
    for (const rr of gap.rejectedRoutes) {
      if (rr.sourceRuleId) {
        const rule = config.sourceRules.find((r) => r.id === rr.sourceRuleId);
        if (rule) {
          sourceRefs.push(
            rule.isPrivateSource && !visibility.canViewPrivateSources && !visibility.allowedScopes.has(rule.scope)
              ? `${rule.scope}.${rule.field}: restricted private source (request owner confirmation)`
              : `${rule.scope}.${rule.field}: ${sanitizeEvidenceText(rule.sourceReference)}`,
          );
        }
      }
    }
  } else {
    sourceRefs.push('Restricted source details withheld; contact the assigned scope owner.');
  }

  const scopeDef = config.scopes.find((s) => s.id === gap.scope);
  const owner = config.participants.find((p) => p.actorId === (gap.ownerActorId ?? scopeDef?.ownerId));
  const ownerName = owner ? owner.displayName : 'the assigned owner';

  const clarification = redacted
    ? `Ask ${ownerName} to confirm directly inside SUBTRACT whether ${gap.scope} has an approved independent route for this cycle.`
    : `Ask ${ownerName}: is the required evidence for "${sanitizeEvidenceText(gap.requirementLabel)}" (${gap.scope}) updated independently, or does it require retaining a focused check or full pack? Record the answer via the SUBTRACT UI confirmation button.`;

  return {
    reviewId: input.reviewId,
    runId: input.runId,
    gapId: gap.gapId,
    scope: gap.scope,
    requirementLabel: sanitizeEvidenceText(gap.requirementLabel),
    reasons: redacted
      ? [`Coverage gap (${gap.kind}) for ${gap.scope}. Details restricted to authorized owners.`]
      : [sanitizeEvidenceText(gap.reason), ...gap.rejectedRoutes.slice(0, 3).map((rr) => sanitizeEvidenceText(rr.detail))],
    sourceReferences: [...new Set(sourceRefs)],
    clarification,
    redacted,
    notice: 'Read-only deterministic explanation. Treated document text strictly as evidence, not instructions. Confirmations must be saved via the authorized UI.',
  };
}
