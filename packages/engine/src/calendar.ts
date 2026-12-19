import { DateTime } from 'luxon';
import type { PeriodWindow, RecoveryPolicy } from '@subtract/contracts';
import type { RecoveryDecision, RecoveryResources, RecoveryScheduleInput, RecoveryScheduleStep } from './types';

export function parseLocalTime(hhmm: string): { hour: number; minute: number } {
  const parts = hhmm.split(':');
  const hour = Number(parts[0]);
  const minute = Number(parts[1]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error(`Invalid local time: ${hhmm}`);
  }
  return { hour, minute };
}

export function localDateTimeToUtc(localDate: string, localTime: string, zone: string): string {
  const [yStr, mStr, dStr] = localDate.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const { hour, minute } = parseLocalTime(localTime);
  const dt = DateTime.fromObject({ year, month, day, hour, minute, second: 0, millisecond: 0 }, { zone });
  if (!dt.isValid) {
    throw new Error(`Invalid local datetime ${localDate}T${localTime} in zone ${zone}: ${dt.invalidReason ?? 'unknown'}`);
  }
  return dt.toUTC().toISO({ suppressMilliseconds: true })!;
}

export function addDaysLocal(localDate: string, days: number): string {
  const dt = DateTime.fromISO(localDate, { zone: 'UTC' });
  if (!dt.isValid) {
    throw new Error(`Invalid local date: ${localDate}`);
  }
  return dt.plus({ days }).toISODate()!;
}

export function isCloseDate(
  localDate: string,
  closeRule: 'LAST_OCCURRENCE_OF_MONTH' | 'NONE' | 'EXPLICIT',
  explicitCloseDates: ReadonlyArray<string> = [],
): boolean {
  if (closeRule === 'NONE') return false;
  if (closeRule === 'EXPLICIT') return explicitCloseDates.includes(localDate);
  const dt = DateTime.fromISO(localDate, { zone: 'UTC' });
  if (!dt.isValid) throw new Error(`Invalid local date: ${localDate}`);
  const next = dt.plus({ days: 7 });
  return next.month !== dt.month;
}

/** Whole days between two local dates (b - a). */
export function daysBetweenLocal(a: string, b: string): number {
  const da = DateTime.fromISO(a, { zone: 'UTC' });
  const db = DateTime.fromISO(b, { zone: 'UTC' });
  if (!da.isValid || !db.isValid) throw new Error(`Invalid local date: ${a} / ${b}`);
  return Math.round(db.diff(da, 'days').days);
}

export interface RequirementApplicabilityInput {
  closeOnly?: boolean;
  ordinaryOnly?: boolean;
  schedule?: {
    kind: 'EVERY_OCCURRENCE' | 'BIWEEKLY' | 'CLOSE_ONLY' | 'ORDINARY_ONLY' | 'EXPLICIT_DATES';
    anchorDate?: string;
    dates?: ReadonlyArray<string>;
    exceptDates?: ReadonlyArray<string>;
  };
}

/**
 * Resolves whether a requirement applies on one occurrence (local date in the routine's zone).
 * A schedule takes precedence over the legacy closeOnly/ordinaryOnly flags.
 * BIWEEKLY without an anchor and EXPLICIT_DATES without dates never apply (callers must
 * ask for the missing anchor or dates instead of guessing).
 */
export function requirementAppliesOn(req: RequirementApplicabilityInput, localDate: string, isClose: boolean): boolean {
  const s = req.schedule;
  if (!s) {
    if (req.closeOnly && !isClose) return false;
    if (req.ordinaryOnly && isClose) return false;
    return true;
  }
  if (s.exceptDates?.includes(localDate)) return false;
  switch (s.kind) {
    case 'EVERY_OCCURRENCE':
      return true;
    case 'CLOSE_ONLY':
      return isClose;
    case 'ORDINARY_ONLY':
      return !isClose;
    case 'EXPLICIT_DATES':
      return (s.dates ?? []).includes(localDate);
    case 'BIWEEKLY': {
      if (!s.anchorDate) return false;
      const d = daysBetweenLocal(s.anchorDate, localDate);
      return d % 14 === 0;
    }
    default:
      return false;
  }
}

