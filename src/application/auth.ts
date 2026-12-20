import type { DisclosureLevel, Participant, Role, RoutineConfig } from '@subtract/contracts';
import type { VisibilityContext } from '@subtract/engine';
import { AppError } from './errors';

const DISCLOSURE_ORDER: DisclosureLevel[] = ['PRIVATE', 'SCOPE_ONLY', 'SHARED_SUMMARY', 'PUBLIC_PROJECT'];

export function getParticipant(config: RoutineConfig, actorId: string): Participant | undefined {
  return config.participants.find((p) => p.actorId === actorId);
}

export function requireParticipant(config: RoutineConfig, actorId: string): Participant {
  const p = getParticipant(config, actorId);
  if (!p) {
    throw new AppError(
      'ACCESS_REQUIRED',
      'You are not listed as an authorized participant on this review.',
      { retryable: false, nextAction: 'Ask the routine coordinator to grant access.' },
    );
  }
  return p;
}

export function hasRole(participant: Participant, ...roles: Role[]): boolean {
  return roles.some((r) => participant.roles.includes(r));
}

export function requireCoordinator(config: RoutineConfig, actorId: string): Participant {
  const p = requireParticipant(config, actorId);
  if (config.coordinatorId !== actorId && !hasRole(p, 'COORDINATOR')) {
    throw new AppError(
      'ACCESS_REQUIRED',
      'Only the routine coordinator can perform this operation.',
      { retryable: false, nextAction: 'Ask the coordinator to save or publish changes.' },
    );
  }
  return p;
}

export function requireCoordinatorOrBackup(config: RoutineConfig, actorId: string): Participant {
  const p = requireParticipant(config, actorId);
  const isBackup =
    config.recoveryPolicy.backupOwnerId === actorId ||
    hasRole(p, 'BACKUP') ||
    p.isBackupFor.includes(config.coordinatorId);
  if (config.coordinatorId !== actorId && !hasRole(p, 'COORDINATOR') && !isBackup) {
    throw new AppError(
      'ACCESS_REQUIRED',
      'Only the coordinator or an authorized recovery backup can control restoration.',
      { retryable: false, nextAction: 'Contact the coordinator or recovery backup.' },
    );
  }
  return p;
}

export function requireEvaluator(config: RoutineConfig, actorId: string): Participant {
  const p = requireParticipant(config, actorId);
  if (!hasRole(p, 'EVALUATOR') || p.roles.some(r=>r!=='EVALUATOR' && r!=='VIEWER') || actorId===config.coordinatorId || config.scopes.some(s=>s.ownerId===actorId)) {
    throw new AppError(
      'ACCESS_REQUIRED',
      'Only a designated evaluator can seal references or score frozen runs.',
      { retryable: false },
    );
  }
  return p;
}

export function buildVisibility(config: RoutineConfig, participant: Participant): VisibilityContext {
  const isBroad = hasRole(participant, 'COORDINATOR', 'RECIPIENT', 'FINANCE', 'BACKUP', 'EVALUATOR');
  const allowedScopes = new Set<string>(isBroad ? ['*'] : participant.scopes);
  return {
    allowedScopes,
    canViewPrivateSources: hasRole(participant, 'COORDINATOR', 'EVALUATOR'),
    maxDisclosure: participant.disclosureLevel,
  };
}

/**
 * Computes the common approved disclosure level across multiple sources/audiences (§9.3).
 * More restrictive wins when combining evidence for a task; if the target task audience
 * is broader than the source disclosure, callers must use a neutral title & deep link!
 */
export function strictestDisclosure(levels: ReadonlyArray<DisclosureLevel>): DisclosureLevel {
  if (levels.length === 0) return 'SHARED_SUMMARY';
  let minIdx = DISCLOSURE_ORDER.length - 1;
  for (const lvl of levels) {
    const idx = DISCLOSURE_ORDER.indexOf(lvl);
    if (idx !== -1 && idx < minIdx) minIdx = idx;
  }
  return DISCLOSURE_ORDER[minIdx]!;
}

export function isAudienceBroaderThanSource(source: DisclosureLevel, target: DisclosureLevel): boolean {
  return DISCLOSURE_ORDER.indexOf(target) > DISCLOSURE_ORDER.indexOf(source);
}

/**
 * Computes required role signatures for a candidate trial (§11).
 * Coordinator, every affected producer whose mode changes (or who has CHECK/SKIP/FULL),
 * declared recipient owners, and Finance when a Finance requirement exists.
 */
export function buildRequiredSignatures(params: {
  config: RoutineConfig;
  modeByScope: Record<string, 'FULL' | 'CHECK' | 'SKIP'>;
  isClose: boolean;
}): Array<{ role: Role; scope?: string; requiredActorId: string }> {
  const { config, modeByScope } = params;
  const sigs: Array<{ role: Role; scope?: string; requiredActorId: string }> = [];
  const seen = new Set<string>();
  const add = (role: Role, requiredActorId: string, scope?: string) => {
    const k = `${role}|${scope ?? '*'}|${requiredActorId}`;
    if (seen.has(k)) return;
    seen.add(k);
    sigs.push({ role, scope, requiredActorId });
  };

  // Coordinator
  add('COORDINATOR', config.coordinatorId);

  // Affected producers (every scope whose owner must skip, check, or prepare full)
  for (const s of config.scopes) {
    const owner = s.ownerId;
    if (!owner) continue;
    const mode = modeByScope[s.id];
    if (mode === 'CHECK' || mode === 'SKIP') {
      add('PRODUCER', owner, s.id);
    }
  }

  // Declared recipient owners
  for (const req of config.requirements) {
    if (!req.active) continue;
    if (req.recipientRole === 'FINANCE' && req.recipientActorId) {
      add('FINANCE', req.recipientActorId);
    } else if (req.recipientRole === 'RECIPIENT' && req.recipientActorId) {
      add('RECIPIENT', req.recipientActorId);
    }
  }

  return sigs;
}
