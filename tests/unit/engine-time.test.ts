import { describe, expect, it } from 'vitest';
import {
  buildPeriodWindow,
  buildWeeklyCalendar,
  deriveBaselineFromChangelog,
  isCloseDate,
  isInstantInWindow,
  normalizeAndOrderEvents,
  recovery,
} from '@subtract/engine';
import type { EventRecord } from '@subtract/contracts';

describe('Time, calendar, baseline reversal, and recovery scheduling', () => {
  it('enforces half-open boundary instants (previousCutoff, cutoff]', () => {
    const win = buildPeriodWindow('2026-10-16', '2026-10-09', { zone: 'UTC', cutoff: '13:00', delivery: '17:00' });
    expect(isInstantInWindow('2026-10-09T13:00:00Z', win)).toBe(false);
    expect(isInstantInWindow('2026-10-09T13:00:01Z', win)).toBe(true);
    expect(isInstantInWindow('2026-10-16T13:00:00Z', win)).toBe(true);
    expect(isInstantInWindow('2026-10-16T13:00:01Z', win)).toBe(false);
  });

  it('handles DST transitions by converting each boundary separately to UTC', () => {
    // America/New_York springs forward on 2026-03-08 (EST -5 -> EDT -4).
    const spring = buildPeriodWindow('2026-03-13', '2026-03-06', { zone: 'America/New_York', cutoff: '13:00', delivery: '17:00' });
    expect(spring.previousCutoff).toBe('2026-03-06T18:00:00Z'); // EST
    expect(spring.cutoff).toBe('2026-03-13T17:00:00Z'); // EDT

    // Falls back on 2026-11-01 (EDT -4 -> EST -5).
    const fall = buildPeriodWindow('2026-11-06', '2026-10-30', { zone: 'America/New_York', cutoff: '13:00', delivery: '17:00' });
    expect(fall.previousCutoff).toBe('2026-10-30T17:00:00Z'); // EDT
    expect(fall.cutoff).toBe('2026-11-06T18:00:00Z'); // EST
  });

  it('detects five-Friday months and January rollover correctly', () => {
    // October 2026 has 5 Fridays: 2, 9, 16, 23, 30.
    const oct = buildWeeklyCalendar('2026-10-02', 5, { zone: 'UTC', cutoff: '13:00', delivery: '17:00' });
    expect(oct.map((w) => w.isClose)).toEqual([false, false, false, false, true]);

    // December 25, 2026 -> +7 is January 1, 2027 (next month across year rollover!).
    expect(isCloseDate('2026-12-18', 'LAST_OCCURRENCE_OF_MONTH')).toBe(false);
    expect(isCloseDate('2026-12-25', 'LAST_OCCURRENCE_OF_MONTH')).toBe(true);
    expect(isCloseDate('2027-01-01', 'LAST_OCCURRENCE_OF_MONTH')).toBe(false);
  });

  it('reverses complete changelog for baseline and marks incomplete/continuity-broken fields unknown', () => {
    const events: EventRecord[] = [
      { id: 'e2', subjectId: 'A', source: 'jira', sourceRevision: 'r2', entryPosition: 0, field: 'promised', oldValue: '2026-12-15', newValue: '2026-12-20', observableAt: '2026-10-14T10:00:00Z', recordedAt: '2026-10-14T10:00:00Z', sourceSequence: 2, isIndependentAbsoluteObservation: false },
      { id: 'e1', subjectId: 'A', source: 'jira', sourceRevision: 'r1', entryPosition: 0, field: 'promised', oldValue: '2026-12-10', newValue: '2026-12-15', observableAt: '2026-10-11T10:00:00Z', recordedAt: '2026-10-11T10:00:00Z', sourceSequence: 1, isIndependentAbsoluteObservation: false },
    ];
    const ok = deriveBaselineFromChangelog({
      currentValues: { A: { promised: '2026-12-20' } },
      events,
      targetAsOf: '2026-10-09T13:00:00Z',
      changelogComplete: true,
      valueTypes: { promised: 'DATE' },
    });
    expect(ok.complete).toBe(true);
    expect(ok.values.A?.promised?.value).toBe('2026-12-10');

    const broken = deriveBaselineFromChangelog({
      currentValues: { A: { promised: '2026-12-99' } },
      events,
      targetAsOf: '2026-10-09T13:00:00Z',
      changelogComplete: true,
      valueTypes: { promised: 'DATE' },
    });
    expect(broken.complete).toBe(false);
    expect(broken.values.A?.promised?.unknown).toBe(true);

    const incomplete = deriveBaselineFromChangelog({
      currentValues: { A: { promised: '2026-12-20' } },
      events,
      targetAsOf: '2026-10-09T13:00:00Z',
      changelogComplete: false,
    });
    expect(incomplete.complete).toBe(false);
    expect(incomplete.values.A?.promised?.unknown).toBe(true);
  });

  it('deduplicates duplicate pages, orders out-of-order events, and flags ambiguous timestamps', () => {
    const ev = (id: string, rev: string, ts: string, seq: number | null): EventRecord => ({
      id,
      subjectId: 'A',
      source: 'jira',
      sourceRevision: rev,
      entryPosition: 0,
      field: 'status',
      oldValue: 'Green',
      newValue: 'Blocked',
      observableAt: ts,
      recordedAt: ts,
      sourceSequence: seq,
      isIndependentAbsoluteObservation: false,
    });
    const dup = ev('e1', 'r1', '2026-10-12T10:00:00Z', 1);
    const res = normalizeAndOrderEvents([
      ev('e3', 'r3', '2026-10-13T10:00:00Z', null),
      ev('e2', 'r2', '2026-10-13T10:00:00Z', null),
      dup,
      { ...dup }, // duplicate page
    ]);
    expect(res.duplicateCount).toBe(1);
    expect(res.ordered[0]?.id).toBe('e1');
    expect(res.ambiguous).toHaveLength(1);
    expect(res.ambiguous[0]?.eventIds).toEqual(['e2', 'e3']);
  });

  it('backward-schedules fallback: 17:00 deadline - 15 buffer - 45 review - 60 West prep = 15:00 (§11)', () => {
    const policy = {
      bufferMinutes: 15,
      verificationMinutes: 0,
      leadCheckOffsetMinutes: 15,
      backupOwnerId: 'backup',
      manualFallbackInstruction: 'Call Maya',
      workingWindowStart: '08:00',
      workingWindowEnd: '18:00',
    };
    const dec = recovery(
      {
        deliveryDeadline: '2026-12-04T17:00:00Z',
        zone: 'UTC',
        steps: [
          { stepId: 'west-full', label: 'West prep', owner: 'maya', elapsedMinutes: 60, prerequisiteIds: [], available: true },
          { stepId: 'review', label: 'History review', owner: 'jordan', elapsedMinutes: 45, prerequisiteIds: ['west-full'], available: true },
        ],
        policy,
      },
      { backupOwnerId: 'backup', backupAvailable: true },
      '2026-12-04T13:30:00Z',
    );
    expect(dec.status).toBe('OPEN');
    expect(dec.canRecover).toBe(true);
    expect(dec.latestFallbackStart).toBe('2026-12-04T15:00:00Z');
    expect(dec.checkGateAt).toBe('2026-12-04T14:45:00Z');
    expect(dec.marginMinutes).toBe(90);

    // At 15:01 -> WINDOW_CLOSED
    const late = recovery(
      {
        deliveryDeadline: '2026-12-04T17:00:00Z',
        zone: 'UTC',
        steps: [
          { stepId: 'west-full', label: 'West prep', owner: 'maya', elapsedMinutes: 60, prerequisiteIds: [], available: true },
          { stepId: 'review', label: 'History review', owner: 'jordan', elapsedMinutes: 45, prerequisiteIds: ['west-full'], available: true },
        ],
        policy,
      },
      { backupOwnerId: 'backup', backupAvailable: true },
      '2026-12-04T15:01:00Z',
    );
    expect(late.status).toBe('WINDOW_CLOSED');
    expect(late.escalate).toBe(true);

    // Backup unavailable
    const noBackup = recovery(
      { deliveryDeadline: '2026-12-04T17:00:00Z', zone: 'UTC', steps: [], policy },
      { backupOwnerId: 'backup', backupAvailable: false },
      '2026-12-04T13:00:00Z',
    );
    expect(noBackup.status).toBe('BACKUP_UNAVAILABLE');
    expect(noBackup.escalate).toBe(true);

    // Source unavailable
    const noSource = recovery(
      { deliveryDeadline: '2026-12-04T17:00:00Z', zone: 'UTC', steps: [], policy, sourceUnavailable: true, sourceUnavailableReason: 'Account log offline' },
      { backupOwnerId: 'backup', backupAvailable: true },
      '2026-12-04T13:00:00Z',
    );
    expect(noSource.status).toBe('SOURCE_UNAVAILABLE');
    expect(noSource.escalate).toBe(true);
  });
});
