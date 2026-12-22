import type { EffortEntry } from '@subtract/contracts';
import { currentEffort } from './worklog-ledger';
import {
  BreakEvenInputSchema,
  ConfirmBindingInputSchema,
  ConfirmSharedLinkInputSchema,
  DetectChangesInputSchema,
  ExitParallelInputSchema,
  FindPassageInputSchema,
  ImportWorklogsInputSchema,
  ListReplacementsInputSchema,
  ProposeReplacementInputSchema,
  RecordReplacementObservationInputSchema,
  StartReplacementInputSchema,
  MyWorkInputSchema,
  PreviewPurgeInputSchema,
  PreviewSourceInputSchema,
  PreviewWordingInputSchema,
  ProposeBindingInputSchema,
  ProposeSharedLinkInputSchema,
  RecheckBindingsInputSchema,
  ReportStillUseInputSchema,
  ResolveConcernInputSchema,
  RetentionInputSchema,
  RetirementInputSchema,
  SaveValidationPlanInputSchema,
  SuggestRoutinesInputSchema,
  type CommandResponse,
  type CommandResultMeta,
  type Concern,
  type ConfluenceBinding,
  type EnvironmentMode,
  type RoutineConfig,
  type TrialControlData,
  type TrialState,
} from '@subtract/contracts';
import {
  addDaysLocal,
  buildPeriodWindow,
  clusterRecurringWork,
  choose,
  compile,
  computeBreakEven,
  detectChanges,
  evaluateReplacement,
  findPassageMatches,
  isWithinLocalWorkingHours,
  prioritizeQuestions,
  previewWordingChange,
  proposeSourceReplacement,
  resolveOccurrenceDate,
  retirementReport,
  unionCost,
  price,
  type DetectedChange,
} from '@subtract/engine';
import { hasRole, requireCoordinator, requireParticipant } from './auth';
import { assertContextMatchesMode, assertNoSampleIdInLive, resolveEffectiveActor, type TrustedContext } from './context';
import { AppError, makeOpaqueId } from './errors';
import { digestCanonical } from './hashing';
import { scheduledWindow,upcoming,visiblePopulation } from './validation';
import { resolveAllInstructions } from './instructions';
import type { NotificationRow, ReplacementRecord, RoutineHeadRow, ServiceDependencies, SharedTaskRow, TrialStore } from './ports';
import { getPlanningSnapshot } from './snapshots';

/** Protected helpers of the core service exposed to command implementations. */
export interface ServiceKit {
  deps: ServiceDependencies;
  wrap<T>(ctx: TrustedContext, mode: EnvironmentMode, fn: (correlationId: string) => Promise<{ data: T; meta: CommandResultMeta }>): Promise<CommandResponse<T>>;
  parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } } }, raw: unknown): T;
  load(ctx: TrustedContext, mode: EnvironmentMode, reviewId: string, actorId: string): Promise<{ store: TrialStore; tenantKey: string; head: RoutineHeadRow; config: RoutineConfig; nowIso: string }>;
  resolveStore(ctx: TrustedContext, mode: EnvironmentMode): { store: TrialStore; tenantKey: string };
  now(ctx: TrustedContext, mode: EnvironmentMode): string;
  audit(store: TrialStore, tenantKey: string, routineId: string, revision: number, actorId: string, operation: string, scope: string, reason: string, result: 'OK' | 'DENIED' | 'CONFLICT' | 'ERROR' | 'UNCERTAIN', summary: string, correlationId: string, nowIso: string): Promise<void>;
  publish(p: { store: TrialStore; tenantKey: string; head: RoutineHeadRow; draft: RoutineConfig; actorId: string; nowIso: string; reason: string; correlationId: string; operation: string; expectedRevision: number; nextState?: TrialState; nextControl?: TrialControlData | null; changedScope?: string; summary?: string }): Promise<{ head: RoutineHeadRow; config: RoutineConfig }>;
  ensureSchema(mode: EnvironmentMode): Promise<boolean>;
}

function meta(revision: number, mode: EnvironmentMode, now: string, correlationId: string, nextActions: string[] = []): CommandResultMeta {
  return { revision, mode, evidenceStatus: 'COMPLETE', nextActions, correlationId, now, schemaReady: true };
}

const IN_FORCE: TrialState[] = ['ACTIVE', 'EVALUATING', 'STAGING', 'RECOVERING', 'REVIEWING_OUTCOME'];

function actorFor(ctx: TrustedContext, mode: EnvironmentMode, input: { sampleActorId?: string }): string {
  return resolveEffectiveActor(ctx, mode, input.sampleActorId);
}

function requireRevision(head: RoutineHeadRow, expected: number): void {
  if (head.revision !== expected) {
    throw new AppError('STALE_REVISION', `Review is at revision ${head.revision}, expected ${expected}. Reload before saving.`, { retryable: true, nextAction: 'Reload the latest review and reapply your edits.' });
  }
}

function planHashFor(config: RoutineConfig, fallback: string, nowIso: string): string {
  const win = buildPeriodWindow(nowIso.slice(0, 10), addDaysLocal(nowIso.slice(0, 10), -7), { zone: config.zone, cutoff: config.cutoff, delivery: config.delivery, closeRule: config.closeRule, explicitCloseDates: config.explicitCloseDates });
  const c = compile(config, win, { isClose: false });
  if (!c.ok) return fallback;
  const r = choose(c.model, { maxAlternatives: 1 });
  return r.chosenPlan?.planHash ?? r.baselinePlan.planHash;
}

/** Approvals for the pending cycle are invalid once the plan changes; an in-force cycle is never changed silently. */
function invalidatePendingApprovals(head: RoutineHeadRow, nextPlanHash: string, reason: string): { state: TrialState; control: TrialControlData | null } {
  const trial = head.controlData;
  if (trial && head.planHash !== nextPlanHash && (head.state === 'AWAITING_APPROVAL' || head.state === 'PARALLEL')) {
    return { state: 'NEEDS_REVIEW', control: { ...trial, instructionsValid: false, signatures: trial.signatures.map((s) => ({ ...s, signedAt: null, signedBy: null })), blockReasons: [...trial.blockReasons, reason] } };
  }
  return { state: head.state, control: trial };
}

/* ───────────────────────── §9 independent validation ───────────────────────── */

export function exitParallel(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(ExitParallelInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireCoordinator(config, actorId);
    requireRevision(head, input.expectedRevision);
    if (head.state !== 'PARALLEL' && head.state !== 'NEEDS_REVIEW' && head.state !== 'AWAITING_APPROVAL') {
      throw new AppError('INVALID_TRANSITION', `You can leave validation only before staging (status is ${head.state}).`, { retryable: false });
    }
    // Leaves parallel validation without restoring or re-proposing; runs, references and evidence stay on record.
    const trial = head.controlData;
    const closed = trial ? { ...trial, instructionsValid: false, disposition: 'REJECTED' as const, closedAt: nowIso, recoveryReason: input.reason } : null;
    const cas = await store.casUpdateHead({ installationId: tenantKey, routineId: config.id, expectedRevision: head.revision, expectedState: head.state, nextState: 'DRAFT', nextPlanHash: head.planHash, nextActiveCycleId: null, nextControlData: closed, nextExpiresAt: null, nextDueAt: null, updatedAt: nowIso });
    if (!cas.updated || !cas.current) throw new AppError('STALE_REVISION', 'Concurrent update detected.', { retryable: true });
    if (closed && trial) {
      await store.saveCycleRecord({ installationId: tenantKey, routineId: config.id, cycleKey: trial.cycleKey, revision: cas.current.revision, planHash: trial.planHash, disposition: 'REJECTED', controlData: closed, recordedAt: nowIso });
    }
    await kit.audit(store, tenantKey, config.id, cas.current.revision, actorId, 'EXIT_PARALLEL', 'validation', input.reason, 'OK', 'Left parallel validation; evidence retained.', cid, nowIso);
    return { data: { state: cas.current.state, revision: cas.current.revision }, meta: meta(cas.current.revision, input.mode, nowIso, cid, ['proposeTrial']) };
  });
}

export function saveValidationPlan(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(SaveValidationPlanInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireCoordinator(config, actorId);
    requireRevision(head, input.expectedRevision);
    if (IN_FORCE.includes(head.state)) throw new AppError('INVALID_TRANSITION', 'The test cannot be changed while a cycle is in force.', { retryable: false });
    const overlap = input.plan.heldOutPeriodKeys.filter((k) => input.plan.expectedPeriodKeys.includes(k));
    if (overlap.length > 0) throw new AppError('VALIDATION_ERROR', 'A held-out exception period cannot also be an expected tuning period.', { retryable: false });
    const plan = {
      ...input.plan,
      manualAlternative: input.plan.manualAlternative ? { ...input.plan.manualAlternative, recordedBy: actorId, recordedAt: nowIso } : undefined,
      recordedBy: actorId,
      recordedAt: nowIso,
    };
    const published = await kit.publish({ store, tenantKey, head, draft: { ...config, validationPlan: plan }, actorId, nowIso, reason: 'Agreed the independent validation test', correlationId: cid, operation: 'SAVE_VALIDATION_PLAN', expectedRevision: input.expectedRevision, changedScope: 'validation' });
    return { data: { revision: published.head.revision, plan }, meta: meta(published.head.revision, input.mode, nowIso, cid, ['rehearse']) };
  });
}

/* ───────────────────────── §12 Confluence flagship ───────────────────────── */

function bindingOwners(config: RoutineConfig, b: ConfluenceBinding): string[] {
  const owners = new Set<string>();
  if (b.ownerActorId) owners.add(b.ownerActorId);
  for (const rid of b.requirementIds) {
    const r = config.requirements.find((x) => x.id === rid);
    const o = r?.ownerActorId ?? r?.recipientActorId;
    if (o) owners.add(o);
  }
  if (owners.size === 0) owners.add(config.coordinatorId);
  return [...owners].sort();
}

export function findPassage(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(FindPassageInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    if (input.mode === 'LIVE' && !ctx.capabilities.confluenceConnected) throw new AppError('CONFLUENCE_UNAVAILABLE', 'Confluence is not connected to this installation.', { retryable: false });
    const page = await kit.deps.pageSource.getPage({ actorId, pageId: input.pageId });
    if (!page || page.restricted) throw new AppError('ACCESS_REQUIRED', 'This page is inaccessible or restricted.', { retryable: false });
    const matches = findPassageMatches(page.visibleText, input.selectedText);
    return {
      data: { pageId: page.id, pageTitle: page.title, pageVersion: page.version, matches: matches.map(({ occurrenceIndex, before, match, after }) => ({ occurrenceIndex, before, match, after })) },
      meta: meta(0, input.mode, nowIso, cid, ['bindConfluenceSelection']),
    };
  });
}

