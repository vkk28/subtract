import { canonicalJson, digestCanonical, sha256Hex } from '@subtract/engine';

export { canonicalJson, digestCanonical, sha256Hex };

/**
 * Derives a stable, deterministic business effect key for an external write (§10).
 * Prevents a revised plan from recreating an already-satisfied business action.
 */
export function buildEffectKey(params: {
  installationId: string;
  routineId: string;
  cycleKey: string;
  operation: string;
  obligationId?: string;
  subjectOrScope: string;
}): string {
  return [
    params.installationId,
    params.routineId,
    params.cycleKey,
    params.operation,
    params.obligationId ?? 'none',
    params.subjectOrScope,
  ].join('|');
}

export function buildActionId(effectKey: string): string {
  return `act-${sha256Hex(effectKey).slice(0, 24)}`;
}

/**
 * Builds an opaque, Jira-label-safe deterministic correlation marker (no sensitive data, no spaces).
 */
export function buildCorrelationMarker(prefix: string, effectKey: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9-_]/g, '').slice(0, 24) || 'subtract-ref';
  return `${cleanPrefix}-${sha256Hex(effectKey).slice(0, 16)}`;
}

export function buildTextFingerprint(pageId: string, pageVersion: number, selectedText: string, occurrenceIndex: number): string {
  return sha256Hex(`${pageId}|v${pageVersion}|${occurrenceIndex}|${selectedText.trim()}`);
}