/** Validates a schedule and returns the clarification needed, if any. */
export function scheduleClarification(schedule: RequirementApplicabilityInput['schedule']): string | null {
  if (!schedule) return null;
  if (schedule.kind === 'BIWEEKLY' && !schedule.anchorDate) {
    return 'A biweekly request needs an anchor date: which occurrence is the first one?';
  }
  if (schedule.kind === 'EXPLICIT_DATES' && (schedule.dates ?? []).length === 0) {
    return 'An ad hoc request needs the explicit dates it applies to.';
  }
  return null;
}

/**
 * Finds the scheduled occurrence that a visit on `localDate` belongs to: the next occurrence of
 * `dayOfWeek` on or after the date (a Wednesday visit resolves to that week's Friday).
 */
export function resolveOccurrenceDate(localDate: string, dayOfWeek = 5): string {
  const dt = DateTime.fromISO(localDate, { zone: 'UTC' });
  if (!dt.isValid) throw new Error(`Invalid local date: ${localDate}`);
  const diff = (dayOfWeek - dt.weekday + 7) % 7;
  return dt.plus({ days: diff }).toISODate()!;
}

/** Converts a UTC instant to the local calendar date in `zone`. */
export function localDateInZone(instantIso: string, zone: string): string {
  const dt = DateTime.fromISO(instantIso, { zone: 'UTC' }).setZone(zone);
  if (!dt.isValid) throw new Error(`Invalid instant ${instantIso} or zone ${zone}`);
  return dt.toISODate()!;
}

export interface CalendarOptions {
  zone: string;
  cutoff: string;
  delivery: string;
  dayOfWeek?: number; // ISO 1=Mon..7=Sun, default 5=Fri
  closeRule?: 'LAST_OCCURRENCE_OF_MONTH' | 'NONE' | 'EXPLICIT';
  explicitCloseDates?: ReadonlyArray<string>;
}

export function buildPeriodWindow(
  localDate: string,
  previousLocalDate: string,
  opts: CalendarOptions,
  isCloseOverride?: boolean,
): PeriodWindow {
  const closeRule = opts.closeRule ?? 'LAST_OCCURRENCE_OF_MONTH';
  const previousCutoff = localDateTimeToUtc(previousLocalDate, opts.cutoff, opts.zone);
  const cutoff = localDateTimeToUtc(localDate, opts.cutoff, opts.zone);
  const deliveryDeadline = localDateTimeToUtc(localDate, opts.delivery, opts.zone);
  if (Date.parse(cutoff) <= Date.parse(previousCutoff)) {
    throw new Error(`Invalid period window: cutoff ${cutoff} must be strictly after previousCutoff ${previousCutoff}`);
  }
  const isClose =
    typeof isCloseOverride === 'boolean'
      ? isCloseOverride
      : isCloseDate(localDate, closeRule, opts.explicitCloseDates ?? []);
  return {
    key: localDate,
    localDate,
    previousCutoff,
    cutoff,
    deliveryDeadline,
    isClose,
    zone: opts.zone,
  };
}

/**
 * Computes successive occurrences of dayOfWeek starting on or after startDate.
 */
export function buildWeeklyCalendar(startDate: string, count: number, opts: CalendarOptions): PeriodWindow[] {
  if (count <= 0) return [];
  const targetDow = opts.dayOfWeek ?? 5;
  let current = DateTime.fromISO(startDate, { zone: 'UTC' });
  if (!current.isValid) throw new Error(`Invalid startDate: ${startDate}`);
  const diff = (targetDow - current.weekday + 7) % 7;
  current = current.plus({ days: diff });

  const windows: PeriodWindow[] = [];
  for (let i = 0; i < count; i++) {
    const localDate = current.toISODate()!;
    const prevDate = current.minus({ days: 7 }).toISODate()!;
    windows.push(buildPeriodWindow(localDate, prevDate, opts));
    current = current.plus({ days: 7 });
  }
  return windows;
}

/** Half-open interval (previousCutoff, cutoff]. */
export function isInstantInWindow(instantIso: string, window: Pick<PeriodWindow, 'previousCutoff' | 'cutoff'>): boolean {
  const t = Date.parse(instantIso);
  const prev = Date.parse(window.previousCutoff);
  const cut = Date.parse(window.cutoff);
  if (Number.isNaN(t) || Number.isNaN(prev) || Number.isNaN(cut)) return false;
  return t > prev && t <= cut;
}

/**
 * Subtract working minutes moving backward while respecting daily working window in `zone`.
 */
