import type {
  Participant,
  RoutineConfig,
  TargetedResponse,
  TrialControlData,
} from '@subtract/contracts';
import type { VisibilityContext } from '@subtract/engine';
import { hasRole } from './auth';

/**
 * Assignment-scoped projection (§12): ensures a producer never receives another
 * region's private source references, responses, or restricted links in hidden client fields.
 */
export function projectConfigForActor(config: RoutineConfig, participant: Participant): RoutineConfig {
  const isBroad = hasRole(participant, 'COORDINATOR', 'RECIPIENT', 'FINANCE', 'BACKUP', 'EVALUATOR');
  if (isBroad) {
    return config;
  }
  const allowed = new Set(participant.scopes);
  const isViewerOnly = hasRole(participant, 'VIEWER') && !hasRole(participant, 'PRODUCER');

  return {
    ...config,
    sourceRules: config.sourceRules.map((rule) => {
      if (rule.isPrivateSource && !allowed.has(rule.scope)) {
        return {
          ...rule,
          sourceReference: 'Restricted to assigned scope owner',
          rationale: 'Private source details are withheld outside this scope.',
        };
      }
      if (isViewerOnly && rule.isPrivateSource) {
        return {
          ...rule,
          sourceReference: 'Restricted',
          rationale: 'Restricted',
        };
      }
      return rule;
    }),
    discoveryLinks: config.discoveryLinks.map((link) => {
      if (link.disclosureLevel === 'PRIVATE' || (isViewerOnly && link.disclosureLevel === 'SCOPE_ONLY')) {
        return {
          ...link,
          toTitle: 'Restricted linked record',
          sourceUrl: undefined,
        };
      }
      return link;
    }),
    confluenceBindings: config.confluenceBindings.map((b) => {
      if (b.disclosureLevel === 'PRIVATE' || (isViewerOnly && b.disclosureLevel === 'SCOPE_ONLY')) {
        return {
          ...b,
          pageTitle: 'Restricted page',
          selectedText: '[Redacted excerpt]',
          contextBefore: '',
          contextAfter: '',
        };
      }
      return b;
    }),
    subjects: isViewerOnly
      ? config.subjects.map((s) => ({
          ...s,
          label: s.permittedReference,
          metadata: {},
        }))
      : config.subjects,
  };
}

export function projectResponsesForActor(
  responses: ReadonlyArray<TargetedResponse>,
  participant: Participant,
  visibility: VisibilityContext,
): TargetedResponse[] {
  const isBroad = visibility.allowedScopes.has('*') || hasRole(participant, 'COORDINATOR', 'RECIPIENT', 'EVALUATOR', 'BACKUP');
  const isViewerOnly = hasRole(participant, 'VIEWER') && !hasRole(participant, 'PRODUCER');

  return responses
    .filter((r) => {
      if (isBroad) return true;
      if (visibility.allowedScopes.has(r.scope)) return true;
      return false;
    })
    .map((r) => {
      if (isViewerOnly) {
        return {
          ...r,
          subjectIds: [],
          evidencePointer: 'Redacted',
        };
      }
      return {
        ...r,
        evidencePointer:
          r.submittedBy === participant.actorId || hasRole(participant, 'COORDINATOR', 'EVALUATOR')
            ? r.evidencePointer
            : r.evidencePointer
              ? 'Confirmed by scope owner (source note private)'
              : '',
      };
    });
}

export function projectTrialForActor(
  trial: TrialControlData | null,
  participant: Participant,
): TrialControlData | null {
  if (!trial) return null;
  const isBroad = hasRole(participant, 'COORDINATOR', 'RECIPIENT', 'FINANCE', 'BACKUP', 'EVALUATOR');
  if (isBroad) return trial;
  const allowed = new Set(participant.scopes);
  return {
    ...trial,
    actionIntents: trial.actionIntents.map((a) => {
      if (a.disclosureLevel === 'PRIVATE' || (a.disclosureLevel === 'SCOPE_ONLY' && a.scope && !allowed.has(a.scope))) {
        return {
          ...a,
          summary: `Scoped follow-up (${a.scope ?? 'restricted'})`,
          description: 'Restricted to the assigned scope owner and coordinator.',
          subjectId: undefined,
        };
      }
      return a;
    }),
    flaggedConcerns: trial.flaggedConcerns.filter((c) => !c.scope || allowed.has(c.scope) || c.actorId === participant.actorId),
  };
}

