import { requirementAppliesOn } from './calendar';
import type {
  EvidenceRoute,
  EventRecord,
  Requirement,
  SourceRule,
  Subject,
  WorkStep,
} from '@subtract/contracts';
import type {
  CoverageResult,
  MaskedEventInfo,
  RejectedRouteReason,
  RequirementGap,
  SupportedFact,
} from './types';

export function normalizeValue(value: string | null | undefined, valueType: 'STRING' | 'DATE' | 'BOOLEAN'): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (valueType === 'DATE') {
    const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1]! : trimmed;
  }
  if (valueType === 'BOOLEAN') {
    const lower = trimmed.toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return 'true';
    if (lower === 'false' || lower === '0' || lower === 'no') return 'false';
    return lower;
  }
  return trimmed;
}

export function resolveSourceRule(
  rules: ReadonlyArray<SourceRule>,
  field: string,
  scope: string,
  subjectId?: string,
  localDate?: string,
  explicitRuleId?: string,
): SourceRule | undefined {
  if (explicitRuleId) {
    const exact = rules.find((r) => r.id === explicitRuleId);
    if (exact) return exact;
  }
  const inDate = (r: SourceRule): boolean => {
    if (!localDate) return true;
    if (r.effectiveFrom && localDate < r.effectiveFrom) return false;
    if (r.effectiveTo && localDate > r.effectiveTo) return false;
    return true;
  };
  if (subjectId) {
    const subjectException = rules.find(
      (r) => r.field === field && r.scope === scope && r.subjectExceptionId === subjectId && inDate(r),
    );
    if (subjectException) return subjectException;
  }
  const scopeRule = rules.find(
    (r) => r.field === field && r.scope === scope && !r.subjectExceptionId && inDate(r),
  );
  if (scopeRule) return scopeRule;
  return rules.find((r) => r.field === field && r.scope === '*' && !r.subjectExceptionId && inDate(r));
}

export interface StaticCoverageParams {
  retainedStepIds: ReadonlySet<string>;
  steps: ReadonlyMap<string, WorkStep>;
  routes: ReadonlyArray<EvidenceRoute>;
  sourceRuleMap: ReadonlyMap<string, SourceRule>;
  requirements: ReadonlyArray<Requirement>;
  isClose: boolean;
  assumeAllIndependent: boolean;
  allowUnconfirmedRoutes: boolean;
  /** When true, ignore step availability (used to test reachability / distinguish INFEASIBLE vs unavailable). */
  ignoreStepAvailability?: boolean;
  /** Local occurrence date used to resolve requirement schedules. */
  localDate?: string;
}

function checkSourceRuleSupport(
  rule: SourceRule,
  retainedStepIds: ReadonlySet<string>,
  assumeAllIndependent: boolean,
  requireIndependentOnly: boolean,
): { ok: boolean; code?: RejectedRouteReason['code']; detail?: string; missingStepIds?: string[] } {
  if (assumeAllIndependent) {
    return { ok: true };
  }
  if (rule.origin === 'INDEPENDENT') {
    return { ok: true };
  }
  if (requireIndependentOnly) {
    return {
      ok: false,
      code: 'INDEPENDENT_REQUIRED',
      detail: `Route requires independent source for ${rule.field} (${rule.scope}), but origin is ${rule.origin}.`,
    };
  }
  if (rule.origin === 'UNKNOWN') {
    return {
      ok: false,
      code: 'SOURCE_RULE_UNKNOWN',
      detail: `Origin of ${rule.field} for ${rule.scope} is unconfirmed (UNKNOWN).`,
    };
  }
  // REQUIRES_STEP
  if (rule.requiredStepIds.length === 0) {
    return {
      ok: false,
      code: 'SOURCE_RULE_REQUIRES_STEP',
      detail: `Source rule ${rule.id} requires a step, but none is linked.`,
    };
  }
  const missing = rule.requiredStepIds.filter((sid) => !retainedStepIds.has(sid));
  if (missing.length > 0) {
    return {
      ok: false,
      code: 'SOURCE_RULE_REQUIRES_STEP',
      detail: `${rule.field} (${rule.scope}) depends on removed step(s): ${missing.join(', ')}.`,
      missingStepIds: missing,
    };
  }
  return { ok: true };
}