export function proposeBinding(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(ProposeBindingInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    const me = requireParticipant(config, actorId);
    if (!hasRole(me, 'COORDINATOR', 'RECIPIENT', 'FINANCE')) throw new AppError('ACCESS_REQUIRED', 'Only a coordinator or recipient can link a passage to requirements.', { retryable: false });
    requireRevision(head, input.expectedRevision);
    const binding = config.confluenceBindings.find((b) => b.id === input.bindingId);
    if (!binding) throw new AppError('NOT_FOUND', 'Passage not found in this review.', { retryable: false });
    const ids = [...new Set(input.requirementIds)];
    for (const id of ids) if (!config.requirements.some((r) => r.id === id)) throw new AppError('NOT_FOUND', 'A selected requirement does not exist in this review.', { retryable: false });
    const created: RoutineConfig['requirements'] = [];
    for (const g of input.createForGroups) {
      const scope = config.scopes.find((s) => s.id === g);
      const route = config.routes.find((r) => r.scope === g && r.evidenceClass === 'FULL_PACK' && r.outputFactKey.startsWith('full-pack:'));
      if (!scope || !route) throw new AppError('VALIDATION_ERROR', 'That group has no full-detail output that could satisfy this passage.', { retryable: false });
      created.push({
        id: `req-${binding.id}-${g}`.slice(0, 190), label: `${scope.label}: full detail for “${binding.selectedText}”`.slice(0, 200), recipientRole: 'FINANCE', recipientActorId: input.ownerActorId ?? actorId, ownerActorId: input.ownerActorId ?? actorId,
        audience: route.allowedAudiences[0] ?? 'close', use: `Required by ${binding.pageTitle}.`.slice(0, 500), scope: g, predicate: 'full-pack', requiredFactKey: route.outputFactKey, cadence: 'WEEKLY', closeOnly: false, ordinaryOnly: false,
        requiredEvidenceClasses: ['FULL_PACK'], hardControl: true, permittedAudiences: route.allowedAudiences, confirmed: false, sourceRef: binding.id, active: false,
      });
    }
    const all = [...ids, ...created.map((c) => c.id)];
    if (all.length === 0) throw new AppError('VALIDATION_ERROR', 'Choose the specific requirement(s) this passage governs, or create one for the affected groups.', { retryable: false, nextAction: 'Nothing is selected by category.' });
    const next: ConfluenceBinding = {
      ...binding,
      requirementIds: all,
      requirementId: all[0],
      schedule: input.schedule,
      effectiveFrom: input.effectiveFrom,
      ownerActorId: input.ownerActorId ?? binding.ownerActorId,
      status: 'PROPOSED',
      confirmedBy: undefined,
      confirmedAt: undefined,
      needsReconfirmation: false,
      history: [...binding.history, { at: nowIso, actorId, action: 'PROPOSED', pageVersion: binding.pageVersion, note: `${all.length} requirement(s) linked` }],
    };
    const draft = { ...config, requirements: [...config.requirements, ...created], confluenceBindings: config.confluenceBindings.map((b) => (b.id === binding.id ? next : b)) };
    const published = await kit.publish({ store, tenantKey, head, draft, actorId, nowIso, reason: `Linked passage to ${all.length} requirement(s)`, correlationId: cid, operation: 'PROPOSE_BINDING', expectedRevision: input.expectedRevision, changedScope: 'requirement' });
    const owners = bindingOwners(published.config, next);
    return { data: { binding: next, owners, revision: published.head.revision }, meta: meta(published.head.revision, input.mode, nowIso, cid, ['confirmBinding']) };
  });
}

export interface ConfirmBindingResult {
  binding: ConfluenceBinding;
  revision: number;
  applied: boolean;
  waitingFor?: string[];
  state?: TrialState;
}

export function confirmBinding(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap<ConfirmBindingResult>(ctx, mode, async (cid) => {
    const input = kit.parse(ConfirmBindingInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    requireRevision(head, input.expectedRevision);
    const binding = config.confluenceBindings.find((b) => b.id === input.bindingId);
    if (!binding) throw new AppError('NOT_FOUND', 'Passage not found in this review.', { retryable: false });
    const owners = bindingOwners(config, binding);
    // Only the accountable owner confirms. A coordinator may propose, but cannot impersonate the owner.
    if (!owners.includes(actorId)) {
      throw new AppError('ACCESS_REQUIRED', 'Only the accountable owner of this request can confirm or dismiss it.', { retryable: false, nextAction: `Ask ${owners.length} accountable owner(s) to confirm.` });
    }
    if (input.decision === 'DISMISS') {
      const next: ConfluenceBinding = { ...binding, status: 'DISMISSED', history: [...binding.history, { at: nowIso, actorId, action: 'DISMISSED', pageVersion: binding.pageVersion, note: input.note }] };
      const published = await kit.publish({ store, tenantKey, head, draft: { ...config, confluenceBindings: config.confluenceBindings.map((b) => (b.id === binding.id ? next : b)) }, actorId, nowIso, reason: 'Dismissed linked passage', correlationId: cid, operation: 'DISMISS_BINDING', expectedRevision: input.expectedRevision, changedScope: 'requirement' });
      return { data: { binding: next, revision: published.head.revision, applied: false }, meta: meta(published.head.revision, input.mode, nowIso, cid) };
    }
    if (binding.status !== 'PROPOSED' && binding.status !== 'NEEDS_REVIEW') {
      throw new AppError('INVALID_TRANSITION', 'There is nothing to confirm for this passage.', { retryable: false });
    }
    if (binding.requirementIds.length === 0 || !binding.schedule) {
      throw new AppError('VALIDATION_ERROR', 'Link the passage to specific requirements and state its schedule first.', { retryable: false });
    }
    // Recheck current access, version and fingerprint before accepting.
    const confluenceOn = input.mode === 'SAMPLE' || ctx.capabilities.confluenceConnected;
    if(!confluenceOn) throw new AppError('CONFLUENCE_UNAVAILABLE','Reconnect Confluence and verify this passage.',{retryable:false});
    if (confluenceOn) {
      const page = await kit.deps.pageSource.getPage({ actorId, pageId: binding.pageId });
      if (!page || page.restricted) throw new AppError('ACCESS_REQUIRED', 'The page is no longer accessible to you.', { retryable: false });
      if (page.version !== binding.pageVersion || !page.visibleText.includes(binding.selectedText)) {
        const flagged: ConfluenceBinding = { ...binding, status: 'NEEDS_REVIEW', needsReconfirmation: true, history: [...binding.history, { at: nowIso, actorId: 'system:recheck', action: 'REOPENED', pageVersion: page.version, note: 'The page changed; review the passage again.' }] };
        await kit.publish({ store, tenantKey, head, draft: { ...config, confluenceBindings: config.confluenceBindings.map((b) => (b.id === binding.id ? flagged : b)) }, actorId, nowIso, reason: 'Passage changed before confirmation', correlationId: cid, operation: 'REOPEN_BINDING', expectedRevision: input.expectedRevision, changedScope: 'requirement' });
        throw new AppError('CONFLICT', 'The page changed since the passage was linked. Review it again before confirming.', { retryable: false, nextAction: 'Select the passage again.' });
      }
      const occurrences = findPassageMatches(page.visibleText, binding.selectedText);
      if (!occurrences.some((o) => o.occurrenceIndex === binding.occurrenceIndex)) {
        throw new AppError('CONFLICT', 'The passage is ambiguous on the current page.', { retryable: false });
      }
    }
    if (IN_FORCE.includes(head.state)) {
      throw new AppError('APPROVAL_BLOCKED', 'A change is in force for this cycle. Confirm after it ends so the active instruction is not altered silently.', { retryable: false, nextAction: 'Restore the cycle or wait until it closes.' });
    }
    const confirmedBy = [...new Set([...binding.history.slice(binding.history.map(h=>h.action).lastIndexOf('PROPOSED')+1).filter((h) => h.action === 'OWNER_CONFIRMED').map((h) => h.actorId), actorId])];
    const remaining = owners.filter((o) => !confirmedBy.includes(o));
    const history = [...binding.history, { at: nowIso, actorId, action: 'OWNER_CONFIRMED', pageVersion: binding.pageVersion, note: input.note }];
    if (remaining.length > 0) {
      const partial: ConfluenceBinding = { ...binding, history };
      const published = await kit.publish({ store, tenantKey, head, draft: { ...config, confluenceBindings: config.confluenceBindings.map((b) => (b.id === binding.id ? partial : b)) }, actorId, nowIso, reason: 'Owner confirmed (waiting for others)', correlationId: cid, operation: 'CONFIRM_BINDING', expectedRevision: input.expectedRevision, changedScope: 'requirement' });
      return { data: { binding: partial, revision: published.head.revision, applied: false, waitingFor: remaining }, meta: meta(published.head.revision, input.mode, nowIso, cid) };
    }
    const targets = new Set(binding.requirementIds);
    const confirmed: ConfluenceBinding = { ...binding, status: 'CONFIRMED', needsReconfirmation: false, confirmedBy: actorId, confirmedAt: nowIso, agreementVersion: binding.agreementVersion + 1, history };
    const sched = binding.schedule;
    const cadence = sched.kind === 'CLOSE_ONLY' ? ('MONTHLY_CLOSE' as const) : sched.kind === 'BIWEEKLY' ? ('BIWEEKLY' as const) : sched.kind === 'EXPLICIT_DATES' ? ('AD_HOC' as const) : ('WEEKLY' as const);
    const draft: RoutineConfig = {
      ...config,
      confluenceBindings: config.confluenceBindings.map((b) => (b.id === binding.id ? confirmed : b)),
      requirements: config.requirements.map((r) => (targets.has(r.id) ? { ...r, schedule: sched, cadence, closeOnly: sched.kind === 'CLOSE_ONLY', ordinaryOnly: sched.kind === 'ORDINARY_ONLY', active: true, confirmed: true, confirmedBy: actorId, confirmedAt: nowIso, sourceRef: r.sourceRef ?? binding.id } : r)),
    };
    const nextHash = planHashFor(draft, head.planHash, nowIso);
    const inv = invalidatePendingApprovals(head, nextHash, 'A linked document agreement changed; approvals for affected work are invalid.');
    const published = await kit.publish({ store, tenantKey, head, draft, actorId, nowIso, reason: `Confirmed agreement v${confirmed.agreementVersion}`, correlationId: cid, operation: 'CONFIRM_BINDING', expectedRevision: input.expectedRevision, nextState: inv.state, nextControl: inv.control, changedScope: 'requirement', summary: `Agreement v${confirmed.agreementVersion} confirmed by the accountable owner.` });
    return { data: { binding: confirmed, revision: published.head.revision, applied: true, state: published.head.state }, meta: meta(published.head.revision, input.mode, nowIso, cid) };
  });
}

export function previewWording(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(PreviewWordingInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    let ids = input.requirementIds ?? [];
    let partial = false;
    if (input.bindingId) {
      const b = config.confluenceBindings.find((x) => x.id === input.bindingId);
      if (!b) throw new AppError('NOT_FOUND', 'Passage not found in this review.', { retryable: false });
      ids = b.requirementIds.length ? b.requirementIds : b.requirementId ? [b.requirementId] : [];
      partial = config.discoveryLinks.some((l) => l.status === 'INACCESSIBLE');
    }
    const start = resolveOccurrenceDate(input.startDate, config.dayOfWeek);
    const preview = previewWordingChange({ config, requirementIds: ids, to: input.to, startDate: start, count: input.count, partialDiscovery: partial, mode: input.changeMode });
    return { data: { status: 'clarification' in preview ? 'NEEDS_CLARIFICATION' : 'OK', preview: 'clarification' in preview ? null : preview, clarification: 'clarification' in preview ? preview.clarification : null }, meta: meta(0, input.mode, nowIso, cid) };
  });
}