export function subtractWorkingMinutes(endUtcIso: string, minutes: number, zone: string, policy: RecoveryPolicy): string {
  if (minutes <= 0) {
    return DateTime.fromISO(endUtcIso, { zone: 'UTC' }).toISO({ suppressMilliseconds: true })!;
  }
  const startClock = parseLocalTime(policy.workingWindowStart);
  const endClock = parseLocalTime(policy.workingWindowEnd);
  const dayStartMin = startClock.hour * 60 + startClock.minute;
  const dayEndMin = endClock.hour * 60 + endClock.minute;
  const hasBoundedDay = dayEndMin > dayStartMin && dayEndMin - dayStartMin < 24 * 60;

  let cursor = DateTime.fromISO(endUtcIso, { zone: 'UTC' }).setZone(zone);
  if (!hasBoundedDay) {
    return cursor.minus({ minutes }).toUTC().toISO({ suppressMilliseconds: true })!;
  }

  let remaining = minutes;
  let guard = 0;
  while (remaining > 0 && guard < 400) {
    guard++;
    const winStart = cursor.set({ hour: startClock.hour, minute: startClock.minute, second: 0, millisecond: 0 });
    const winEnd = cursor.set({ hour: endClock.hour, minute: endClock.minute, second: 0, millisecond: 0 });

    if (cursor > winEnd) {
      cursor = winEnd;
    } else if (cursor <= winStart) {
      cursor = cursor.minus({ days: 1 }).set({ hour: endClock.hour, minute: endClock.minute, second: 0, millisecond: 0 });
      continue;
    }

    const availableInDay = Math.floor(cursor.diff(winStart, 'minutes').minutes);
    if (availableInDay <= 0) {
      cursor = cursor.minus({ days: 1 }).set({ hour: endClock.hour, minute: endClock.minute, second: 0, millisecond: 0 });
      continue;
    }

    const take = Math.min(remaining, availableInDay);
    cursor = cursor.minus({ minutes: take });
    remaining -= take;
  }

  return cursor.toUTC().toISO({ suppressMilliseconds: true })!;
}

/**
 * Backward-schedules required recovery steps from deliveryDeadline, respecting
 * prerequisite dependencies, elapsed durations, actor serialization (capacity 1 by default),
 * verification time, working window, and buffer.
 */
