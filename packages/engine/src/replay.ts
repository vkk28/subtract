import { ENGINE_VERSION } from '@subtract/contracts';
import type {
  BaselineFieldValue,
  BaselineState,
  EventRecord,
  PeriodSpec,
  PeriodWindow,
  TargetedResponse,
} from '@subtract/contracts';
import { isInstantInWindow } from './calendar';
import { evaluateStaticCoverage, filterSupportedEvents, normalizeValue } from './evidence';
import { digestCanonical } from './hash';
import type {
  BaselineDerivationResult,
  CandidatePlan,
  PeriodPrediction,
  PlanningModel,
  PredictionTrace,
  ReconstructedSubjectState,
  ReplayOptions,
  ReplayResult,
  ReplyIssue,
  UnresolvedTransition,
} from './types';

/**
 * Deduplicates events by (source, subjectId, sourceRevision, entryPosition, field)
 * and sorts ascending by observableAt, sourceSequence, sourceRevision, entryPosition, id.
 * Also reports pairs with indeterminate order (same observableAt, same subject & field,
 * distinct revisions, null or conflicting sequence).
 */
export function normalizeAndOrderEvents(events: ReadonlyArray<EventRecord>): {
  ordered: EventRecord[];
  duplicateCount: number;
  ambiguous: Array<{ subjectId: string; field: string; observableAt: string; eventIds: string[] }>;
} {
  const seen = new Set<string>();
  const unique: EventRecord[] = [];
  let duplicateCount = 0;

  for (const e of events) {
    const key = `${e.source}\u0000${e.subjectId}\u0000${e.sourceRevision}\u0000${e.entryPosition}\u0000${e.field}`;
    if (seen.has(key)) {
      duplicateCount++;
      continue;
    }
    seen.add(key);
    unique.push(e);
  }

  const ordered = [...unique].sort((a, b) => {
    const ta = Date.parse(a.observableAt);
    const tb = Date.parse(b.observableAt);
    if (ta !== tb) return ta - tb;
    const sa = a.sourceSequence ?? Number.MAX_SAFE_INTEGER;
    const sb = b.sourceSequence ?? Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    if (a.sourceRevision !== b.sourceRevision) return a.sourceRevision.localeCompare(b.sourceRevision);
    if (a.entryPosition !== b.entryPosition) return a.entryPosition - b.entryPosition;
    return a.id.localeCompare(b.id);
  });

  // Detect indeterminate ordering for same (subjectId, field, observableAt) across distinct revisions.
  const bucket = new Map<string, EventRecord[]>();
  for (const e of ordered) {
    const k = `${e.subjectId}\u0000${e.field}\u0000${Date.parse(e.observableAt)}`;
    const arr = bucket.get(k) ?? [];
    arr.push(e);
    bucket.set(k, arr);
  }

  const ambiguous: Array<{ subjectId: string; field: string; observableAt: string; eventIds: string[] }> = [];
  for (const group of bucket.values()) {
    if (group.length < 2) continue;
    const hasNullSeq = group.some((e) => e.sourceSequence === null);
    const distinctRevs = new Set(group.map((e) => e.sourceRevision));
    const distinctSeqs = new Set(group.map((e) => e.sourceSequence));
    const hasEqualSeqAcrossRevs = distinctRevs.size > 1 && distinctSeqs.size < distinctRevs.size;
    if (hasNullSeq || hasEqualSeqAcrossRevs) {
      ambiguous.push({
        subjectId: group[0]!.subjectId,
        field: group[0]!.field,
        observableAt: group[0]!.observableAt,
        eventIds: group.map((e) => e.id).sort(),
      });
    }
  }

  return { ordered, duplicateCount, ambiguous };
}

/**
 * Derives a baseline state at `targetAsOf` by reversing a COMPLETE, UNMASKED changelog
 * from `currentValues`. Runs once before simulating any removal.
 * If the changelog is incomplete or a continuity mismatch occurs, marks the affected
 * field as unknown rather than guessing.
 */
