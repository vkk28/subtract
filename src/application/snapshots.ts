import type { SnapshotPayload, TrialStore } from './ports';

/**
 * Planning always uses the latest COMPLETE snapshot; a partial refresh never replaces it (it stays
 * visible as the latest attempt). Falls back to the newest attempt only when nothing complete exists.
 */
export async function getPlanningSnapshot(store: TrialStore, tenantKey: string, routineId: string): Promise<SnapshotPayload | null> {
  const all = await store.listSnapshots(tenantKey, routineId);
  return all.find((s) => s.completeness === 'COMPLETE') ?? all[0] ?? null;
}