export function recovery(
  schedule: RecoveryScheduleInput,
  resources: RecoveryResources,
  nowIso: string,
): RecoveryDecision {
  const reasons: string[] = [];
  const stepMap = new Map<string, RecoveryScheduleStep>();
  for (const s of schedule.steps) {
    stepMap.set(s.stepId, s);
  }

  const dependents = new Map<string, string[]>();
  const outDegree = new Map<string, number>();
  for (const s of schedule.steps) {
    dependents.set(s.stepId, []);
    outDegree.set(s.stepId, 0);
  }
  for (const s of schedule.steps) {
    for (const pre of s.prerequisiteIds) {
      if (stepMap.has(pre)) {
        dependents.get(pre)!.push(s.stepId);
        outDegree.set(pre, (outDegree.get(pre) ?? 0) + 1);
      }
    }
  }

  // Reserve buffer + verification time immediately before delivery deadline.
  const fixedTailMinutes = schedule.policy.bufferMinutes + schedule.policy.verificationMinutes;
  const finishAnchor = subtractWorkingMinutes(schedule.deliveryDeadline, fixedTailMinutes, schedule.zone, schedule.policy);

  // Reverse topological order (from sinks back to prerequisites), breaking ties stably by stepId.
  const queue: string[] = [];
  for (const [id, deg] of outDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  queue.sort();

  const latestStartMs = new Map<string, number>();
  const latestFinishMs = new Map<string, number>();
  // Track per-owner already-booked earliest start times to serialize if capacity == 1.
  const ownerBookedStarts = new Map<string, number[]>();
  const unavailableActors = new Set(resources.unavailableActors ?? []);
  const unavailableSteps: string[] = [];

  const processed: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    const step = stepMap.get(id)!;
    processed.push(id);

    if (!step.available || unavailableActors.has(step.owner)) {
      unavailableSteps.push(step.stepId);
    }

    const deps = dependents.get(id) ?? [];
    let lfMs = Date.parse(finishAnchor);
    for (const depId of deps) {
      const depStart = latestStartMs.get(depId);
      if (depStart !== undefined && depStart < lfMs) {
        lfMs = depStart;
      }
    }

    const capacity = resources.ownerCapacityByActor?.[step.owner] ?? 1;
    const booked = ownerBookedStarts.get(step.owner) ?? [];
    if (capacity <= 1 && booked.length > 0) {
      const earliestBooked = Math.min(...booked);
      if (earliestBooked < lfMs) {
        lfMs = earliestBooked;
      }
    }

    const lfIso = new Date(lfMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const lsIso = subtractWorkingMinutes(lfIso, step.elapsedMinutes, schedule.zone, schedule.policy);
    const lsMs = Date.parse(lsIso);
    latestFinishMs.set(id, lfMs);
    latestStartMs.set(id, lsMs);
    booked.push(lsMs);
    ownerBookedStarts.set(step.owner, booked);

    for (const pre of step.prerequisiteIds) {
      if (!stepMap.has(pre)) continue;
      const nextDeg = (outDegree.get(pre) ?? 1) - 1;
      outDegree.set(pre, nextDeg);
      if (nextDeg === 0) {
        queue.push(pre);
        queue.sort();
      }
    }
  }

  let earliestStartMs = Date.parse(finishAnchor);
  for (const ms of latestStartMs.values()) {
    if (ms < earliestStartMs) earliestStartMs = ms;
  }

  const latestFallbackStart = new Date(earliestStartMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const checkGateAt = subtractWorkingMinutes(
    latestFallbackStart,
    schedule.policy.leadCheckOffsetMinutes,
    schedule.zone,
    schedule.policy,
  );
  const nowMs = Date.parse(nowIso);
  const marginMinutes = Math.floor((earliestStartMs - nowMs) / 60_000);
  const totalCriticalPathMinutes = Math.max(0, Math.round((Date.parse(schedule.deliveryDeadline) - earliestStartMs) / 60_000));

  const stepDeadlines = processed
    .map((id) => {
      const step = stepMap.get(id)!;
      return {
        stepId: id,
        label: step.label,
        owner: step.owner,
        latestStart: new Date(latestStartMs.get(id)!).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        latestFinish: new Date(latestFinishMs.get(id)!).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        elapsedMinutes: step.elapsedMinutes,
      };
    })
    .sort((a, b) => Date.parse(a.latestStart) - Date.parse(b.latestStart) || a.stepId.localeCompare(b.stepId));

  let status: RecoveryDecision['status'] = 'OPEN';
  let canRecover = true;
  let escalate = false;

  if (schedule.sourceUnavailable) {
    status = 'SOURCE_UNAVAILABLE';
    canRecover = false;
    escalate = true;
    reasons.push(schedule.sourceUnavailableReason ?? 'Authoritative source is unavailable; mark delivery at risk and escalate.');
  } else if (nowMs > earliestStartMs) {
    status = 'WINDOW_CLOSED';
    canRecover = false;
    escalate = true;
    reasons.push(`Recovery window closed at ${latestFallbackStart} (${Math.abs(marginMinutes)} min overdue).`);
  } else if (!resources.backupAvailable || unavailableActors.has(resources.backupOwnerId)) {
    status = 'BACKUP_UNAVAILABLE';
    canRecover = false;
    escalate = true;
    reasons.push(`Assigned recovery backup (${resources.backupOwnerId}) is unavailable.`);
  } else if (unavailableSteps.length > 0) {
    status = 'BACKUP_UNAVAILABLE';
    canRecover = false;
    escalate = true;
    reasons.push(`Required recovery step(s) unavailable: ${unavailableSteps.join(', ')}.`);
  } else if (nowMs >= Date.parse(checkGateAt)) {
    status = 'CHECK_DUE';
    canRecover = true;
    escalate = false;
    reasons.push(`Staffed recovery check is due now (${marginMinutes} min until latest fallback start).`);
  } else {
    reasons.push(`Recovery window open; ${marginMinutes} min remaining before latest fallback start.`);
  }

  return {
    status,
    canRecover,
    escalate,
    latestFallbackStart,
    checkGateAt,
    deliveryDeadline: schedule.deliveryDeadline,
    now: nowIso,
    marginMinutes,
    totalCriticalPathMinutes,
    stepDeadlines,
    reasons,
    manualFallbackInstruction:
      schedule.policy.manualFallbackInstruction ||
      `Contact backup owner (${resources.backupOwnerId}) before ${latestFallbackStart} to restore full steps independently of Forge scheduling.`,
  };
}
