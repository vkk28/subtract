export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '—';
  const sign = minutes < 0 ? '−' : '';
  const abs = Math.abs(Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${sign}${m} min`;
  if (m === 0) return `${sign}${h} h`;
  return `${sign}${h} h ${m} min`;
}

export function formatMinutesBoth(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '—';
  const abs = Math.abs(Math.round(minutes));
  if (abs < 60) return formatMinutes(minutes);
  return `${formatMinutes(minutes)} (${minutes.toLocaleString()} min)`;
}

export function formatDelta(delta: number | null | undefined): string {
  if (delta === null || delta === undefined) return '—';
  if (delta === 0) return '0 min';
  return delta > 0 ? `+${formatMinutes(delta)}` : formatMinutes(delta);
}

export function formatIsoShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').replace(':00Z', ' UTC').replace('Z', ' UTC');
}

export function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = iso.match(/T(\d{2}:\d{2})/);
  return m ? `${m[1]} UTC` : iso;
}

export function stateLabel(state: string): string {
  const map: Record<string, string> = {
    DRAFT: 'Draft',
    PARALLEL: 'Parallel validation',
    NEEDS_REVIEW: 'Needs review',
    AWAITING_APPROVAL: 'Awaiting approval',
    STAGING: 'Staging replacements',
    ACTIVE: 'Active trial',
    EVALUATING: 'Evaluating cycle',
    RECOVERING: 'Recovering',
    REVIEWING_OUTCOME: 'Reviewing outcome',
    CLOSED: 'Closed',
    RESTORED: 'Restored',
    EXPIRED: 'Expired',
  };
  return map[state] ?? state;
}

export function stateTone(state: string): 'brand' | 'success' | 'warn' | 'danger' | 'discovery' {
  switch (state) {
    case 'ACTIVE':
    case 'CLOSED':
      return 'success';
    case 'RECOVERING':
    case 'RESTORED':
    case 'EXPIRED':
      return 'danger';
    case 'NEEDS_REVIEW':
    case 'AWAITING_APPROVAL':
    case 'STAGING':
      return 'warn';
    case 'PARALLEL':
      return 'discovery';
    default:
      return 'brand';
  }
}

export function actorShortName(
  participants: ReadonlyArray<{ actorId: string; displayName: string }>,
  actorId: string | null | undefined,
): string {
  if (!actorId) return 'Unassigned';
  const found = participants.find((p) => p.actorId === actorId);
  return found ? found.displayName : actorId;
}

export function subjectLabel(
  subjects: ReadonlyArray<{ id: string; key: string; label: string }>,
  subjectId: string,
): string {
  const found = subjects.find((s) => s.id === subjectId);
  return found ? `${found.label} (${found.key})` : subjectId;
}

export function scopeLabel(
  scopes: ReadonlyArray<{ id: string; label: string }>,
  scopeId: string,
): string {
  const found = scopes.find((s) => s.id === scopeId);
  return found ? found.label : scopeId;
}