export function recheckBindings(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(RecheckBindingsInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    const flagged: string[] = [];
    const bindings: ConfluenceBinding[] = [];
    for (const b of config.confluenceBindings) {
      if (b.status !== 'CONFIRMED' && b.status !== 'PROPOSED') { bindings.push(b); continue; }
      const page = await kit.deps.pageSource.getPage({ actorId, pageId: b.pageId }).catch(() => null);
      const ok = Boolean(page && !page.restricted && page.version === b.pageVersion && page.visibleText.includes(b.selectedText));
      if (ok) { bindings.push(b); continue; }
      flagged.push(b.id);
      bindings.push({ ...b, status: 'NEEDS_REVIEW', needsReconfirmation: true, history: [...b.history, { at: nowIso, actorId: 'system:recheck', action: 'REOPENED', pageVersion: page?.version, note: page ? 'The passage changed.' : 'The page is no longer readable.' }] });
    }
    if (flagged.length === 0) return { data: { flagged: [], revision: head.revision }, meta: meta(head.revision, input.mode, nowIso, cid) };
    // Affected requirements are marked for reconfirmation; unrelated decisions are preserved. An in-force cycle is untouched.
    const affected = new Set(bindings.filter((b) => flagged.includes(b.id)).flatMap((b) => b.requirementIds));
    const draft: RoutineConfig = { ...config, confluenceBindings: bindings, requirements: config.requirements.map((r) => (affected.has(r.id) ? { ...r, confirmed: false } : r)) };
    const inv = invalidatePendingApprovals(head, `${head.planHash}:recheck`, 'A linked passage changed; approvals for affected work are invalid.');
    const published = await kit.publish({ store, tenantKey, head, draft, actorId, nowIso, reason: 'A linked passage changed or became unreadable', correlationId: cid, operation: 'RECHECK_BINDINGS', expectedRevision: head.revision, nextState: inv.state, nextControl: inv.control, changedScope: 'requirement' });
    return { data: { flagged, revision: published.head.revision }, meta: meta(published.head.revision, input.mode, nowIso, cid) };
  });
}

/* ───────────────────────── §13 shared work ───────────────────────── */

async function loadLiveCandidateConfig(kit: ServiceKit, ctx: TrustedContext, mode: EnvironmentMode, routineId: string, actorId: string): Promise<RoutineConfig | null> {
  const { store, tenantKey } = kit.resolveStore(ctx, mode);
  const head = await store.getHead(tenantKey, routineId);
  if (!head) return null;
  const v = await store.getVersion(tenantKey, routineId, head.activeConfigVersion);
  if (!v || !v.config.participants.some((p) => p.actorId === actorId)) return null; // unauthorized => invisible
  try {return (await kit.load(ctx,mode,routineId,actorId)).config;} catch {return null;}
}

export function proposeSharedLink(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(ProposeSharedLinkInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireCoordinator(config, actorId);
    const mine = config.steps.find((s) => s.id === input.stepId);
    const other = await loadLiveCandidateConfig(kit, ctx, input.mode, input.withRoutineId, actorId);
    const theirs = other?.steps.find((s) => s.id === input.withStepId);
    if (!mine || !other || !theirs) throw new AppError('NOT_FOUND', 'One of the tasks could not be found, or you are not a participant in both reviews.', { retryable: false });
    // Equivalent titles prove nothing: the link is only a suggestion until each owner confirms identity.
    const taskKey = `shared-${digestCanonical([config.id, mine.id, other.id, theirs.id].sort()).slice(0, 16)}`;
    const base = { taskKey, status: 'SUGGESTED' as const, confirmedBy: null, updatedAt: nowIso };
    await store.saveSharedTask(tenantKey, { ...base, routineId: config.id, stepId: mine.id, ownerActorId: mine.owner, label: mine.label });
    await store.saveSharedTask(tenantKey, { ...base, routineId: other.id, stepId: theirs.id, ownerActorId: theirs.owner, label: theirs.label });
    return { data: { taskKey, mustConfirm: [mine.owner, theirs.owner] }, meta: meta(0, input.mode, nowIso, cid, ['confirmSharedLink']) };
  });
}

export function confirmSharedLink(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(ConfirmSharedLinkInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    const rows = (await store.listSharedTasks(tenantKey)).filter((r) => r.taskKey === input.taskKey && (r.kind ?? 'SHARED') === 'SHARED');
    const mine = rows.find((r) => r.routineId === config.id && r.stepId === input.stepId);
    if (!mine) throw new AppError('NOT_FOUND', 'Shared task not found.', { retryable: false });
    if (mine.ownerActorId !== actorId) throw new AppError('ACCESS_REQUIRED', 'Only the owner of this task can confirm that it is the same work.', { retryable: false });
    await store.saveSharedTask(tenantKey, { ...mine, status: input.decision === 'CONFIRM' ? 'CONFIRMED' : 'DISMISSED', confirmedBy: actorId, updatedAt: nowIso });
    const after = (await store.listSharedTasks(tenantKey)).filter((r) => r.taskKey === input.taskKey && (r.kind ?? 'SHARED') === 'SHARED');
    const live = after.length >= 2 && after.every((r) => r.status === 'CONFIRMED');
    return { data: { taskKey: input.taskKey, confirmedByAll: live, pending: after.filter((r) => r.status !== 'CONFIRMED').map((r) => r.ownerActorId) }, meta: meta(0, input.mode, nowIso, cid) };
  });
}

export function listSharedTasks(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(MyWorkInputSchema, raw ?? {});
    await kit.ensureSchema(input.mode);
    const actorId = actorFor(ctx, input.mode, input as { sampleActorId?: string });
    const { store, tenantKey } = kit.resolveStore(ctx, input.mode);
    const rows = (await store.listSharedTasks(tenantKey)).filter((r) => (r.kind ?? 'SHARED') === 'SHARED');
    const visible: Array<SharedTaskRow & { restricted: boolean }> = [];
    for (const r of rows) {
      const cfg = await loadLiveCandidateConfig(kit, ctx, input.mode, r.routineId, actorId);
      // A routine the caller cannot see is a safe block: no title, owner or step is revealed.
      if(cfg) visible.push({...r,restricted:false});
    }
    return { data: { tasks: visible }, meta: meta(0, input.mode, kit.now(ctx, input.mode), cid) };
  });
}

export function getRetirementReport(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(RetirementInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    const date = resolveOccurrenceDate(input.startDate ?? nowIso.slice(0, 10), config.dayOfWeek);
    const period = buildPeriodWindow(date, addDaysLocal(date, -7), { zone: config.zone, cutoff: config.cutoff, delivery: config.delivery, closeRule: config.closeRule,explicitCloseDates:config.explicitCloseDates });
    const report = retirementReport(config, period, input.stepId);
    if (!report) throw new AppError('NOT_FOUND', 'Step not found.', { retryable: false });
    // Other routines sharing this task: show only what the caller may see; restricted ones are a safe block.
    const rows = (await store.listSharedTasks(tenantKey)).filter((r) => (r.kind ?? 'SHARED') === 'SHARED');
    const keys = rows.filter((r) => r.routineId === config.id && r.stepId === input.stepId).map((r) => r.taskKey);
    const others: Array<{ restricted: boolean; routineTitle?: string; feasible?: boolean; savingsMinutes?: number; blocker?: string | null }> = [];
    let acrossFeasible = report.feasible;
    let total = report.savingsMinutes;
    const step=config.steps.find(s=>s.id===input.stepId)!;
    const counted=new Set([config.id]);
    for (const key of keys) {
      const pair=rows.filter(r=>r.taskKey===key);
      if(pair.length!==2 || pair.some(r=>r.status!=='CONFIRMED'||r.confirmedBy!==r.ownerActorId)) acrossFeasible=false;
      for (const r of rows.filter((x) => x.taskKey === key && x.routineId !== config.id)) {
        const oc = await loadLiveCandidateConfig(kit, ctx, input.mode, r.routineId, actorId);
        if (!oc) { others.push({ restricted: true }); acrossFeasible = false; continue; }
        const st=oc.steps.find(s=>s.id===r.stepId);
        if(!st || st.owner!==r.ownerActorId || st.minutes!==step.minutes || st.isCurrent!==step.isCurrent || oc.zone!==config.zone || oc.dayOfWeek!==config.dayOfWeek || oc.cutoff!==config.cutoff || oc.delivery!==config.delivery){
          others.push({restricted:true}); acrossFeasible=false;continue;
        }
        if(counted.has(oc.id)) continue;
        counted.add(oc.id);
        const rep=retirementReport(oc,buildPeriodWindow(date,addDaysLocal(date,-7),oc),st.id);
        if (!rep) { others.push({ restricted: true }); acrossFeasible = false; continue; }
        others.push({ restricted: false, routineTitle: oc.title, feasible: rep.feasible, savingsMinutes: rep.savingsMinutes, blocker: rep.nextBlocker?.label ?? null });
        acrossFeasible = acrossFeasible && rep.feasible;
        total += rep.savingsMinutes-(step.isCurrent?step.minutes:0);
      }
    }
    return {
      data: { report, sharedWith: others, canRetireEverywhere: acrossFeasible && keys.length > 0, totalSavingsMinutes: keys.length ? (acrossFeasible?total:null) : report.savingsMinutes, note: keys.length ? 'A local decision cannot retire another team’s input; every affected routine needs a compatible, current approval and recovery.' : 'This task is not linked to another routine.' },
      meta: meta(0, input.mode, nowIso, cid),
    };
  });
}