export function deriveBaselineFromChangelog(params: {
  currentValues: Record<string, Record<string, string | null>>;
  events: ReadonlyArray<EventRecord>;
  targetAsOf: string;
  changelogComplete: boolean;
  missingReasons?: string[];
  valueTypes?: Record<string, 'STRING' | 'DATE' | 'BOOLEAN'>;
}): BaselineDerivationResult {
  const { currentValues, events, targetAsOf, changelogComplete, missingReasons = [], valueTypes = {} } = params;
  const targetMs = Date.parse(targetAsOf);
  const { ordered } = normalizeAndOrderEvents(events);
  const afterEvents = ordered.filter((e) => Date.parse(e.observableAt) > targetMs).reverse();

  const values: Record<string, Record<string, BaselineFieldValue>> = {};
  for (const [subjId, fields] of Object.entries(currentValues)) {
    values[subjId] = {};
    for (const [field, val] of Object.entries(fields)) {
      const vt = valueTypes[field] ?? 'STRING';
      values[subjId]![field] = {
        value: changelogComplete ? normalizeValue(val, vt) : null,
        unknown: !changelogComplete,
        sourceOrigin: 'INDEPENDENT',
        reason: changelogComplete ? undefined : 'Changelog incomplete; starting value cannot be verified.',
      };
    }
  }

  const continuityErrors: string[] = [];
  if (!changelogComplete) {
    return {
      asOf: targetAsOf,
      values,
      complete: false,
      missingReasons: missingReasons.length > 0 ? [...missingReasons] : ['Incomplete changelog; baseline unverified.'],
      continuityErrors,
    };
  }

  for (const ev of afterEvents) {
    const vt = valueTypes[ev.field] ?? 'STRING';
    const subjMap = values[ev.subjectId] ?? {};
    values[ev.subjectId] = subjMap;
    const cur = subjMap[ev.field];
    const evNew = normalizeValue(ev.newValue, vt);
    const evOld = normalizeValue(ev.oldValue, vt);

    if (!cur) {
      subjMap[ev.field] = {
        value: evOld,
        unknown: false,
        sourceOrigin: 'INDEPENDENT',
      };
      continue;
    }
    if (cur.unknown) continue;

    if (cur.value !== evNew) {
      continuityErrors.push(
        `Continuity mismatch reversing ${ev.id} (${ev.subjectId}.${ev.field}): expected current ${String(cur.value)}, got event newValue ${String(evNew)}.`,
      );
      subjMap[ev.field] = {
        value: null,
        unknown: true,
        sourceOrigin: 'UNKNOWN',
        reason: 'Changelog continuity mismatch during baseline reversal.',
      };
      continue;
    }

    subjMap[ev.field] = {
      value: evOld,
      unknown: false,
      sourceOrigin: 'INDEPENDENT',
    };
  }

  const allMissing = [...missingReasons, ...continuityErrors];
  return {
    asOf: targetAsOf,
    values,
    complete: allMissing.length === 0,
    missingReasons: allMissing,
    continuityErrors,
  };
}