/**
 * Evaluates capability coverage via least fixed-point closure of OR-of-ANDs routes.
 * A route succeeds only when ALL its required steps, source rules, prerequisites,
 * confirmation, and period constraints hold. A fact survives when AT LEAST ONE
 * complete, permitted route succeeds. Cycles without a base route cannot bootstrap.
 */
export function evaluateStaticCoverage(params: StaticCoverageParams): CoverageResult {
  const {
    retainedStepIds,
    steps,
    routes,
    sourceRuleMap,
    requirements,
    isClose,
    assumeAllIndependent,
    allowUnconfirmedRoutes,
    ignoreStepAvailability = false,
  } = params;

  const supported = new Map<string, SupportedFact[]>();
  const firedRoutes = new Set<string>();
  const rejectedMap = new Map<string, RejectedRouteReason>();

  // Filter static route eligibility (everything except prerequisite facts).
  const candidateRoutes: EvidenceRoute[] = [];
  for (const route of routes) {
    if (route.periodFilter === 'CLOSE_ONLY' && !isClose) {
      rejectedMap.set(route.id, {
        routeId: route.id,
        outputFactKey: route.outputFactKey,
        scope: route.scope,
        code: 'PERIOD_MISMATCH',
        detail: `Route ${route.label} applies only on close periods.`,
        missingStepIds: [],
        missingFactKeys: [],
      });
      continue;
    }
    if (route.periodFilter === 'ORDINARY_ONLY' && isClose) {
      rejectedMap.set(route.id, {
        routeId: route.id,
        outputFactKey: route.outputFactKey,
        scope: route.scope,
        code: 'PERIOD_MISMATCH',
        detail: `Route ${route.label} applies only on ordinary periods.`,
        missingStepIds: [],
        missingFactKeys: [],
      });
      continue;
    }
    if (!route.confirmed && !allowUnconfirmedRoutes) {
      rejectedMap.set(route.id, {
        routeId: route.id,
        outputFactKey: route.outputFactKey,
        scope: route.scope,
        code: 'UNCONFIRMED_ROUTE',
        detail: `Route ${route.label} is not yet confirmed by its owner.`,
        missingStepIds: [],
        missingFactKeys: [],
      });
      continue;
    }
    const missingSteps = route.requiredStepIds.filter((sid) => !retainedStepIds.has(sid));
    if (missingSteps.length > 0) {
      rejectedMap.set(route.id, {
        routeId: route.id,
        outputFactKey: route.outputFactKey,
        scope: route.scope,
        code: 'MISSING_STEP',
        detail: `Route ${route.label} needs step(s): ${missingSteps.join(', ')}.`,
        missingStepIds: missingSteps,
        missingFactKeys: [],
      });
      continue;
    }
    if (!ignoreStepAvailability) {
      const unavail = route.requiredStepIds.filter((sid) => {
        const s = steps.get(sid);
        return s ? !s.available : true;
      });
      if (unavail.length > 0) {
        rejectedMap.set(route.id, {
          routeId: route.id,
          outputFactKey: route.outputFactKey,
          scope: route.scope,
          code: 'STEP_UNAVAILABLE',
          detail: `Route ${route.label} requires unavailable step(s): ${unavail.join(', ')}.`,
          missingStepIds: unavail,
          missingFactKeys: [],
        });
        continue;
      }
    }

    let ruleFailure: RejectedRouteReason | null = null;
    for (const ruleId of route.requiredSourceRuleIds) {
      const rule = sourceRuleMap.get(ruleId);
      if (!rule) {
        ruleFailure = {
          routeId: route.id,
          outputFactKey: route.outputFactKey,
          scope: route.scope,
          code: 'SOURCE_RULE_MISSING',
          detail: `Referenced source rule ${ruleId} not found.`,
          missingStepIds: [],
          missingFactKeys: [],
          sourceRuleId: ruleId,
        };
        break;
      }
      const res = checkSourceRuleSupport(
        rule,
        retainedStepIds,
        assumeAllIndependent,
        route.sourceCondition === 'INDEPENDENT_ONLY',
      );
      if (!res.ok) {
        ruleFailure = {
          routeId: route.id,
          outputFactKey: route.outputFactKey,
          scope: route.scope,
          code: res.code!,
          detail: res.detail!,
          missingStepIds: res.missingStepIds ?? [],
          missingFactKeys: [],
          sourceRuleId: ruleId,
        };
        break;
      }
    }
    if (ruleFailure) {
      rejectedMap.set(route.id, ruleFailure);
      continue;
    }
    candidateRoutes.push(route);
  }

  // Least fixed-point iteration for prerequisite facts.
  let changed = true;
  while (changed) {
    changed = false;
    for (const route of candidateRoutes) {
      if (firedRoutes.has(route.id)) continue;
      const allPrereqsSupported = route.prerequisiteFactKeys.every((fk) => {
        const list = supported.get(fk);
        return list !== undefined && list.length > 0;
      });
      if (!allPrereqsSupported) continue;

      firedRoutes.add(route.id);
      const existing = supported.get(route.outputFactKey) ?? [];
      existing.push({
        factKey: route.outputFactKey,
        routeId: route.id,
        routeLabel: route.label,
        scope: route.scope,
        evidenceClass: route.evidenceClass,
        allowedAudiences: [...route.allowedAudiences],
        requiredStepIds: [...route.requiredStepIds],
        prerequisiteFactKeys: [...route.prerequisiteFactKeys],
        requiresReplyForScope: route.requiresReplyForScope,
        disclosureLevel: route.disclosureLevel,
        confirmed: route.confirmed,
        conveysField: route.conveysField,
      });
      supported.set(route.outputFactKey, existing);
      changed = true;
    }
  }

  // Record remaining unfired candidate routes as missing prerequisites (including cyclic routes!).
  for (const route of candidateRoutes) {
    if (firedRoutes.has(route.id)) continue;
    const missingFacts = route.prerequisiteFactKeys.filter((fk) => !supported.has(fk));
    rejectedMap.set(route.id, {
      routeId: route.id,
      outputFactKey: route.outputFactKey,
      scope: route.scope,
      code: 'MISSING_PREREQUISITE',
      detail: `Route ${route.label} missing prerequisite fact(s): ${missingFacts.join(', ')}.`,
      missingStepIds: [],
      missingFactKeys: missingFacts,
    });
  }

  const coveredRequirementIds: string[] = [];
  const uncoveredRequirements: RequirementGap[] = [];
  const witnessByRequirement = new Map<string, SupportedFact>();
  const replyRequiredScopes = new Set<string>();
  const historyCoveredScopes = new Map<string, Set<string>>();

  // Track which scopes have an active supported history route (regardless of whether reply also exists).
  for (const facts of supported.values()) {
    for (const f of facts) {
      if (f.conveysField && (f.evidenceClass === 'HISTORY_EVENT' || f.evidenceClass === 'INDEPENDENT_CONFIRMATION')) {
        const set = historyCoveredScopes.get(f.conveysField) ?? new Set<string>();
        set.add(f.scope);
        historyCoveredScopes.set(f.conveysField, set);
      }
    }
  }

  const activeReqs = requirements.filter((r) => {
    if (!r.active) return false;
    if (params.localDate) return requirementAppliesOn(r, params.localDate, isClose);
    // Without an occurrence date, a date-specific schedule is treated as applying (stricter, never looser).
    if (r.schedule) {
      if (r.schedule.kind === 'CLOSE_ONLY') return isClose;
      if (r.schedule.kind === 'ORDINARY_ONLY') return !isClose;
      return true;
    }
    if (r.closeOnly && !isClose) return false;
    if (r.ordinaryOnly && isClose) return false;
    return true;
  });

  for (const req of activeReqs) {
    const witnesses = supported.get(req.requiredFactKey) ?? [];
    const matching = witnesses.filter((w) => {
      if (req.requiredEvidenceClasses.length > 0 && !req.requiredEvidenceClasses.includes(w.evidenceClass)) {
        return false;
      }
      if (w.allowedAudiences.length > 0 && !w.allowedAudiences.includes('*') && !w.allowedAudiences.includes(req.audience)) {
        return false;
      }
      if (req.permittedAudiences.length > 0 && !req.permittedAudiences.includes(req.audience)) {
        return false;
      }
      return true;
    });

    if (matching.length > 0) {
      // Deterministic witness preference: prefer non-reply independent route over reply route when both survive, then stable routeId.
      matching.sort((a, b) => {
        if (a.requiresReplyForScope !== b.requiresReplyForScope) return a.requiresReplyForScope ? 1 : -1;
        return a.routeId.localeCompare(b.routeId);
      });
      const chosen = matching[0]!;
      coveredRequirementIds.push(req.id);
      witnessByRequirement.set(req.id, chosen);
      if (chosen.requiresReplyForScope) {
        replyRequiredScopes.add(req.scope);
      }
    } else {
      const relevantRejected = [...rejectedMap.values()]
        .filter((rr) => rr.outputFactKey === req.requiredFactKey && (rr.scope === req.scope || rr.scope === '*'))
        .sort((a, b) => a.routeId.localeCompare(b.routeId));
      const hasUnknown = relevantRejected.some((r) => r.code === 'SOURCE_RULE_UNKNOWN' || r.code === 'UNCONFIRMED_ROUTE');
      const hasMissingStep = relevantRejected.some((r) => r.code === 'MISSING_STEP' || r.code === 'SOURCE_RULE_REQUIRES_STEP');
      const hasUnavail = relevantRejected.some((r) => r.code === 'STEP_UNAVAILABLE');
      const kind: RequirementGap['kind'] = hasUnknown
        ? 'UNCONFIRMED'
        : hasMissingStep
          ? 'MISSING_STEP'
          : hasUnavail
            ? 'UNAVAILABLE_STEP'
            : 'INFEASIBLE';

      const primaryReason =
        witnesses.length > 0 && relevantRejected.length === 0
          ? `Fact ${req.requiredFactKey} exists, but no surviving route matches required audience/evidence class for ${req.label}.`
          : relevantRejected[0]?.detail ?? `No approved evidence route produces ${req.requiredFactKey}.`;

      uncoveredRequirements.push({
        gapId: `gap:${req.id}:${req.scope}`,
        requirementId: req.id,
        requirementLabel: req.label,
        scope: req.scope,
        predicate: req.predicate,
        audience: req.audience,
        requiredFactKey: req.requiredFactKey,
        ownerActorId: req.recipientActorId,
        kind,
        reason: primaryReason,
        rejectedRoutes: relevantRejected,
      });
    }
  }

  const supportedObj: Record<string, SupportedFact[]> = {};
  for (const [k, v] of supported.entries()) supportedObj[k] = v;
  const historyObj: Record<string, string[]> = {};
  for (const [k, v] of historyCoveredScopes.entries()) historyObj[k] = [...v].sort();
  const witnessObj: Record<string, SupportedFact> = {};
  for (const [k, v] of witnessByRequirement.entries()) witnessObj[k] = v;

  return {
    supportedFacts: supportedObj,
    coveredRequirementIds: coveredRequirementIds.sort(),
    uncoveredRequirements: uncoveredRequirements.sort((a, b) => a.gapId.localeCompare(b.gapId)),
    rejectedRoutes: [...rejectedMap.values()].sort((a, b) => a.routeId.localeCompare(b.routeId)),
    coverageSatisfied: uncoveredRequirements.length === 0,
    hasUnconfirmedGaps: uncoveredRequirements.some((g) => g.kind === 'UNCONFIRMED'),
    replyRequiredScopes: [...replyRequiredScopes].sort(),
    historyCoveredScopes: historyObj,
    witnessByRequirement: witnessObj,
  };
}