export async function sharedUnionPreview(kit: ServiceKit, ctx: TrustedContext, actorId: string, mode: EnvironmentMode, nowIso: string) {
  const { store, tenantKey } = kit.resolveStore(ctx, mode);
  const baseSharedRows = (await store.listSharedTasks(tenantKey)).filter((r) => r.status === 'CONFIRMED' && (r.kind ?? 'SHARED') === 'SHARED');
  const sharedByTask = new Map<string, Array<{ routineId: string; stepId: string }>>();
  for (const r of baseSharedRows) {
    sharedByTask.set(r.taskKey, [...(sharedByTask.get(r.taskKey) ?? []), { routineId: r.routineId, stepId: r.stepId }]);
  }
  const visibleRoutines = new Map<string, RoutineConfig>();
  for (const r of baseSharedRows) {
    if (visibleRoutines.has(r.routineId)) continue;
    const c = await loadLiveCandidateConfig(kit, ctx, mode, r.routineId, actorId);
    if (c) visibleRoutines.set(r.routineId, c);
  }
  const plans: Array<{ config: RoutineConfig; plan: NonNullable<ReturnType<typeof choose>['chosenPlan']> }> = [];
  for (const c of visibleRoutines.values()) {
    const date = upcoming(c, nowIso).localDate;
    const period = buildPeriodWindow(date, addDaysLocal(date, -7), {
      zone: c.zone,
      cutoff: c.cutoff,
      delivery: c.delivery,
      dayOfWeek: c.dayOfWeek,
      closeRule: c.closeRule,
      explicitCloseDates: c.explicitCloseDates,
    });
    const m = compile(c, period);
    const p = m.ok ? choose(m.model, { maxAlternatives: 1 }).chosenPlan : null;
    if (p) plans.push({ config: c, plan: p });
  }
  return unionCost(plans, [...sharedByTask.entries()].map(([taskKey, occurrences]) => ({ taskKey, occurrences })));
}

/* ───────────────────────── §14 follow-up, My work ───────────────────────── */

export interface WorkItem {
  id: string;
  routineId: string;
  routineTitle: string;
  kind: 'QUESTION' | 'SIGN' | 'CHECK' | 'ACKNOWLEDGE' | 'FOLLOW_UP' | 'RECOVERY' | 'CONCERN' | 'CHANGE' | 'RECONCILE' | 'RESUME';
  title: string;
  why: string;
  dueAt: string | null;
  urgency: 'URGENT' | 'ROUTINE';
  scope?: string;
  destination: 'decisions' | 'trials' | 'work';
}

export function getMyWork(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(MyWorkInputSchema, raw ?? {});
    await kit.ensureSchema(input.mode);
    assertContextMatchesMode(ctx, input.mode);
    const actorId = actorFor(ctx, input.mode, input as { sampleActorId?: string });
    const { store, tenantKey } = kit.resolveStore(ctx, input.mode);
    const nowIso = kit.now(ctx, input.mode);
    const items: WorkItem[] = [];
    const visible=new Map<string,RoutineConfig>();
    for (const head of await store.listHeads(tenantKey)) {
      if (head.environment !== input.mode) continue;
      if (await store.getArchive(tenantKey, head.routineId)) continue;
      const v = await store.getVersion(tenantKey, head.routineId, head.activeConfigVersion);
      if (!v) continue;
      const cfg = v.config;
      const me = cfg.participants.find((p) => p.actorId === actorId);
      if (!me || (input.mode==='LIVE' && (me.roles.includes('EVALUATOR') || !await visiblePopulation(kit.deps.workSource,cfg,actorId)))) continue;
      if (input.mode === 'LIVE' && cfg.anchor && cfg.anchor.kind !== 'SAMPLE') {
        const ok = await kit.deps.workSource.canAccessAnchor({ actorId, kind: cfg.anchor.kind, id: cfg.anchor.id }).catch(() => false);
        if (!ok) continue; // revoked source access: nothing from this routine is listed
      }
      const t = head.controlData;
      visible.set(cfg.id,cfg);
      const base = { routineId: cfg.id, routineTitle: cfg.title };
      const isCoord = hasRole(me, 'COORDINATOR') || cfg.coordinatorId === actorId;

      // Questions the actor owns, ordered by value.
      const win=upcoming(cfg,nowIso);
      for (const q of prioritizeQuestions(cfg, win)) {
        if (q.ownerActorId !== actorId || !(q.mandatory || q.changesRequiredAction)) continue;
        items.push({ ...base, id: `q:${cfg.id}:${q.questionId}`, kind: 'QUESTION', title: q.prompt, why: q.explanation, dueAt: null, urgency: 'ROUTINE', scope: q.scope, destination: 'decisions' });
      }
      if (t) {
        if (head.state === 'AWAITING_APPROVAL') {
          for (const s of t.signatures.filter((x) => x.requiredActorId === actorId && !x.signedAt)) {
            items.push({ ...base, id: `sign:${cfg.id}:${t.cycleKey}:${s.role}:${s.scope ?? '*'}`, kind: 'SIGN', title: `Approve ${s.scope ? `${cfg.scopes.find((x) => x.id === s.scope)?.label ?? s.scope} ` : ''}change for ${t.cycleKey}`, why: 'The change takes effect for one cycle only after every required person approves.', dueAt: t.latestFallbackStart, urgency: 'ROUTINE', scope: s.scope, destination: 'trials' });
          }
        }
        if (head.state === 'ACTIVE' || head.state === 'EVALUATING') {
          const responses = (await store.listResponses(tenantKey, cfg.id, t.cycleKey)).filter((r) => !r.submittedAt || Date.parse(r.submittedAt) <= Date.parse(nowIso));
          for (const sc of cfg.scopes.filter((x) => x.ownerId === actorId && t.modeByScope[x.id] === 'CHECK')) {
            const mine = responses.filter((r) => r.scope === sc.id && r.confirmation !== 'ITEM_DRAFT').sort((a, b) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? ''));
            const last = mine[mine.length - 1];
            const answered = Boolean(last && last.kind !== 'PENDING' && last.kind !== 'CANNOT_VERIFY' && Date.parse(last.coveredThrough ?? '') >= Date.parse(t.periodWindow.cutoff));
            if (!answered) items.push({ ...base, id: `check:${cfg.id}:${t.cycleKey}:${sc.id}`, kind: 'CHECK', title: `Confirm which ${sc.label} cases changed`, why: 'Your answer replaces the full pack for this cycle. If it is missing at the gate your group goes back to the full work.', dueAt: t.checkGateAt, urgency: Date.parse(t.checkGateAt) - Date.parse(nowIso) < 3_600_000 ? 'URGENT' : 'ROUTINE', scope: sc.id, destination: 'work' });
          }
        }
        for (const a of t.instructionAcks.filter((x) => x.actorId === actorId)) {
          if (!a.acknowledgedAt && (head.state === 'ACTIVE' || head.state === 'STAGING')) items.push({ ...base, id: `ack:${cfg.id}:${t.cycleKey}:${a.scope ?? '*'}`, kind: 'ACKNOWLEDGE', title: `Acknowledge: ${a.instructionText}`, why: 'Confirms you have seen this cycle’s instruction.', dueAt: t.periodWindow.cutoff, urgency: 'ROUTINE', scope: a.scope, destination: 'work' });
          if (a.revokedAt && !a.resumeAcknowledgedAt) items.push({ ...base, id: `resume:${cfg.id}:${t.cycleKey}:${a.scope ?? '*'}`, kind: 'RESUME', title: `Resume the original work${a.scope ? ` for ${cfg.scopes.find((x) => x.id === a.scope)?.label ?? a.scope}` : ''}`, why: 'The approved reduction no longer applies.', dueAt: t.latestFallbackStart, urgency: 'URGENT', scope: a.scope, destination: 'work' });
        }
        for (const a of t.actionIntents) {
          if (a.kind === 'CREATE_FOLLOW_UP' && a.assigneeId === actorId && (!a.acknowledgedAt || !a.contactedAt) && a.status === 'VERIFIED') {
            items.push({ ...base, id: `fu:${a.actionId}`, kind: 'FOLLOW_UP', title: a.acknowledgedAt ? `Confirm you contacted the customer: ${a.summary}` : `Acknowledge: ${a.summary}`, why: 'A customer follow-up is due. SUBTRACT never contacts customers; you confirm when it is done.', dueAt: a.dueDate ?? null, urgency: 'ROUTINE', destination: 'trials' });
          }
          if (isCoord && a.status === 'UNCERTAIN') items.push({ ...base, id: `rec:${a.actionId}`, kind: 'RECONCILE', title: `Check whether Jira created: ${a.summary}`, why: a.errorMessage ?? 'The result of a Jira write is uncertain.', dueAt: null, urgency: 'URGENT', destination: 'trials' });
        }
        if (head.state === 'RECOVERING' && (isCoord || me.roles.includes('BACKUP'))) {
          items.push({ ...base, id: `recover:${cfg.id}:${t.cycleKey}`, kind: 'RECOVERY', title: `Recover ${cfg.title}: ${t.recoveryReason ?? 'work is being restored'}`, why: 'Original work must resume for the affected groups before the delivery deadline.', dueAt: t.latestFallbackStart, urgency: 'URGENT', destination: 'trials' });
        }
      }
      for (const c of cfg.concerns.filter((x) => x.status === 'OPEN')) {
        const impacted = isCoord || (c.scope && cfg.scopes.find((s) => s.id === c.scope)?.ownerId === actorId) || c.actorId === actorId;
        if (impacted) items.push({ ...base, id: `concern:${c.id}`, kind: 'CONCERN', title: `“I still use this”: ${c.decision || c.message}`, why: `Reported by ${cfg.participants.find((p) => p.actorId === c.actorId)?.displayName ?? 'a participant'}. Affected reductions are paused until this is resolved.`, dueAt: null, urgency: 'URGENT', scope: c.scope, destination: 'decisions' });
      }
    }
    // Deduplicated change reminders addressed to the actor.
    for (const n of await store.listNotifications(tenantKey, actorId)) {
      if (n.status !== 'OPEN') continue;
      const rt=visible.get(n.routineId);
      if (!rt) continue;
      if (n.urgency === 'ROUTINE' && !isWithinLocalWorkingHours(nowIso, rt.zone)) continue; // respect local time
      items.push({ id: `note:${n.dedupeKey}`, routineId: n.routineId, routineTitle: rt.title, kind: 'CHANGE', title: n.title, why: 'Something changed since the last agreement.', dueAt: n.dueAt, urgency: n.urgency, destination: 'decisions' });
    }
    const seen = new Set<string>();
    const unique = items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
    unique.sort((a, b) => (a.urgency === b.urgency ? 0 : a.urgency === 'URGENT' ? -1 : 1) || (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999') || a.id.localeCompare(b.id));
    // Group routine items of the same kind and routine into one entry; urgent items stay individual.
    return { data: { items: unique, generatedAt: nowIso }, meta: meta(0, input.mode, nowIso, cid) };
  });
}