export function computeNextActions(params: {
  state: string;
  trial: TrialControlData | null;
  participant: Participant;
  canApprove: boolean;
  isHypothetical: boolean;
}): string[] {
  const { state, trial, participant, canApprove, isHypothetical } = params;
  const actions: string[] = ['rehearse', 'comparePrice'];
  const isCoord = hasRole(participant, 'COORDINATOR');
  const isBackup = hasRole(participant, 'BACKUP');
  const isProd = hasRole(participant, 'PRODUCER');
  const isEval = hasRole(participant, 'EVALUATOR');
  const isRecip = hasRole(participant, 'RECIPIENT', 'FINANCE');

  if (isCoord) actions.push('saveVersion', 'discoverUses', 'capturePage', 'recordEffort');
  if (isProd) actions.push('confirmOrigin', 'recordEffort', 'flagMissingUse');
  if (isRecip) actions.push('confirmUse', 'flagMissingUse', 'recordEffort');
  if (isEval) actions.push('sealReference', 'evaluateRun');

  if (state === 'DRAFT' || state === 'CLOSED' || state === 'RESTORED' || state === 'EXPIRED' || state === 'NEEDS_REVIEW') {
    if (isCoord && canApprove && !isHypothetical) actions.push('proposeTrial');
  }
  if (state === 'PARALLEL' && isCoord) {
    actions.push('completeParallel', 'restore');
  }
  if (state === 'AWAITING_APPROVAL' && trial) {
    const needsMySig = trial.signatures.some((s) => s.requiredActorId === participant.actorId && !s.signedAt);
    if (needsMySig) actions.push('signTrial');
    const allSigned = trial.signatures.every((s) => s.signedAt && !s.withdrawnAt);
    if (allSigned && isCoord) actions.push('stageTrial');
    if (trial.signatures.some((s) => s.requiredActorId === participant.actorId && s.signedAt)) actions.push('withdraw');
  }
  if (state === 'STAGING' && isCoord && trial) {
    actions.push('stageTrial', 'reconcileAction');
    const allVerified = trial.actionIntents
      .filter((a) => a.kind === 'STAGE_REVIEW_TASK' || a.kind === 'STAGE_CHECK_TASK')
      .every((a) => a.status === 'VERIFIED');
    if (allVerified) actions.push('activateTrial');
  }
  if (state === 'ACTIVE' && trial) {
    if (isProd) actions.push('submitCheck', 'acknowledgeInstruction', 'withdraw');
    if (isCoord || isBackup) actions.push('restore', 'evaluateNow');
    if (isRecip) actions.push('withdraw');
  }
  if (state === 'EVALUATING' && trial) {
    if (isProd) actions.push('submitCheck');
    if (isCoord || isRecip) actions.push('previewActions', 'commitActions');
    if (isCoord || isBackup) actions.push('restore', 'closeTrial');
  }
  if (state === 'RECOVERING' && trial) {
    if (isCoord || isBackup) actions.push('restore', 'reconcileAction', 'closeTrial');
    if (isProd) actions.push('acknowledgeInstruction');
  }
  if (state === 'REVIEWING_OUTCOME' && trial) {
    if (isRecip || isCoord) actions.push('acknowledge');
    if (isCoord) actions.push('closeTrial');
  }
  return [...new Set(actions)];
}

/**
 * Producers see in-force instructions only for their own groups; broad roles see all. Other groups'
 * entries are removed entirely (not redacted) so payloads reveal nothing about them.
 */
export function projectInstructionsForActor<T extends { scope: string }>(
  instructions: Record<string, T>,
  participant: Participant,
): Record<string, T> {
  if (hasRole(participant, 'COORDINATOR', 'RECIPIENT', 'FINANCE', 'BACKUP', 'EVALUATOR')) return instructions;
  const allowed = new Set(participant.scopes);
  return Object.fromEntries(Object.entries(instructions).filter(([scope]) => allowed.has(scope)));
}