/**
 * Evaluates which actual events survive when unsupported work steps are removed.
 * Uses least fixed-point closure over `derivedFromEventId` chains so that:
 * - Removing a base edit removes every copied comment/summary derived from it.
 * - Cycles of derived events with no independent base are rejected.
 * - Independent alternative events survive.
 */
export function filterSupportedEvents(params: {
  events: ReadonlyArray<EventRecord>;
  subjects: ReadonlyMap<string, Subject>;
  sourceRules: ReadonlyArray<SourceRule>;
  retainedStepIds: ReadonlySet<string>;
  assumeAllIndependent: boolean;
}): { supportedEvents: EventRecord[]; maskedEvents: MaskedEventInfo[] } {
  const { events, subjects, sourceRules, retainedStepIds, assumeAllIndependent } = params;
  const eventById = new Map<string, EventRecord>();
  for (const e of events) eventById.set(e.id, e);

  // First classify each event's own source-rule eligibility (ignoring derivation chain).
  const baseEligible = new Set<string>();
  const baseFailure = new Map<string, { reason: string; sourceRuleId?: string; removedStepIds: string[] }>();

  for (const e of events) {
    const subj = subjects.get(e.subjectId);
    const scope = subj?.scope ?? '*';
    const localDate = e.observableAt.slice(0, 10);
    const rule = resolveSourceRule(sourceRules, e.field, scope, e.subjectId, localDate, e.sourceRuleId);
    if (!rule) {
      // No rule declared: assume independent unless explicitly dependent, except wait —
      // unknown fields should not silently fabricate support if requireExplicit; default to supported for unmapped non-governed fields.
      baseEligible.add(e.id);
      continue;
    }
    const res = checkSourceRuleSupport(rule, retainedStepIds, assumeAllIndependent, false);
    if (res.ok) {
      baseEligible.add(e.id);
    } else {
      baseFailure.set(e.id, {
        reason: res.detail ?? `Unsupported source rule ${rule.id}`,
        sourceRuleId: rule.id,
        removedStepIds: res.missingStepIds ?? [],
      });
    }
  }

  // Least fixed-point for derived events (cycles never fire!).
  const supportedIds = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of events) {
      if (supportedIds.has(e.id)) continue;
      if (!baseEligible.has(e.id)) continue;
      if (!e.derivedFromEventId) {
        supportedIds.add(e.id);
        changed = true;
      } else if (supportedIds.has(e.derivedFromEventId)) {
        supportedIds.add(e.id);
        changed = true;
      }
    }
  }

  const supportedEvents: EventRecord[] = [];
  const maskedEvents: MaskedEventInfo[] = [];

  const findRootReason = (
    eventId: string,
    visited: Set<string>,
  ): { reason: string; sourceRuleId?: string; removedStepIds: string[] } => {
    const direct = baseFailure.get(eventId);
    if (direct) return direct;
    if (visited.has(eventId)) {
      return { reason: 'Derived event cycle with no independent base input.', removedStepIds: [] };
    }
    visited.add(eventId);
    const ev = eventById.get(eventId);
    if (!ev?.derivedFromEventId) {
      return { reason: 'Unsupported event.', removedStepIds: [] };
    }
    if (!eventById.has(ev.derivedFromEventId)) {
      return {
        reason: `Derived from missing or removed upstream event ${ev.derivedFromEventId}.`,
        removedStepIds: [],
      };
    }
    const upstream = findRootReason(ev.derivedFromEventId, visited);
    return {
      reason: `Derived copy of removed event ${ev.derivedFromEventId}: ${upstream.reason}`,
      sourceRuleId: upstream.sourceRuleId,
      removedStepIds: upstream.removedStepIds,
    };
  };

  for (const e of events) {
    if (supportedIds.has(e.id)) {
      supportedEvents.push(e);
    } else {
      const info = findRootReason(e.id, new Set());
      maskedEvents.push({
        eventId: e.id,
        subjectId: e.subjectId,
        field: e.field,
        observableAt: e.observableAt,
        reason: info.reason,
        sourceRuleId: info.sourceRuleId,
        removedStepIds: info.removedStepIds,
        derivedFromEventId: e.derivedFromEventId,
        hiddenValueRedacted: true,
      });
    }
  }

  return { supportedEvents, maskedEvents };
}