function validateReply(params: {
  response: TargetedResponse | undefined;
  period: PeriodWindow;
  scope: string;
  expectedRespondent: string | undefined;
  authorizedBackups: ReadonlySet<string>;
  subjects: PlanningModel['subjects'];
  recoveryGateIso?: string;
  /** Observable times (ms) of edits in this scope during the window, for reconfirmation checks. */
  scopeEventTimes?: number[];
}): { valid: boolean; acceptedSubjectIds: string[]; issue?: ReplyIssue } {
  const { response, period, scope, expectedRespondent, authorizedBackups, subjects } = params;
  if (!response) {
    return {
      valid: false,
      acceptedSubjectIds: [],
      issue: {
        periodKey: period.key,
        scope,
        code: 'REPLY_MISSING',
        message: `Required targeted reply for ${scope} (${period.key}) is missing.`,
        expectedRespondent,
      },
    };
  }
  if (response.kind === 'PENDING') {
    return {
      valid: false,
      acceptedSubjectIds: [],
      issue: {
        periodKey: period.key,
        scope,
        code: 'REPLY_PENDING',
        message: `Targeted reply for ${scope} (${period.key}) is still pending.`,
        expectedRespondent: response.expectedRespondent,
      },
    };
  }
  if (response.scope !== scope) {
    return {
      valid: false,
      acceptedSubjectIds: [],
      issue: {
        periodKey: period.key,
        scope,
        code: 'WRONG_SCOPE',
        message: `Reply ${response.id} is for scope ${response.scope}, not ${scope}.`,
        expectedRespondent,
        submittedBy: response.submittedBy,
      },
    };
  }
  if (
    expectedRespondent &&
    response.submittedBy &&
    response.submittedBy !== expectedRespondent &&
    !authorizedBackups.has(response.submittedBy)
  ) {
    return {
      valid: false,
      acceptedSubjectIds: [],
      issue: {
        periodKey: period.key,
        scope,
        code: 'WRONG_RESPONDENT',
        message: `Reply for ${scope} was submitted by ${response.submittedBy}, expected ${expectedRespondent}.`,
        expectedRespondent,
        submittedBy: response.submittedBy,
      },
    };
  }
  if (response.kind === 'CANNOT_VERIFY') {
    return {
      valid: false,
      acceptedSubjectIds: [],
      issue: {
        periodKey: period.key,
        scope,
        code: 'CANNOT_VERIFY',
        message: `Respondent reported "cannot verify" for ${scope} (${period.key}).`,
        expectedRespondent: response.expectedRespondent,
        submittedBy: response.submittedBy,
      },
    };
  }
  if (response.submittedAt) {
    const deadlineIso = params.recoveryGateIso ?? period.deliveryDeadline;
    if (Date.parse(response.submittedAt) > Date.parse(deadlineIso)) {
      return {
        valid: false,
        acceptedSubjectIds: [],
        issue: {
          periodKey: period.key,
          scope,
          code: 'LATE_REPLY',
          message: `Reply for ${scope} arrived at ${response.submittedAt}, after deadline ${deadlineIso}.`,
          expectedRespondent: response.expectedRespondent,
          submittedBy: response.submittedBy,
        },
      };
    }
  }
  if (response.confirmation === 'ITEM_DRAFT') {
    return {
      valid: false,
      acceptedSubjectIds: [],
      issue: {
        periodKey: period.key,
        scope,
        code: 'DRAFT_ONLY',
        message: `Only item-level answers exist for ${scope} (${period.key}); the owner has not confirmed the whole list yet.`,
        expectedRespondent: response.expectedRespondent,
        submittedBy: response.submittedBy,
      },
    };
  }
  // No client can certify observations after the moment it answered: coverage ends at submission.
  const effectiveCoverage =
    response.coveredThrough && response.submittedAt
      ? Math.min(Date.parse(response.coveredThrough), Date.parse(response.submittedAt))
      : response.coveredThrough
        ? Date.parse(response.coveredThrough)
        : response.submittedAt
          ? Date.parse(response.submittedAt)
          : NaN;
  const submittedEarly = Boolean(response.submittedAt) && Date.parse(response.submittedAt!) < Date.parse(period.cutoff);
  if (submittedEarly && Number.isFinite(effectiveCoverage) && effectiveCoverage < Date.parse(period.cutoff)) {
    const laterEdits = (params.scopeEventTimes ?? []).filter((t) => t > effectiveCoverage && t <= Date.parse(period.cutoff));
    return {
      valid: false,
      acceptedSubjectIds: [],
      issue: {
        periodKey: period.key,
        scope,
        code: laterEdits.length > 0 ? 'RECONFIRM_AFTER_EDIT' : 'PROVISIONAL_REPLY',
        message:
          laterEdits.length > 0
            ? `Reply for ${scope} covers only until ${new Date(effectiveCoverage).toISOString()}; ${laterEdits.length} relevant edit(s) arrived before cutoff ${period.cutoff}. Ask the owner to reconfirm.`
            : `Reply for ${scope} is provisional: it covers only until ${new Date(effectiveCoverage).toISOString()}, before cutoff ${period.cutoff}. Reconfirm after cutoff.`,
        expectedRespondent: response.expectedRespondent,
        submittedBy: response.submittedBy,
      },
    };
  }
  if (response.coveredThrough && Date.parse(response.coveredThrough) < Date.parse(period.cutoff)) {
    return {
      valid: false,
      acceptedSubjectIds: [],
      issue: {
        periodKey: period.key,
        scope,
        code: 'STALE_COVERAGE',
        message: `Reply for ${scope} only covers through ${response.coveredThrough}, before cutoff ${period.cutoff}.`,
        expectedRespondent: response.expectedRespondent,
        submittedBy: response.submittedBy,
      },
    };
  }
  if (response.sourceEvidenceAt && Date.parse(response.sourceEvidenceAt) > Date.parse(period.cutoff)) {
    return {
      valid: false,
      acceptedSubjectIds: [],
      issue: {
        periodKey: period.key,
        scope,
        code: 'BACKDATED_EVIDENCE',
        message: `Reply for ${scope} cites source evidence from ${response.sourceEvidenceAt}, after cutoff ${period.cutoff}.`,
        expectedRespondent: response.expectedRespondent,
        submittedBy: response.submittedBy,
      },
    };
  }

  if (response.kind === 'NONE') {
    return { valid: true, acceptedSubjectIds: [] };
  }

  // ITEMS: verify every referenced subject belongs to `scope`.
  const accepted: string[] = [];
  for (const sid of response.subjectIds) {
    const subj = subjects.get(sid);
    if (!subj || subj.scope !== scope) {
      return {
        valid: false,
        acceptedSubjectIds: [],
        issue: {
          periodKey: period.key,
          scope,
          code: 'INVALID_SUBJECT_SCOPE',
          message: `Reply for ${scope} referenced out-of-scope or unknown subject ${sid}.`,
          expectedRespondent: response.expectedRespondent,
          submittedBy: response.submittedBy,
        },
      };
    }
    accepted.push(sid);
  }
  return { valid: true, acceptedSubjectIds: [...new Set(accepted)].sort() };
}