export function reportStillUse(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(ReportStillUseInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    if (input.scope && !config.scopes.some((s) => s.id === input.scope)) throw new AppError('NOT_FOUND', 'Unknown group.', { retryable: false });
    const concern: Concern = { id: makeOpaqueId('concern'), actorId, scope: input.scope, decision: input.decision, affectedWork: input.affectedWork, deadline: input.deadline, message: input.message, raisedAt: nowIso, status: 'OPEN' };
    // Pause affected reductions: an in-force cycle returns to original work for the group (or all groups).
    let nextState: TrialState = head.state;
    let nextControl: TrialControlData | null = head.controlData;
    const t = head.controlData;
    if (t && (head.state === 'ACTIVE' || head.state === 'EVALUATING')) {
      const targets = input.scope ? [input.scope] : config.scopes.map((s) => s.id);
      nextState = 'RECOVERING';
      nextControl = {
        ...t,
        instructionsValid: !!input.scope && targets.length < config.scopes.length ? t.instructionsValid : false,
        instructionsRevokedScopes: [...new Set([...t.instructionsRevokedScopes, ...targets])],
        restoredScopes: [...new Set([...t.restoredScopes, ...targets])],
        flaggedConcerns: [...t.flaggedConcerns, { id: concern.id, actorId, scope: input.scope, message: input.message, raisedAt: nowIso }],
        recoveryReason: `“I still use this” reported: ${input.decision || input.message}`,
        recoveryLog: [...t.recoveryLog, ...targets.map((sc) => ({ scope: sc, fact: 'INSTRUCTION_REVOKED' as const, at: nowIso, by: actorId, reason: 'Concern reported' }))],
        instructionAcks: t.instructionAcks.map((a) => (!a.scope || targets.includes(a.scope) ? { ...a, revokedAt: a.revokedAt ?? nowIso } : a)),
      };
    } else if (t && (head.state === 'AWAITING_APPROVAL' || head.state === 'STAGING' || head.state === 'PARALLEL')) {
      nextState = 'NEEDS_REVIEW';
      nextControl = { ...t, instructionsValid: false, signatures: t.signatures.map((s) => ({ ...s, signedAt: null, signedBy: null })), blockReasons: [...t.blockReasons, 'An unresolved “I still use this” report pauses this change.'] };
    }
    const published = await kit.publish({ store, tenantKey, head, draft: { ...config, concerns: [...config.concerns, concern] }, actorId, nowIso, reason: 'Reported a missing use', correlationId: cid, operation: 'STILL_USE', expectedRevision: head.revision, nextState, nextControl, changedScope: input.scope ?? 'routine', summary: 'Concern recorded; affected reductions paused.' });
    // Route to the coordinator and impacted owners (deduplicated).
    const recipients = new Set<string>([config.coordinatorId]);
    const owner = config.scopes.find((s) => s.id === input.scope)?.ownerId;
    if (owner) recipients.add(owner);
    for (const r of recipients) {
      if (r === actorId) continue;
      await store.claimNotification(tenantKey, { dedupeKey: `${config.id}|concern|${concern.id}|${r}`, routineId: config.id, recipientId: r, kind: 'CONCERN', urgency: 'URGENT', status: 'OPEN', title: `A participant still uses ${input.affectedWork || 'this work'}`, dueAt: null, createdAt: nowIso, updatedAt: nowIso });
    }
    return { data: { concern, state: published.head.state, revision: published.head.revision }, meta: meta(published.head.revision, input.mode, nowIso, cid, ['resolveConcern']) };
  });
}

export function resolveConcern(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(ResolveConcernInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireCoordinator(config, actorId);
    const c = config.concerns.find((x) => x.id === input.concernId);
    if (!c) throw new AppError('NOT_FOUND', 'Concern not found.', { retryable: false });
    const published = await kit.publish({
      store, tenantKey, head, actorId, nowIso, reason: 'Resolved a missing-use report', correlationId: cid, operation: 'RESOLVE_CONCERN', expectedRevision: head.revision,
      draft: { ...config, concerns: config.concerns.map((x) => (x.id === c.id ? { ...x, status: 'RESOLVED' as const, resolvedBy: actorId, resolvedAt: nowIso, resolution: input.resolution } : x)) },
    });
    await store.resolveNotifications(tenantKey, config.id, { dedupePrefix: `${config.id}|concern|${c.id}|` }, nowIso);
    return { data: { revision: published.head.revision }, meta: meta(published.head.revision, input.mode, nowIso, cid) };
  });
}

export function detectChangesCommand(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(DetectChangesInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    const me = requireParticipant(config, actorId);
    const cycles = await store.listCycleRecords(tenantKey, config.id);
    const approvedVersion = cycles[0]?.controlData.routineVersion ?? 1;
    const approved = (await store.getVersion(tenantKey, config.id, approvedVersion))?.config ?? config;
    const snap = await getPlanningSnapshot(store, tenantKey, config.id);
    const pageVersions: Record<string, number | undefined> = {};
    for (const b of config.confluenceBindings) {
      if (b.status === 'DISMISSED' || b.status === 'UNBOUND') continue;
      pageVersions[b.pageId] = (await kit.deps.pageSource.getPage({ actorId, pageId: b.pageId }).catch(() => null))?.version;
    }
    const accessLost: string[] = [];
    if (input.mode === 'LIVE' && config.anchor && config.anchor.kind !== 'SAMPLE') {
      for (const p of config.participants.filter((x) => x.roles.includes('PRODUCER'))) {
        const ok = await kit.deps.workSource.canAccessAnchor({ actorId: p.actorId, kind: config.anchor.kind, id: config.anchor.id }).catch(() => false);
        if (!ok) accessLost.push(p.actorId);
      }
    }
    const missing: string[] = [];
    const t = head.controlData;
    if (t && head.state === 'ACTIVE' && Date.parse(nowIso) >= Date.parse(t.checkGateAt)) {
      const responses = (await store.listResponses(tenantKey, config.id, t.cycleKey)).filter((r) => !r.submittedAt || Date.parse(r.submittedAt) <= Date.parse(nowIso));
      for (const [sc, m] of Object.entries(t.modeByScope)) {
        const mine = responses.filter((r) => r.scope === sc && r.confirmation !== 'ITEM_DRAFT').sort((a, b) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? ''));
        const last = mine[mine.length - 1];
        if (m === 'CHECK' && (!last || last.kind === 'PENDING' || last.kind === 'CANNOT_VERIFY')) missing.push(sc);
      }
    }
    const changes = detectChanges({ approved, current: config, events: snap?.events ?? [], periods: snap?.periods ?? [], pageVersions, accessLostActorIds: accessLost, nowIso, missingEvidenceScopes: missing });
    // Deduplicate reminders by occurrence, obligation, meaningful change and recipient.
    let created = 0;
    for (const c of changes) {
      for (const r of c.ownerActorIds) {
        const row: NotificationRow = { dedupeKey: `${config.id}|${c.affectedCycle ?? '-'}|${c.scope ?? '-'}|${c.changeKey}|${r}`, routineId: config.id, recipientId: r, kind: c.kind, urgency: c.urgency, status: 'OPEN', title: `${c.reason} ${c.smallestQuestion}`.slice(0, 300), dueAt: null, createdAt: nowIso, updatedAt: nowIso };
        const res = await store.claimNotification(tenantKey, row);
        if (res.claimed) created++;
      }
    }
    const visible = hasRole(me, 'COORDINATOR') ? changes : changes.filter((c) => c.ownerActorIds.includes(actorId));
    const reuse = { stillValidAnswers: config.sourceRules.filter((r) => r.confirmed).length, needReconsideration: [...new Set(changes.filter((c) => c.suggestsDependency || c.kind === 'WORDING_CHANGED').flatMap((c) => c.ownerActorIds))] };
    return { data: { changes: visible as DetectedChange[], remindersCreated: created, reuse, reminder: 'A pattern only suggests a dependency; the accountable person confirms it. Every new cycle needs fresh one-cycle authorization.' }, meta: meta(head.revision, input.mode, nowIso, cid) };
  });
}

/* ───────────────────────── §4 retention, archive and purge ───────────────────────── */

export async function purgeRoutineData(store: TrialStore, tenantKey: string, routineId: string, by: string, nowIso: string): Promise<void> {
  // Shared records still needed by another routine are preserved: only this routine's rows are removed.
  await store.purgeRoutine(tenantKey, routineId);
  await store.addTombstone(tenantKey, routineId, by, nowIso);
}

export function archiveReview(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(RetentionInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireCoordinator(config, actorId);
    if (IN_FORCE.includes(head.state) || head.state === 'AWAITING_APPROVAL' || head.state === 'PARALLEL') {
      throw new AppError('RETENTION_BLOCKED', `Resolve the current cycle first (status ${head.state.toLowerCase().replace(/_/g, ' ')}): restore or close it, then archive.`, { retryable: false, nextAction: 'Restore original work or close the cycle.' });
    }
    await store.setArchived(tenantKey, config.id, actorId, nowIso, input.reason);
    await kit.audit(store, tenantKey, config.id, head.revision, actorId, 'ARCHIVE', 'routine', input.reason, 'OK', 'Archived; history preserved.', cid, nowIso);
    return { data: { archived: true }, meta: meta(head.revision, input.mode, nowIso, cid) };
  });
}

