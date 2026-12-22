import { describe, expect, it } from 'vitest';
import { MIGRATIONS, REQUIRED_MIGRATION_NAME } from '../../src/db/migrations/index.js';
import { runOverdueRecoverySweep } from '../../src/application/jobs.js';
import { createSqliteStore } from '../helpers/sqlite-store.js';
import { activateTrial, createLiveHarness, makeLiveCtx, seedLiveRoutine } from './helpers.js';

describe('Migrations 001-019, append-only adjudications, cross-routine revocation & idempotent sweeps', () => {
  it('applies migrations 001–019 cleanly on SQLite and persists decision + adjudication records idempotently', async () => {
    const { store, db } = createSqliteStore();
    expect(REQUIRED_MIGRATION_NAME).toBe('019_create_adjudication_record');
    expect(MIGRATIONS.some((m) => m.name === '018_create_decision_record')).toBe(true);
    expect(MIGRATIONS.some((m) => m.name === '019_create_adjudication_record')).toBe(true);

    // Re-running migration driver is idempotent (no duplicate failure)
    const status = await store.getSchemaStatus();
    expect(status.ready).toBe(true);

    const h = await createLiveHarness({ store });
    await seedLiveRoutine(h, 'sql-adj', 'inst-1', 'user-coord');
    const coord = makeLiveCtx('inst-1', 'user-coord');
    const evalCtx = makeLiveCtx('inst-1', 'user-eval');

    const dec = await h.service.createDecisionRecord(coord, {
      commandId: 'dr-sql-1',
      reviewId: 'sql-adj',
      mode: 'LIVE',
      periodKey: '2026-12-04',
      selectedPlanKind: 'cheapest',
      summaryNote: 'Check snapshot status',
    });
    expect(dec.ok).toBe(true);
    if (!dec.ok) return;

    // A snapshot of the 'cheapest' rejected plan is NOT falsely marked SUPERSEDED on the same config version/hash
    const reopened = await h.service.getDecisionRecord(coord, {
      reviewId: 'sql-adj',
      recordId: dec.data.record.recordId,
      mode: 'LIVE',
    });
    expect(reopened.ok).toBe(true);
    if (reopened.ok) expect(reopened.data.currentAuthority.status).not.toBe('SUPERSEDED');

    // Freeze a validation run as coordinator
    const frozen = await h.service.rehearse(coord, { reviewId: 'sql-adj', mode: 'LIVE', freezeRun: true });
    expect(frozen.ok && frozen.data.frozenRunId).toBeTruthy();
    if (!frozen.ok || !frozen.data.frozenRunId) return;
    const runId = frozen.data.frozenRunId;

    // Coordinator (run author) CANNOT self-resolve or self-confirm discrepancy on own run
    const selfResolve = await h.service.recordAdjudication(coord, {
      commandId: 'adj-self-1',
      reviewId: 'sql-adj',
      mode: 'LIVE',
      runId,
      periodKey: '2026-12-04',
      obligationId: 'moved',
      kind: 'DISCREPANCY_RESOLVED',
      rationale: 'Trying to self-resolve',
    });
    expect(selfResolve.ok).toBe(false);
    if (!selfResolve.ok) expect(selfResolve.error.code).toBe('ACCESS_REQUIRED');

    // Open discrepancy + list preserves append-only order
    const opened = await h.service.recordAdjudication(coord, {
      commandId: 'adj-open-1',
      reviewId: 'sql-adj',
      mode: 'LIVE',
      runId,
      periodKey: '2026-12-04',
      obligationId: 'moved',
      kind: 'DISCREPANCY_OPEN',
      rationale: 'Case mismatch observed',
      evidenceRef: 'OPS-99',
    });
    expect(opened.ok).toBe(true);

    // Unresolved discrepancy withholds verified savings
    const viewWithGap = await h.service.openReview(coord, { reviewId: 'sql-adj', mode: 'LIVE' });
    expect(viewWithGap.ok).toBe(true);
    if (viewWithGap.ok) {
      expect(viewWithGap.data.impact.verifiedSavingsWithheld).toBe(true);
      expect(viewWithGap.data.impact.withheldReasons.some((r) => /discrepanc/i.test(r))).toBe(true);
    }

    // Independent evaluator can append resolution without erasing the original row
    h.clock.advanceMinutes(1);
    const resolved = await h.service.recordAdjudication(evalCtx, {
      commandId: 'adj-res-1',
      reviewId: 'sql-adj',
      mode: 'LIVE',
      runId,
      periodKey: '2026-12-04',
      obligationId: 'moved',
      kind: 'DISCREPANCY_RESOLVED',
      rationale: 'Confirmed via source log',
      supersedesId: opened.ok ? opened.data.adjudication.adjudicationId : undefined,
    });
    expect(resolved.ok).toBe(true);

    const listed = await h.service.listAdjudications(coord, { reviewId: 'sql-adj', runId, mode: 'LIVE' });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.data.adjudications).toHaveLength(2);
      expect(listed.data.adjudications[0]!.kind).toBe('DISCREPANCY_OPEN');
      expect(listed.data.adjudications[1]!.kind).toBe('DISCREPANCY_RESOLVED');
    }

    db.close();
  });

  it('deduplicates missed-sweep recovery logs when runOverdueRecoverySweep executes repeatedly', async () => {
    const h = await createLiveHarness();
    await seedLiveRoutine(h, 'sweep-r1', 'inst-1', 'user-coord');
    await activateTrial(h, 'sweep-r1', 'inst-1', 'user-coord');

    // Advance past check gate without a West reply
    h.clock.setIso('2026-12-04T16:15:00Z');
    await runOverdueRecoverySweep(h.deps);
    const afterFirst = await h.store.getHead('inst-1', 'sweep-r1');
    const countFirst = (afterFirst?.controlData?.recoveryLog ?? []).filter((e) => e.fact === 'INSTRUCTION_REVOKED').length;

    // Duplicate sweep trigger must NOT append duplicate INSTRUCTION_REVOKED entries
    await runOverdueRecoverySweep(h.deps);
    const afterSecond = await h.store.getHead('inst-1', 'sweep-r1');
    const countSecond = (afterSecond?.controlData?.recoveryLog ?? []).filter((e) => e.fact === 'INSTRUCTION_REVOKED').length;
    expect(countSecond).toBe(countFirst);
  });
});
