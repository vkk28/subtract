import type { EffortEntry } from '@subtract/contracts';

// The installation-wide entry primary key serializes each revision, including
// concurrent attempts to charge the same Jira work to a second review.
export function currentEffort(history: EffortEntry[]): EffortEntry[] {
  const latest = new Map<string, EffortEntry>();
  for (const row of history) {
    const version = /^jira-worklog:([^:]+:[^:]+):(\d+)$/.exec(row.sourceKey);
    if (!version) {
      latest.set(row.id, row);
      continue;
    }
    const key = 'log:' + version[1];
    const prior = latest.get(key);
    if (!prior || Number(version[2]) > Number(prior.sourceKey.split(':').at(-1))) latest.set(key, row);
  }
  return [...latest.values()];
}