export function restoreArchived(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(RetentionInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireCoordinator(config, actorId);
    await store.clearArchived(tenantKey, config.id);
    await kit.audit(store, tenantKey, config.id, head.revision, actorId, 'UNARCHIVE', 'routine', input.reason, 'OK', 'Restored from archive.', cid, nowIso);
    return { data: { archived: false }, meta: meta(head.revision, input.mode, nowIso, cid) };
  });
}

export function previewPurge(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(PreviewPurgeInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireCoordinator(config, actorId);
    const [runs, cycles, audits, actions, efforts, shared] = await Promise.all([
      store.listRuns(tenantKey, config.id),
      store.listCycleRecords(tenantKey, config.id),
      store.listAuditEvents(tenantKey, config.id, 500),
      store.listActions(tenantKey, config.id),
      store.listEffortEntries(tenantKey, config.id),
      store.listSharedTasks(tenantKey),
    ]);
    const sharedElsewhere = shared.filter((r) => r.routineId !== config.id && shared.some((m) => m.routineId === config.id && m.taskKey === r.taskKey)).length;
    return {
      data: {
        exactTitle: config.title,
        blocked: IN_FORCE.includes(head.state) || head.state === 'AWAITING_APPROVAL' || head.state === 'PARALLEL' ? 'Resolve the current cycle (restore or close it) before purging.' : null,
        willDelete: { versions: head.activeConfigVersion, runs: runs.length, cycles: cycles.length, auditEvents: audits.length, followUpRecords: actions.length, effortEntries: efforts.length },
        preserved: { sharedRecordsStillNeededElsewhere: sharedElsewhere, jiraIssuesAndConfluencePages: 'Untouched. Tasks and follow-ups SUBTRACT created in Jira remain; only SUBTRACT’s own records are removed.' },
        consequences: ['This cannot be undone.', 'Evidence, validation history and the outcome ledger for this review are removed.', 'Automation rules using this review will fall back to the original work.'],
      },
      meta: meta(head.revision, input.mode, nowIso, cid),
    };
  });
}

/**
 * Installation-scoped, retryable retention sweep. Purges reviews past their retention window that are
 * archived or finished (never in force), writing a tombstone so delayed jobs cannot resurrect them.
 */
export async function runRetentionSweep(deps: ServiceDependencies, installationId: string): Promise<{ purged: string[]; skipped: number }> {
  const nowMs = deps.clock.nowMs();
  const nowIso = deps.clock.now();
  const purged: string[] = [];
  let skipped = 0;
  for (const head of await deps.store.listHeads(installationId)) {
    const finished = (['CLOSED', 'EXPIRED', 'RESTORED', 'DRAFT', 'NEEDS_REVIEW'] as TrialState[]).includes(head.state);
    const archive = await deps.store.getArchive(installationId, head.routineId);
    if (!finished) { skipped++; continue; }
    const base = Date.parse(archive?.archivedAt ?? head.updatedAt);
    if (nowMs < base + head.retentionDays * 86_400_000) { skipped++; continue; }
    await purgeRoutineData(deps.store, installationId, head.routineId, 'system:retention', nowIso);
    purged.push(head.routineId);
  }
  return { purged, skipped };
}

/* ───────────────────────── §11 ledger imports and break-even ───────────────────────── */

export function importWorklogs(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(ImportWorklogsInputSchema, raw);
    if (input.mode !== 'LIVE') throw new AppError('VALIDATION_ERROR', 'Worklogs can only be imported from a live Jira site.', { retryable: false });
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireCoordinator(config, actorId);
    const window = scheduledWindow(config, input.cycleKey);
    const history = currentEffort(await store.listEffortEntries(tenantKey, config.id));
    const changes: EffortEntry[] = [];
    const actions = await store.listActions(tenantKey, config.id, input.cycleKey);
    const fail = (message: string) => new AppError('VALIDATION_ERROR', message, { retryable: false });
    if (new Set(input.mappings.map(m => m.issueId)).size !== input.mappings.length)
      throw fail('Choose a single phase per issue.');
    let minutes = 0, duplicates = 0, restricted = 0, corrected = 0, missing = 0;
    for (const m of input.mappings) {
      if (!config.subjects.some(s => s.id === m.issueId && (!m.scope || s.scope === m.scope)) &&
          !actions.some(a => a.externalIssueId === m.issueId && a.status === 'VERIFIED'))
        throw new AppError('ACCESS_REQUIRED', 'Select a captured issue or a verified task for this cycle.', { retryable: false });
      const prefix = 'jira-worklog:' + digestCanonical(m.issueId) + ':';
      const prior = new Map(history.filter(e => e.sourceKey.startsWith(prefix)).map(e => [e.sourceKey.split(':')[2]!, e]));
      const logs = await kit.deps.workSource.getWorklogs({ actorId, issueId: m.issueId });
      const revision = (key: string, old?: EffortEntry) => {
        const n = old ? Number(old.sourceKey.split(':').at(-1)) + 1 : 1;
        return { id: 'wl-' + key + '-' + n, sourceKey: prefix + key + ':' + n };
      };
      for (const wl of logs) {
        const time = Date.parse(wl.startedAt);
        if (!(time > Date.parse(window.previousCutoff) && time <= Math.min(Date.parse(window.cutoff), Date.parse(nowIso)))) continue;
        if (wl.restricted || !wl.authorId || wl.authorId === 'unknown') { restricted++; continue; }
        if (history.some(e => e.sourceKey === 'jira-worklog:' + wl.worklogId))
          throw fail('A legacy import already contains this worklog. Reconcile the original record first.');
        const key = digestCanonical(wl.worklogId);
        const old = prior.get(key);
        prior.delete(key);
        if (old && old.cycleKey !== input.cycleKey && old.evidenceQuality !== 'UNCONFIRMED')
          throw fail('Refresh the previous occurrence before moving this entry.');
        const value = Math.round(wl.timeSpentSeconds / 60);
        minutes += value;
        if (old && old.actorId === wl.authorId && old.minutes === value && old.recordedAt === wl.startedAt &&
            old.phase === m.phase && old.role === m.role && old.scope === m.scope && old.evidenceQuality === 'VERIFIED_WORKLOG') {
          duplicates++;
          continue;
        }
        if (old) corrected++;
        changes.push({
          ...revision(key, old), routineId: config.id, cycleKey: input.cycleKey, actorId: wl.authorId,
          role: m.role, scope: m.scope, phase: m.phase, category: 'OBSERVED', minutes: value,
          evidenceQuality: 'VERIFIED_WORKLOG', note: old ? 'Reconciled Jira worklog' : 'Imported from Jira worklog', recordedAt: wl.startedAt,
        });
      }
      for (const [key, old] of prior) {
        if (old.cycleKey !== input.cycleKey || old.evidenceQuality === 'UNCONFIRMED') continue;
        missing++;
        changes.push({ ...old, ...revision(key, old), minutes: 0, category: 'ESTIMATED',
          evidenceQuality: 'UNCONFIRMED', note: 'No longer visible within this window. Check access and dates.' });
      }
    }
    const previewDigest = digestCanonical([tenantKey, actorId, config.id, head.revision, input.cycleKey, input.mappings,
      history.map(e => e.id).sort(), changes.sort((a,b) => a.id.localeCompare(b.id)), restricted, minutes]);
    let imported = 0;
    if (!input.previewOnly) {
      if (previewDigest !== input.previewDigest) throw fail('The import changed. Preview the current worklogs again.');
      for (const entry of changes) {
        if (!await store.saveEffortEntry(tenantKey, entry))
          throw fail('A worklog is already allocated or changed concurrently. Preview again to reconcile outstanding entries.');
        imported++;
      }
      await kit.audit(store, tenantKey, config.id, head.revision, actorId, 'IMPORT_WORKLOGS', input.cycleKey, '', 'OK',
        'Ledger revisions ' + imported + ', corrected ' + corrected + ', unavailable ' + missing, cid, nowIso);
    }
    return { data: { imported, duplicates, restricted, minutes, corrected, missing, previewDigest, from: window.previousCutoff, to: window.cutoff }, meta: meta(head.revision, input.mode, nowIso, cid) };
  });
}

export function getBreakEven(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(BreakEvenInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    const start = resolveOccurrenceDate(input.startDate, config.dayOfWeek);
    const cal = price({ config, startDate: start, count: input.count });
    const checks = cal.strategies.find((s) => s.strategyId === 'checks-everywhere');
    const manual = config.validationPlan?.manualAlternative?.minutesPerOccurrence ?? [];
    const customManual = input.manualPerOccurrence && input.manualPerOccurrence.length === input.count ? input.manualPerOccurrence : null;
    const orig = cal.strategies.find(s=>s.strategyId==='original')?.perPeriodMinutes;
    const alt = customManual ?? (manual.length ? manual : checks?.perPeriodMinutes);
    const targeted = cal.periods.map(p=>p.proposedMinutes).filter((n):n is number=>n!==null);
    if (!orig || !alt || [orig,alt,targeted].some(values=>values.length!==input.count || values.some(n=>!Number.isFinite(n))))
      throw new AppError('VALIDATION_ERROR','Provide one comparator cost per occurrence and check plan coverage.',{retryable:false});
    const be = computeBreakEven({
      labels: cal.periods.map((p) => p.localDate),
      targetedPerOccurrence: targeted,
      alternativePerOccurrence: alt,
      originalPerOccurrence: orig,
      oneTimeSetupMinutes: input.oneTimeSetupMinutes,
      oneTimeValidationMinutes: input.oneTimeValidationMinutes,
      recurringOverheadMinutes: input.recurringOverheadMinutes,
      missedCheckProbability: input.missedCheckProbabilityPercent / 100,
      recoveryMinutesPerMiss: input.recoveryMinutesPerMiss,
      basis: 'FORECAST',
    });
    return {
      data: {
        breakEven: be,
        perOccurrence: { labels: cal.periods.map((p) => p.localDate), original: orig, manual: alt, targeted },
        manualAlternativeSource: customManual
          ? 'Edited buyer comparator (unsaved forecast)'
          : manual.length
            ? 'Recorded by the team before the recommendation'
            : 'Short checks everywhere with full detail at close (computed)',
      },
      meta: meta(0, input.mode, nowIso, cid),
    };
  });
}