/**
 * Replays historical windows after masking unsupported work and its dependent evidence.
 * Strictly isolated from any sealed evaluation reference.
 */
export function replay(
  plan: CandidatePlan,
  model: PlanningModel,
  baseline: BaselineState,
  events: ReadonlyArray<EventRecord>,
  responses: ReadonlyArray<TargetedResponse>,
  periods: ReadonlyArray<PeriodWindow>,
  options: ReplayOptions = {},
): ReplayResult {
  const enforceCloseRequirements = options.enforceCloseRequirements ?? false;
  const periodSpecMap = new Map<string, PeriodSpec>();
  for (const ps of options.periodSpecs ?? []) periodSpecMap.set(ps.key, ps);

  const valueTypeByField: Record<string, 'STRING' | 'DATE' | 'BOOLEAN'> = {};
  for (const ob of model.obligations) {
    valueTypeByField[ob.field] = ob.valueType;
  }

  // Deduplicate and order all events globally.
  const { ordered, ambiguous: globalAmbiguous } = normalizeAndOrderEvents(events);

  // Build mutable reconstructed state from baseline (respecting baseline source rules!).
  interface CellState {
    value: string | null;
    known: boolean;
    wasMasked: boolean;
    maskedEventCount: number;
  }
  const state = new Map<string, Map<string, CellState>>();
  const initialRetained = new Set(plan.retainedStepIds);

  const ensureSubjectMap = (subjectId: string): Map<string, CellState> => {
    let m = state.get(subjectId);
    if (!m) {
      m = new Map<string, CellState>();
      state.set(subjectId, m);
    }
    return m;
  };

  for (const [subjId, fields] of Object.entries(baseline.values)) {
    const m = ensureSubjectMap(subjId);
    for (const [field, bfv] of Object.entries(fields)) {
      const vt = valueTypeByField[field] ?? 'STRING';
      let known = !bfv.unknown;
      let val = known ? normalizeValue(bfv.value, vt) : null;
      let wasMasked = false;

      if (!model.hypothetical && bfv.sourceRuleId) {
        const rule = model.sourceRuleMap.get(bfv.sourceRuleId);
        if (rule) {
          if (rule.origin === 'REQUIRES_STEP') {
            const ok = rule.requiredStepIds.length > 0 && rule.requiredStepIds.every((sid) => initialRetained.has(sid));
            if (!ok) {
              known = false;
              val = null;
              wasMasked = true;
            }
          } else if (rule.origin === 'UNKNOWN') {
            known = false;
            val = null;
            wasMasked = true;
          }
        }
      } else if (!model.hypothetical && bfv.sourceOrigin === 'UNKNOWN') {
        known = false;
        val = null;
      }

      m.set(field, { value: val, known, wasMasked, maskedEventCount: 0 });
    }
  }

  // Index responses by (periodKey, scope).
  const responseByKey = new Map<string, TargetedResponse[]>();
  for (const r of responses) {
    const k = `${r.periodKey}\u0000${r.scope}`;
    const list = responseByKey.get(k) ?? [];
    list.push(r);
    responseByKey.set(k, list);
  }

  const sortedPeriods = [...periods].sort((a, b) => Date.parse(a.cutoff) - Date.parse(b.cutoff));
  const periodPredictions: PeriodPrediction[] = [];

  for (const period of sortedPeriods) {
    const activePlan = options.planByPeriod?.[period.key] ?? plan;
    const activeModel = options.modelByPeriod?.[period.key] ?? model;
    const retainedSet = new Set(activePlan.retainedStepIds);
    const spec = periodSpecMap.get(period.key);
    const population = spec?.frozenPopulation ?? [...activeModel.subjects.keys()].sort();
    const missingSubjectSet = new Set(spec?.missingSubjectIds ?? []);

    // Events strictly inside (previousCutoff, cutoff]. Reject backdated (observableAt > cutoff).
    const windowEvents = ordered.filter((e) => {
      if (!isInstantInWindow(e.observableAt, period)) return false;
      if (e.attestedAt && Date.parse(e.attestedAt) > Date.parse(period.deliveryDeadline)) return false;
      return true;
    });

    // Mask unsupported events BEFORE advancing state!
    const { supportedEvents, maskedEvents } = filterSupportedEvents({
      events: windowEvents,
      subjects: activeModel.subjects,
      sourceRules: activeModel.sourceRules,
      retainedStepIds: retainedSet,
      assumeAllIndependent: activeModel.hypothetical,
    });

    // Mark masked counters without leaking hidden values!
    for (const me of maskedEvents) {
      const sm = ensureSubjectMap(me.subjectId);
      const cell = sm.get(me.field) ?? { value: null, known: false, wasMasked: false, maskedEventCount: 0 };
      cell.wasMasked = true;
      cell.maskedEventCount += 1;
      sm.set(me.field, cell);
    }

    // Track changes during this window (reset at start of each window).
    const changedByField = new Map<string, Map<string, string[]>>(); // field -> subjectId -> eventIds
    const unresolvedTransitions: UnresolvedTransition[] = [];
    const windowAmbiguous = globalAmbiguous.filter((a) => isInstantInWindow(a.observableAt, period));

    for (const ev of supportedEvents) {
      const vt = valueTypeByField[ev.field] ?? 'STRING';
      const sm = ensureSubjectMap(ev.subjectId);
      const cell = sm.get(ev.field) ?? { value: null, known: false, wasMasked: false, maskedEventCount: 0 };
      const nextVal = normalizeValue(ev.newValue, vt);
      const ob = activeModel.obligations.find((o) => o.field === ev.field);
      const firstCounts = ob?.firstAssignmentCounts ?? false;
      const clearingCounts = ob?.clearingCounts ?? true;

      // Never use ev.oldValue to recover a previously masked value!
      const evOldNormalized = normalizeValue(ev.oldValue, vt);
      const conflictsWithSimulated =
        cell.wasMasked &&
        evOldNormalized !== null &&
        cell.known &&
        evOldNormalized !== cell.value;

      if (conflictsWithSimulated) {
        if (ev.isIndependentAbsoluteObservation) {
          // Accept current state only as an independent absolute observation; leave intermediate transition unresolved.
          cell.value = nextVal;
          cell.known = true;
          unresolvedTransitions.push({
            subjectId: ev.subjectId,
            field: ev.field,
            eventId: ev.id,
            reason: 'Prior value was masked; accepted independent absolute observation for current state without disclosing erased transition.',
          });
        } else {
          // Do NOT leak ev.oldValue; transition is unprovable and current state becomes unknown.
          cell.value = null;
          cell.known = false;
          unresolvedTransitions.push({
            subjectId: ev.subjectId,
            field: ev.field,
            eventId: ev.id,
            reason: 'Later event conflicts with simulated prior state after masking; transition left unresolved without refilling hidden oldValue.',
          });
        }
        sm.set(ev.field, cell);
        continue;
      }

      const prevKnown = cell.known;
      const prevVal = cell.value;
      cell.value = nextVal;
      cell.known = true;
      sm.set(ev.field, cell);

      // Determine whether this counts as a genuine change in window.
      let isQualifyingChange = false;
      if (prevKnown) {
        if (prevVal === null && nextVal !== null) {
          isQualifyingChange = firstCounts;
        } else if (prevVal !== null && nextVal === null) {
          isQualifyingChange = clearingCounts;
        } else if (prevVal !== nextVal) {
          isQualifyingChange = true;
        }
      } else {
        // Prior state was unknown (e.g. missing baseline). Do not invent a change from ev.oldValue.
        if (firstCounts && nextVal !== null) {
          isQualifyingChange = true;
        } else {
          unresolvedTransitions.push({
            subjectId: ev.subjectId,
            field: ev.field,
            eventId: ev.id,
            reason: 'Prior value was unknown; cannot verify whether event changed an existing value.',
          });
        }
      }

      if (isQualifyingChange) {
        const fmap = changedByField.get(ev.field) ?? new Map<string, string[]>();
        const list = fmap.get(ev.subjectId) ?? [];
        list.push(ev.id);
        fmap.set(ev.subjectId, list);
        changedByField.set(ev.field, fmap);
      }
    }

    // Evaluate static coverage for this period's close flag (optionally excluding close-only requirements in fixed-method replay).
    const evalIsClose = enforceCloseRequirements ? period.isClose : false;
    const periodCoverage = evaluateStaticCoverage({
      retainedStepIds: retainedSet,
      steps: activeModel.steps,
      routes: activeModel.routes,
      sourceRuleMap: activeModel.sourceRuleMap,
      requirements: activeModel.requirements,
      isClose: evalIsClose,
      assumeAllIndependent: activeModel.hypothetical,
      allowUnconfirmedRoutes: activeModel.allowUnconfirmedRoutes,
      localDate: period.localDate,
    });

    // Validate replies for scopes where the chosen witness route requires a targeted reply.
    // Section 6.3/7: A retained check or full pack can use its region's reply. A skipped region cannot.
    const requiredReplyScopes = new Set<string>(periodCoverage.replyRequiredScopes);
    const usableReplyScopes = new Set<string>(requiredReplyScopes);
    for (const facts of Object.values(periodCoverage.supportedFacts)) {
      for (const f of facts) {
        if (f.requiresReplyForScope) {
          usableReplyScopes.add(f.scope);
        }
      }
    }

    const replyIssues: ReplyIssue[] = [];
    // Validated replies keyed by scope and obligation ('*' = a reply not tied to one obligation).
    const validatedRepliesByScope = new Map<string, { responseId: string; subjectIds: Set<string>; valid: boolean }>();
    const replyObligations = activeModel.obligations.filter(
      (o) => o.acceptsTargetedReply && (!o.closeOnly || evalIsClose) && o.includeInListComparison,
    );

    for (const scope of usableReplyScopes) {
      const all = responseByKey.get(`${period.key}\u0000${scope}`) ?? [];
      const scopeDef = activeModel.scopes.find((s) => s.id === scope);
      const expectedResp = all[0]?.expectedRespondent ?? scopeDef?.ownerId;
      const backups = new Set<string>();
      for (const p of activeModel.participants.values()) {
        if (p.roles.includes('BACKUP') || (expectedResp && p.isBackupFor.includes(expectedResp))) {
          backups.add(p.actorId);
        }
      }
      const scopeEventTimes = windowEvents
        .filter((e) => activeModel.subjects.get(e.subjectId)?.scope === scope)
        .map((e) => Date.parse(e.observableAt));
      const obIds = replyObligations.length > 0 ? replyObligations.map((o) => o.id) : ['*'];
      for (const obId of obIds) {
        const candidates = all.filter((r) => !r.obligationId || r.obligationId === obId || obId === '*');
        // Latest whole-group confirmation wins; item drafts never complete the group.
        const confirmed = candidates.filter((r) => r.confirmation !== 'ITEM_DRAFT');
        const chosenResp = confirmed[confirmed.length - 1] ?? candidates[candidates.length - 1];
        const check = validateReply({
          response: chosenResp,
          period,
          scope,
          expectedRespondent: expectedResp,
          authorizedBackups: backups,
          subjects: activeModel.subjects,
          scopeEventTimes,
        });
        if (!check.valid && check.issue && (requiredReplyScopes.has(scope) || chosenResp !== undefined)) {
          replyIssues.push(obIds.length > 1 ? { ...check.issue, message: `${check.issue.message} (${obId})` } : check.issue);
        }
        if (check.valid && chosenResp) {
          validatedRepliesByScope.set(`${scope}\u0000${obId}`, {
            responseId: chosenResp.id,
            subjectIds: new Set(check.acceptedSubjectIds),
            valid: true,
          });
        }
      }
    }
    const replyFor = (scope: string, obId: string) =>
      validatedRepliesByScope.get(`${scope}\u0000${obId}`) ?? validatedRepliesByScope.get(`${scope}\u0000*`);

    // Build predicted sets per obligation.
    const predictedByObligation: Record<string, string[]> = {};
    const traces: PredictionTrace[] = [];

    // Helper: check whether the plan has an active history-delivery route conveying a field for a scope.
    const hasHistoryRouteForScope = (field: string, scope: string, factKeyPrefix: string): string | undefined => {
      const exactFacts = periodCoverage.supportedFacts[`${factKeyPrefix}:${scope}`] ?? [];
      const hist = exactFacts.find(
        (f) => f.evidenceClass === 'HISTORY_EVENT' || (f.conveysField === field && !f.requiresReplyForScope),
      );
      if (hist) return hist.routeId;
      // Also check if the plan retained a history route specifically for this field even when masked
      // (so independent events in that scope remain visible while dependent ones are masked — G02!).
      const route = activeModel.routes.find(
        (r) =>
          r.outputFactKey === `${factKeyPrefix}:${scope}` &&
          r.evidenceClass === 'HISTORY_EVENT' &&
          r.requiredStepIds.every((sid) => retainedSet.has(sid)),
      );
      return route?.id;
    };

    for (const ob of activeModel.obligations) {
      if (ob.closeOnly && !evalIsClose) continue;
      if (!ob.includeInListComparison) continue;
      const matched = new Set<string>();
      const fieldChanges = changedByField.get(ob.field);

      for (const subjectId of population) {
        if (missingSubjectSet.has(subjectId)) continue;
        const subj = activeModel.subjects.get(subjectId);
        if (!subj) continue;
        const cell = state.get(subjectId)?.get(ob.field);

        if (ob.kind === 'CURRENT_STATE_EQUALS') {
          const target = normalizeValue(ob.targetValue, ob.valueType);
          if (cell?.known && cell.value === target) {
            matched.add(subjectId);
            traces.push({
              subjectId,
              obligationId: ob.id,
              scope: subj.scope,
              source: 'CURRENT_STATE',
              eventIds: [],
              summary: `${ob.field} is ${target} at cutoff ${period.localDate}.`,
              disclosureLevel: 'SHARED_SUMMARY',
            });
          }
        } else if (ob.kind === 'CHANGED_IN_WINDOW') {
          // 1. Supported visible history events (only if plan uses a history route for this obligation/scope).
          const histRouteId = ob.requiresHistoryRoute
            ? hasHistoryRouteForScope(ob.field, subj.scope, ob.factKeyPrefix)
            : 'direct-history';
          const evIds = histRouteId ? fieldChanges?.get(subjectId) ?? [] : [];
          if (evIds.length > 0) {
            matched.add(subjectId);
            traces.push({
              subjectId,
              obligationId: ob.id,
              scope: subj.scope,
              source: 'HISTORY_EVENT',
              witnessRouteId: histRouteId,
              eventIds: [...evIds],
              summary: `Supported ${ob.field} edit in window (${evIds.length} event(s)).`,
              disclosureLevel: 'SHARED_SUMMARY',
            });
          }

          // 2. Targeted local reply (only if retained check/full route for this scope AND valid reply).
          if (ob.acceptsTargetedReply) {
            const replyInfo = replyFor(subj.scope, ob.id);
            if (replyInfo?.valid && replyInfo.subjectIds.has(subjectId)) {
              matched.add(subjectId);
              traces.push({
                subjectId,
                obligationId: ob.id,
                scope: subj.scope,
                source: 'TARGETED_REPLY',
                responseId: replyInfo.responseId,
                eventIds: [],
                summary: `Reported by scoped targeted reply for ${subj.scope}.`,
                disclosureLevel: 'SCOPE_ONLY',
              });
            }
          }
        } else if (ob.kind === 'UNCONFIRMED_FACT') {
          const target = normalizeValue(ob.targetValue, ob.valueType);
          const isConfirmedByState = cell?.known === true && cell.value === target;
          const replyInfo = ob.acceptsTargetedReply ? replyFor(subj.scope, ob.id) : undefined;
          // For UNCONFIRMED_FACT, if a subject has a retained confirmation route (e.g. reply/delivery confirmation)
          // and is NOT listed as unconfirmed in a valid reply, wait: if reply lists confirmed subjects vs unconfirmed:
          // We standardize: in UNCONFIRMED_FACT, a subject is confirmed iff its state equals targetValue OR a valid
          // reply/independent route explicitly lists it as confirmed (evidenceClass INDEPENDENT_CONFIRMATION),
          // OR if reply lists unconfirmed items.
          const confirmedByReply = replyInfo?.valid && replyInfo.subjectIds.has(subjectId);
          if (!isConfirmedByState && !confirmedByReply) {
            if (ob.treatUnknownAsFlagged || cell?.known) {
              matched.add(subjectId);
              traces.push({
                subjectId,
                obligationId: ob.id,
                scope: subj.scope,
                source: 'UNCONFIRMED_FACT',
                eventIds: [],
                summary: cell?.wasMasked
                  ? `Proof of ${ob.field}=${String(target)} was removed when dependent work was dropped.`
                  : `${ob.field} is not confirmed as ${String(target)}.`,
                disclosureLevel: 'SHARED_SUMMARY',
              });
            }
          }
        }
      }

      predictedByObligation[ob.id] = [...matched].sort();
    }

    const missingReasons: string[] = [];
    if (!baseline.complete) missingReasons.push(...baseline.missingReasons);
    if (spec && spec.completeness !== 'COMPLETE') {
      missingReasons.push(
        ...(spec.missingReasons.length > 0 ? spec.missingReasons : [`Period completeness is ${spec.completeness}.`]),
      );
    }
    if (spec && !spec.populationConfirmed) {
      missingReasons.push('Historical population is not frozen/confirmed; offer prospective parallel validation.');
    }
    if (missingSubjectSet.size > 0) {
      missingReasons.push(`${missingSubjectSet.size} item(s) missing or inaccessible in period ${period.key}.`);
    }

    const dataQualityIssues: string[] = [
      ...missingReasons,
      ...replyIssues.map((ri) => ri.message),
      ...unresolvedTransitions.map((ut) => `${ut.subjectId}.${ut.field}: ${ut.reason}`),
      ...windowAmbiguous.map((a) => `Indeterminate event ordering for ${a.subjectId}.${a.field} at ${a.observableAt}.`),
    ];

    const evidenceComplete =
      baseline.complete &&
      (spec ? spec.completeness === 'COMPLETE' && spec.populationConfirmed : true) &&
      missingSubjectSet.size === 0 &&
      replyIssues.length === 0 &&
      unresolvedTransitions.length === 0 &&
      windowAmbiguous.length === 0 &&
      !activeModel.hypothetical;

    const finalState: Record<string, ReconstructedSubjectState> = {};
    for (const subjectId of population) {
      const subj = activeModel.subjects.get(subjectId);
      if (!subj) continue;
      const fieldsObj: ReconstructedSubjectState['fields'] = {};
      const sm = state.get(subjectId);
      if (sm) {
        for (const [k, v] of sm.entries()) {
          fieldsObj[k] = {
            value: v.known ? v.value : null,
            known: v.known,
            wasMasked: v.wasMasked,
            maskedEventCount: v.maskedEventCount,
          };
        }
      }
      finalState[subjectId] = { subjectId, scope: subj.scope, fields: fieldsObj };
    }

    periodPredictions.push({
      periodKey: period.key,
      localDate: period.localDate,
      isClose: period.isClose,
      planKey: activePlan.planKey,
      planHash: activePlan.planHash,
      predictedByObligation,
      evidenceComplete,
      coverageSatisfied: periodCoverage.coverageSatisfied,
      hypothetical: activeModel.hypothetical,
      replyIssues,
      missingReasons,
      unresolvedTransitions,
      ambiguousOrdering: windowAmbiguous,
      maskedEvents,
      visibleEventIds: supportedEvents.map((e) => e.id).sort(),
      traces,
      finalState,
      coverage: periodCoverage,
      dataQualityIssues,
    });
  }

  const predictionDigest = digestCanonical({
    engineVersion: ENGINE_VERSION,
    planHash: plan.planHash,
    hypothetical: model.hypothetical,
    periods: periodPredictions.map((p) => ({
      periodKey: p.periodKey,
      predictedByObligation: p.predictedByObligation,
      evidenceComplete: p.evidenceComplete,
      coverageSatisfied: p.coverageSatisfied,
    })),
  });

  return {
    engineVersion: ENGINE_VERSION,
    planKey: plan.planKey,
    planHash: plan.planHash,
    periods: periodPredictions,
    predictionDigest,
    hypothetical: model.hypothetical,
    allEvidenceComplete: periodPredictions.every((p) => p.evidenceComplete),
    allCoverageSatisfied: periodPredictions.every((p) => p.coverageSatisfied),
  };
}