export function suggestRoutines(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(SuggestRoutinesInputSchema, raw);
    if (input.mode !== 'LIVE') throw new AppError('VALIDATION_ERROR', 'Discovery reads a live Jira site.', { retryable: false });
    assertContextMatchesMode(ctx, 'LIVE');
    const actorId = actorFor(ctx, 'LIVE', input);
    const perms = await kit.deps.workSource.checkPermissions({ actorId, projectKeys: input.projectKeys, permissions: ['BROWSE_PROJECTS'] });
    if (perms.denied.length > 0) throw new AppError('ACCESS_REQUIRED', `Missing Jira permission(s): ${perms.denied.join(', ')}.`, { retryable: false });
    const items: Array<{ id: string; key: string; summary: string; createdAt: string; assigneeId?: string | null; labels?: string[] }> = [];
    let cursor: string | null = null;
    let pages = 0;
    let complete = false;
    for (; pages < input.maxPages; pages++) {
      const page = await kit.deps.workSource.searchIssuesPage({ actorId, projectKeys: input.projectKeys, explicitIssueIds: input.seedIssueIds, fields: [], nextPageToken: cursor, maxResults: 50 });
      for (const i of page.issues) {
        if (i.restricted || (i.labels ?? []).includes('subtract-managed') || !i.createdAt) continue;
        items.push({ id: i.id, key: i.key, summary: i.summary, createdAt: i.createdAt, labels: i.labels });
      }
      cursor = page.nextPageToken;
      if (page.isLast || !cursor) { complete = true; pages++; break; }
    }
    const candidates = clusterRecurringWork(items);
    return {
      data: {
        candidates,
        scanned: items.length,
        complete,
        notice: complete
          ? 'Suggestions only: nothing is committed and nothing is written to Jira.'
          : 'Only part of the project was scanned. The absence of a suggestion is not evidence that no recurring work exists. Suggestions never commit anything.',
      },
      meta: meta(0, 'LIVE', kit.now(ctx, 'LIVE'), cid, ['createRoutine']),
    };
  });
}

/** Real values and counts of the group field, so owners can map them to groups and resolve unmatched cases. */
export function previewSource(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(PreviewSourceInputSchema, raw);
    if (input.mode !== 'LIVE') throw new AppError('VALIDATION_ERROR', 'Source preview reads a live Jira site.', { retryable: false });
    assertContextMatchesMode(ctx, 'LIVE');
    const actorId = actorFor(ctx, 'LIVE', input);
    const perms = await kit.deps.workSource.checkPermissions({ actorId, projectKeys: input.projectKeys, permissions: ['BROWSE_PROJECTS'] });
    if (perms.denied.length > 0) throw new AppError('ACCESS_REQUIRED', `Missing Jira permission(s): ${perms.denied.join(', ')}.`, { retryable: false });
    const counts = new Map<string, number>();
    let total = 0;
    let withoutValue = 0;
    let withoutDate = 0;
    let multi = 0;
    let restricted = 0;
    let cursor: string | null = null;
    let complete = false;
    const fields = [input.groupFieldId, ...(input.dateFieldId ? [input.dateFieldId] : [])];
    for (let i = 0; i < input.maxPages; i++) {
      const page = await kit.deps.workSource.searchIssuesPage({ actorId, projectKeys: input.projectKeys, fields, nextPageToken: cursor, maxResults: 50 });
      for (const iss of page.issues) {
        if (iss.restricted) { restricted++; continue; }
        if ((iss.labels ?? []).includes('subtract-managed')) continue;
        total++;
        const raw = iss.fields[input.groupFieldId];
        if (!raw) withoutValue++;
        else {
          const vals = raw.split('|').map((v) => v.trim()).filter(Boolean);
          if (vals.length > 1) multi++;
          for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1);
        }
        if (input.dateFieldId && !iss.fields[input.dateFieldId]) withoutDate++;
      }
      cursor = page.nextPageToken;
      if (page.isLast || !cursor) { complete = true; break; }
    }
    return {
      data: { values: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count })), total, withoutValue, withoutDate, multiValue: multi, restricted, complete },
      meta: meta(0, 'LIVE', kit.now(ctx, 'LIVE'), cid),
    };
  });
}

function modeOf(raw: unknown, fallback: EnvironmentMode): EnvironmentMode {
  const m = (raw as { mode?: EnvironmentMode } | null)?.mode;
  return m === 'SAMPLE' || m === 'LIVE' ? m : fallback;
}

export { resolveAllInstructions, assertNoSampleIdInLive };

/* ───────────────────────── §13 replace the last check at its source ───────────────────────── */

function replacementKey(routineId: string, scope: string): string {
  return `replace:${routineId}:${scope}`;
}
function scopeOwner(config: RoutineConfig, scopeId: string): string | undefined {
  return config.scopes.find((x) => x.id === scopeId)?.ownerId;
}

export function proposeReplacement(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(ProposeReplacementInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    const proposal = proposeSourceReplacement(config, input.scope, input.costs);
    return { data: { proposal, reason: proposal ? null : 'This group has no check that depends on preparation, so there is nothing to replace.' }, meta: meta(0, input.mode, nowIso, cid) };
  });
}

export function startReplacement(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(StartReplacementInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    const me = requireParticipant(config, actorId);
    const owner = scopeOwner(config, input.scope);
    if (!owner) throw new AppError('NOT_FOUND', 'Unknown group.', { retryable: false });
    if (actorId !== owner && !hasRole(me, 'COORDINATOR')) throw new AppError('ACCESS_REQUIRED', 'Only the group owner or a coordinator can start collecting replacement evidence.', { retryable: false });
    requireRevision(head, input.expectedRevision);
    const rule = config.sourceRules.find((r) => r.scope === input.scope && r.origin === 'REQUIRES_STEP');
    if (!rule) throw new AppError('VALIDATION_ERROR', 'This group has no preparation-dependent source to replace.', { retryable: false });
    const taskKey = replacementKey(config.id, input.scope);
    const existing = (await store.listSharedTasks(tenantKey)).find((r) => r.taskKey === taskKey);
    if (!existing) {
      const record: ReplacementRecord = { scopeId: input.scope, sourceRuleId: rule.id, previousOrigin: 'REQUIRES_STEP', startedBy: actorId, startedAt: nowIso, observations: [], status: 'COLLECTING' };
      await store.saveSharedTask(tenantKey, { taskKey, routineId: config.id, stepId: rule.id, status: 'SUGGESTED', confirmedBy: null, ownerActorId: owner, label: `Record ${rule.field} at commitment`, updatedAt: nowIso, kind: 'REPLACEMENT', replacement: record });
    }
    await kit.audit(store, tenantKey, config.id, head.revision, actorId, 'START_REPLACEMENT', input.scope, 'Started collecting evidence from a replacement source', 'OK', `Collecting ${rule.field}`, cid, nowIso);
    return { data: { taskKey }, meta: meta(head.revision, input.mode, nowIso, cid, ['recordReplacementObservation']) };
  });
}

export function recordReplacementObservation(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(RecordReplacementObservationInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, head, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    const me = requireParticipant(config, actorId);
    const owner = scopeOwner(config, input.scope);
    if (!owner) throw new AppError('NOT_FOUND', 'Unknown group.', { retryable: false });
    if (actorId !== owner && !hasRole(me, 'COORDINATOR')) throw new AppError('ACCESS_REQUIRED', 'Only the group owner or a coordinator can record replacement evidence.', { retryable: false });
    requireRevision(head, input.expectedRevision);
    const taskKey = replacementKey(config.id, input.scope);
    const row = (await store.listSharedTasks(tenantKey)).find((r) => r.taskKey === taskKey && r.kind === 'REPLACEMENT');
    if (!row?.replacement) throw new AppError('NOT_FOUND', 'Start collecting evidence for this group first.', { retryable: false });
    const rec = row.replacement;
    const window=scheduledWindow(config,input.periodKey);
    const invalid=(message:string)=>new AppError('VALIDATION_ERROR',message,{retryable:false});
    if(Date.parse(window.cutoff)>Date.parse(nowIso)) throw invalid('Wait until the occurrence has closed.');
    const observations=[...rec.observations];
    const last=observations.at(-1);
    if(input.confirmIfQualified){
      if(rec.appliedAt) throw invalid('This source has already been confirmed.');
      if(actorId!==owner) throw new AppError('ACCESS_REQUIRED','Only the owner can confirm.',{retryable:false});
      if(Date.parse(nowIso)>=Date.parse(scheduledWindow(config,addDaysLocal(window.key,7)).cutoff) || last?.periodKey!==window.key || !last.evidence || last.preparationRan ||
          observations.slice(-4).some(o=>!o.evidence) || evaluateReplacement(observations).status!=='QUALIFIED')
        throw invalid('Select the independently reviewed monitored date. Confirmation cannot add evidence.');
    } else {
      if(last && window.key<=last.periodKey) throw invalid('Use a distinct, later occurrence.');
      let evidence:(typeof observations)[number]['evidence'];
      const positive=input.origin==='AT_COMMITMENT';
      if(positive){
        if(!input.beforePreparation) throw invalid('A late change cannot be a commitment-time observation.');
        const snapshot=(await store.listSnapshots(tenantKey,config.id)).find(s=>s.completeness==='COMPLETE' &&
          Date.parse(s.createdAt)>=Date.parse(window.cutoff) && s.periodSpecs.some(p=>p.key===window.key && p.populationConfirmed && p.completeness==='COMPLETE'));
        const rule=config.sourceRules.find(r=>r.id===rec.sourceRuleId);
        if(!snapshot || !rule || Date.parse(window.previousCutoff)<Date.parse(rec.startedAt)) throw invalid('Capture a complete week after monitoring begins.');
        const ids=new Set(config.subjects.filter(s=>s.scope===input.scope).map(s=>s.id));
        const changes=snapshot.events.filter(e=>ids.has(e.subjectId) && e.field===rule.field && e.source==='jira' &&
          Date.parse(e.observableAt)>Date.parse(window.previousCutoff) && Date.parse(e.observableAt)<=Date.parse(window.cutoff));
        const run=(await store.listRuns(tenantKey,config.id)).find(r=>r.snapshotDigest===snapshot.digest && r.routineVersion===config.version &&
          r.frozen && r.independent && !r.hypothetical && r.evaluatedBy && r.evaluatedBy!==owner && r.comparison?.allOverallPass &&
          r.replayResult.periods.some(p=>p.periodKey===window.key && p.evidenceComplete));
        if(!run || !changes.length || changes.some(e=>!e.authorId || e.derivedFromEventId || e.oldValue===e.newValue ||
          Date.parse(e.observableAt)>=Date.parse(window.cutoff)-86400000))
          throw invalid('An independently reviewed Jira change at least a day before cutoff is required. Keep the check.');
        evidence={snapshotDigest:snapshot.digest,eventIds:changes.map(e=>e.id),runId:run.runId};
        if(!input.preparationRan){
          const cycle=(await store.listCycleRecords(tenantKey,config.id)).find(c=>c.cycleKey===window.key && c.disposition==='COMPLETED');
          const t=cycle?.controlData;
          if((!rec.appliedAt && evaluateReplacement(observations).status!=='READY_FOR_MONITORED_CYCLE') || !cycle || !t ||
            t.routineVersion!==config.version || !t.manualFallbackInstruction || !t.recoveryOwnerId || t.modeByScope[input.scope] !== (rec.appliedAt?'SKIP':'CHECK') ||
            t.restoredScopes.includes(input.scope) || !t.signatures.length || !t.signatures.every(s=>s.signedBy===s.requiredActorId && !s.withdrawnAt && s.planHash===cycle.planHash))
            throw invalid('Complete an approved check-only cycle with fallback after three reviewed weeks.');
          evidence.cycleRevision=cycle.revision;
        }
      }
      observations.push({periodKey:window.key,recordedAt:nowIso,origin:input.origin,beforePreparation:positive,preparationRan:input.preparationRan,evidence});
    }
    const evaluation = evaluateReplacement(observations);
    const wasApplied = Boolean(rec.appliedAt);
    let nextRecord: ReplacementRecord = { ...rec, observations, status: evaluation.status };
    let published: { head: typeof head; config: RoutineConfig } | null = null;
    const ruleIdx = config.sourceRules.findIndex((r) => r.id === rec.sourceRuleId);
    if (ruleIdx < 0) throw new AppError('NOT_FOUND', 'The source rule no longer exists.', { retryable: false });
    if (evaluation.status === 'QUALIFIED' && !wasApplied && input.confirmIfQualified) {
      // Only the accountable owner can change the origin that authorizes a reduction.
      if (actorId !== owner) throw new AppError('ACCESS_REQUIRED', 'Only the accountable owner can confirm the new origin.', { retryable: false, nextAction: `Ask ${owner} to confirm.` });
      const rules = config.sourceRules.map((r, i) => (i === ruleIdx ? { ...r, origin: 'INDEPENDENT' as const, confirmed: true, confirmedBy: actorId, confirmedAt: nowIso, sourceReference: 'Recorded at the point of commitment (replacement evidence qualified)' } : r));
      published = await kit.publish({ store, tenantKey, head, draft: { ...config, version: config.version + 1, sourceRules: rules }, actorId, nowIso, reason: `Confirmed ${config.sourceRules[ruleIdx]!.field} is now recorded independently of preparation`, correlationId: cid, operation: 'APPLY_REPLACEMENT', expectedRevision: input.expectedRevision, changedScope: input.scope, summary: 'Replacement source qualified; owner confirmed.' });
      nextRecord = { ...nextRecord, appliedAt: nowIso };
    } else if (evaluation.status === 'REOPENED' && wasApplied) {
      published=await reopenSource(kit,tenantKey,head,config,rec,actorId,nowIso,cid);
      nextRecord = { ...nextRecord, appliedAt: undefined };
    }
    await store.saveSharedTask(tenantKey, { ...row, replacement: nextRecord, status: nextRecord.appliedAt ? 'CONFIRMED' : 'SUGGESTED', confirmedBy: nextRecord.appliedAt ? actorId : null, updatedAt: nowIso });
    return { data: { evaluation, applied: Boolean(nextRecord.appliedAt), reopened: evaluation.status === 'REOPENED', revision: (published?.head ?? head).revision }, meta: meta((published?.head ?? head).revision, input.mode, nowIso, cid) };
  });
}

export function listReplacements(kit: ServiceKit, ctx: TrustedContext, raw: unknown) {
  const mode = modeOf(raw, 'LIVE');
  return kit.wrap(ctx, mode, async (cid) => {
    const input = kit.parse(ListReplacementsInputSchema, raw);
    const actorId = actorFor(ctx, input.mode, input);
    const { store, tenantKey, config, nowIso } = await kit.load(ctx, input.mode, input.reviewId, actorId);
    requireParticipant(config, actorId);
    const rows = (await store.listSharedTasks(tenantKey)).filter((r) => r.kind === 'REPLACEMENT' && r.routineId === config.id);
    const items = rows.map((r) => ({ taskKey: r.taskKey, scope: r.replacement!.scopeId, label: r.label, startedAt: r.replacement!.startedAt, applied: Boolean(r.replacement!.appliedAt), observations: r.replacement!.observations, evaluation: evaluateReplacement(r.replacement!.observations) }));
    return { data: { replacements: items }, meta: meta(0, input.mode, nowIso, cid) };
  });
}

async function reopenSource(kit:ServiceKit,tenantKey:string,head:RoutineHeadRow,config:RoutineConfig,rec:ReplacementRecord,actorId:string,nowIso:string,cid:string){
  const store=kit.deps.store;
  const scope=rec.scopeId;
  const ruleIdx=config.sourceRules.findIndex(r=>r.id===rec.sourceRuleId);
  if(ruleIdx<0) throw new AppError('NOT_FOUND','Missing source rule.',{retryable:false});
  // Safety changes take effect immediately: the dependency is open again and affected work returns to the original.
  const t = head.controlData;
  const rules = config.sourceRules.map((r, i) => (i === ruleIdx ? { ...r, origin: rec.previousOrigin, confirmed: false, confirmedBy: undefined, confirmedAt: undefined } : r));
  let nextState: TrialState = head.state;
  let nextControl: TrialControlData | null = t;
  if (t && (head.state === 'ACTIVE' || head.state === 'EVALUATING' || head.state === 'RECOVERING')) {
    nextState = 'RECOVERING';
    nextControl = { ...t, instructionsValid: t.instructionsValid, instructionsRevokedScopes: [...new Set([...t.instructionsRevokedScopes, scope])], restoredScopes: [...new Set([...t.restoredScopes, scope])], recoveryReason: 'The replacement source stopped arriving or changed origin.', recoveryLog: [...t.recoveryLog, { scope: scope, fact: 'INSTRUCTION_REVOKED' as const, at: nowIso, by: actorId, reason: 'Replacement source reopened' }], instructionAcks: t.instructionAcks.map((a) => (!a.scope || a.scope === scope ? { ...a, revokedAt: a.revokedAt ?? nowIso } : a)) };
  } else if (t && ['AWAITING_APPROVAL', 'STAGING', 'PARALLEL'].includes(head.state)) {
    nextState = 'NEEDS_REVIEW';
    nextControl = { ...t, instructionsValid: false, blockReasons: [...t.blockReasons, 'A replacement source no longer qualifies; approvals are invalid.'] };
  }
  return kit.publish({ store, tenantKey, head, draft: { ...config, version: config.version + 1, sourceRules: rules }, actorId, nowIso, reason: 'Replacement source reopened the dependency', correlationId: cid, operation: 'REOPEN_REPLACEMENT', expectedRevision: head.revision, nextState, nextControl, changedScope: scope, summary: 'Dependency reopened; affected group returns to original work.' });
}

// A missed observation must revoke authority even if no participant opens the app.
export async function sweepReplacements(kit:ServiceKit,tenantKey:string){
  const {store,clock}=kit.deps;
  const nowIso=clock.now();
  for(const row of await store.listSharedTasks(tenantKey)){
    const rec=row.replacement;
    if(row.kind!=='REPLACEMENT' || !rec?.appliedAt) continue;
    const head=await store.getHead(tenantKey,row.routineId);
    if(!head || head.environment!=='LIVE' || await store.getArchive(tenantKey,row.routineId)) continue;
    const config=(await store.getVersion(tenantKey,row.routineId,head.activeConfigVersion))?.config;
    if(!config) continue;
    const last=rec.observations.at(-1);
    const due=last?.evidence ? scheduledWindow(config,addDaysLocal(last.periodKey,7)) : upcoming(config,nowIso);
    // Allow reconciliation until delivery only when a fresh early Jira edit exists.
    if(last?.evidence && Date.parse(nowIso)<Date.parse(due.cutoff)) continue;
    if(last?.evidence && Date.parse(nowIso)<Date.parse(due.deliveryDeadline)){
      const snapshot=(await store.listSnapshots(tenantKey,config.id))[0];
      const field=config.sourceRules.find(r=>r.id===rec.sourceRuleId)?.field;
      if(snapshot?.completeness==='COMPLETE' && snapshot.events.some(e=>e.field===field && e.authorId &&
        config.subjects.some(s=>s.id===e.subjectId && s.scope===rec.scopeId) && e.source==='jira' &&
        Date.parse(e.observableAt)>Date.parse(due.previousCutoff) && Date.parse(e.observableAt)<Date.parse(due.cutoff)-86400000)) continue;
    }
    const rule=config.sourceRules.find(r=>r.id===rec.sourceRuleId);
    if(rule?.origin==='INDEPENDENT') await reopenSource(kit,tenantKey,head,config,rec,'system:scheduler',nowIso,makeOpaqueId('reopen'));
    const owner=scopeOwner(config,rec.scopeId) ?? config.coordinatorId;
    await store.claimNotification(tenantKey,{dedupeKey:digestCanonical([row.taskKey,due.key,owner]),routineId:config.id,recipientId:owner,kind:'SOURCE_MISSING',urgency:'URGENT',status:'OPEN',title:'Resume original work. The replacement source lacks reviewed evidence for '+due.key+'.',dueAt:due.cutoff,createdAt:nowIso,updatedAt:nowIso});
    const missing={periodKey:due.key,origin:'MISSING' as const,preparationRan:false,beforePreparation:false,recordedAt:nowIso};
    await store.saveSharedTask(tenantKey,{...row,status:'SUGGESTED',confirmedBy:null,updatedAt:nowIso,replacement:{...rec,appliedAt:undefined,status:'REOPENED',observations:[...rec.observations,missing]}});
  }
}
