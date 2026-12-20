import type { EventRecord, JobCheckpoint, PeriodSpec, PeriodWindow, RoutineConfig, Subject } from '@subtract/contracts';
import { addDaysLocal, buildPeriodWindow, deriveBaselineFromChangelog, isInstantInWindow } from '@subtract/engine';
import { AppError } from './errors';
import { digestCanonical } from './hashing';
import type { CapturePart, JiraChangelogPage, JiraSearchPage, JiraWorklogRecord, SnapshotPayload, TrialStore, WorkSource } from './ports';

/**
 * Resumable, bounded capture (R02, §4). Every issue page, changelog page and worklog page is persisted
 * under one capture ID before the cursor advances, so a reload resumes exactly this capture. A snapshot
 * is published only after verifying contiguous parts, complete iteration, the population and digest.
 */

export const CAPTURE_PAGE_SIZE = 50;
export const MANAGED_LABEL = 'subtract-managed';
export const MULTI_VALUE_SEPARATOR = '|';

type CaptureState = NonNullable<JobCheckpoint['capture']>;

interface IssuesPayload {
  issues: JiraSearchPage['issues'];
  isLast: boolean;
  total: number | null;
}
interface ChangelogPayload {
  issueIds: string[];
  events: EventRecord[];
  missingIssueIds: string[];
  deniedIssueIds: string[];
}
interface WorklogPayload {
  issueId: string;
  worklogs: JiraWorklogRecord[];
}
interface RecheckPayload {
  issues: JiraSearchPage['issues'];
  events: EventRecord[];
  complete: boolean;
}

export function buildCaptureQueryDigest(q: { projectKeys: string[]; explicitIssueIds: string[]; fieldIds: string[]; historyWeeks: number }): string {
  return digestCanonical({
    projectKeys: [...q.projectKeys].sort(),
    explicitIssueIds: [...q.explicitIssueIds].sort(),
    fieldIds: [...q.fieldIds].sort(),
    historyWeeks: q.historyWeeks,
  });
}

async function savePart(store: TrialStore, tenantKey: string, routineId: string, c: CaptureState, kind: CapturePart['kind'], partNumber: number, payload: unknown, itemCount: number, cursorIn: string | null, cursorOut: string | null, nowIso: string) {
  await store.saveCapturePart(tenantKey, {
    captureId: c.captureId,
    routineId,
    kind,
    partNumber,
    cursorIn,
    cursorOut,
    itemCount,
    digest: digestCanonical(payload),
    payload,
    createdAt: nowIso,
  });
}

/**
 * Runs up to `maxCalls` source calls for a capture and returns the updated checkpoint. The checkpoint is
 * saved after every call so an interrupted invocation resumes from the last persisted part.
 */
export async function runCaptureSteps(params: {
  store: TrialStore;
  workSource: WorkSource;
  tenantKey: string;
  actorId: string;
  config: RoutineConfig;
  job: JobCheckpoint;
  nowIso: string;
  maxCalls?: number;
}): Promise<JobCheckpoint> {
  const { store, workSource, tenantKey, actorId, config, nowIso } = params;
  const job: JobCheckpoint = JSON.parse(JSON.stringify(params.job)) as JobCheckpoint;
  const c = job.capture!;
  const maxCalls = params.maxCalls ?? 8;
  let calls = 0;
  const persist = async () => {
    job.updatedAt = nowIso;
    job.processedCount = c.counts.issues;
    job.totalCount = c.expectedTotal ?? undefined;
    job.cursor = c.issueCursor;
    await store.saveJobCheckpoint(tenantKey, job);
  };

  try {
    while (calls < maxCalls && (c.phase === 'ISSUES' || c.phase === 'CHANGELOG' || c.phase === 'WORKLOG')) {
      if (c.pendingChangelogIssueIds.length > 0) {
        c.phase = 'CHANGELOG';
        const cursorIn = c.changelogCursor;
        const page: JiraChangelogPage = await workSource.bulkFetchChangelogs({
          actorId,
          issueIds: c.pendingChangelogIssueIds,
          fieldIds: c.changelogFieldIds,
          nextPageToken: cursorIn,
        });
        calls++;
        const payload: ChangelogPayload = {
          issueIds: [...c.pendingChangelogIssueIds],
          events: page.events,
          missingIssueIds: page.missingIssueIds,
          deniedIssueIds: page.deniedIssueIds,
        };
        await savePart(store, tenantKey, config.id, c, 'CHANGELOG', c.changelogPart, payload, page.events.length, cursorIn, page.nextPageToken, nowIso);
        c.changelogPart++;
        c.counts.events += page.events.length;
        if (page.nextPageToken) {
          if (c.seenChangelogCursors.includes(page.nextPageToken)) {
            c.reasons.push('Jira repeated a changelog page cursor; the capture stopped to avoid an endless loop.');
            c.pendingChangelogIssueIds = [];
            c.changelogCursor = null;
            c.issuesDone = true;
            c.phase = 'FINALIZE';
          } else {
            c.seenChangelogCursors.push(page.nextPageToken);
            c.changelogCursor = page.nextPageToken;
          }
        } else {
          c.pendingChangelogIssueIds = [];
          c.changelogCursor = null;
          c.phase = c.issuesDone && c.pendingWorklogIssueIds.length === 0 ? 'FINALIZE' : c.pendingWorklogIssueIds.length > 0 ? 'WORKLOG' : 'ISSUES';
        }
        await persist();
        continue;
      }
      if (c.pendingWorklogIssueIds.length > 0) {
        c.phase = 'WORKLOG';
        const issueId = c.pendingWorklogIssueIds[0]!;
        const logs = await workSource.getWorklogs({ actorId, issueId });
        calls++;
        const payload: WorklogPayload = { issueId, worklogs: logs };
        await savePart(store, tenantKey, config.id, c, 'WORKLOG', c.worklogPart, payload, logs.length, null, null, nowIso);
        c.worklogPart++;
        c.counts.worklogs += logs.length;
        c.pendingWorklogIssueIds = c.pendingWorklogIssueIds.slice(1);
        if (c.pendingWorklogIssueIds.length === 0) c.phase = c.issuesDone ? 'FINALIZE' : 'ISSUES';
        await persist();
        continue;
      }
      if (!c.issuesDone) {
        c.phase = 'ISSUES';
        const cursorIn = c.issueCursor;
        const page = await workSource.searchIssuesPage({
          actorId,
          projectKeys: c.projectKeys,
          explicitIssueIds: c.explicitIssueIds.length ? c.explicitIssueIds : undefined,
          fields: c.fieldIds,
          nextPageToken: cursorIn,
          maxResults: CAPTURE_PAGE_SIZE,
        });
        calls++;
        const payload: IssuesPayload = { issues: page.issues, isLast: page.isLast || !page.nextPageToken, total: page.total ?? null };
        await savePart(store, tenantKey, config.id, c, 'ISSUES', c.issuePage, payload, page.issues.length, cursorIn, page.nextPageToken, nowIso);
        c.issuePage++;
        const readable = page.issues.filter((i) => !i.restricted && !(i.labels ?? []).includes(MANAGED_LABEL));
        c.counts.issues += page.issues.length;
        c.counts.restricted += page.issues.filter((i) => i.restricted).length;
        c.counts.managedExcluded += page.issues.filter((i) => !i.restricted && (i.labels ?? []).includes(MANAGED_LABEL)).length;
        c.pendingChangelogIssueIds = readable.map((i) => i.id);
        c.changelogCursor = null;
        c.pendingWorklogIssueIds = c.includeWorklogs ? readable.map((i) => i.id) : [];
        if (page.total !== undefined) c.expectedTotal = page.total;
        if (page.isLast || !page.nextPageToken) {
          c.issuesDone = true;
          c.issueCursor = null;
        } else if (job.seenCursors.includes(page.nextPageToken)) {
          c.reasons.push('Jira repeated an issue page cursor; the capture stopped to avoid an endless loop.');
          c.issuesDone = true;
          c.issueCursor = null;
        } else {
          job.seenCursors = [...job.seenCursors, page.nextPageToken];
          c.issueCursor = page.nextPageToken;
        }
        if (c.pendingChangelogIssueIds.length === 0 && c.pendingWorklogIssueIds.length === 0 && c.issuesDone) c.phase = 'FINALIZE';
        await persist();
        continue;
      }
      c.phase = 'FINALIZE';
    }
    if (c.phase === 'ISSUES' && c.issuesDone && c.pendingChangelogIssueIds.length === 0 && c.pendingWorklogIssueIds.length === 0) {
      c.phase = 'FINALIZE';
    }
    job.status = c.phase === 'FINALIZE' ? 'IN_PROGRESS' : 'IN_PROGRESS';
    job.lastError = undefined;
    await persist();
    return job;
  } catch (err) {
    const code = err instanceof AppError ? err.code : 'INTERNAL_ERROR';
    if (code === 'ACCESS_REQUIRED') {
      c.reasons.push('Source access changed during capture; the capture cannot complete for this actor.');
      c.phase = 'DONE';
      c.completeness = 'PARTIAL_ACCESS';
      job.status = 'FAILED';
      job.lastError = 'Access to the source changed during capture.';
    } else {
      // Throttling, timeouts and transient failures keep the capture resumable from the last saved part.
      job.retryCount += 1;
      job.status = 'IN_PROGRESS';
      job.lastError = code === 'RATE_LIMITED' ? 'Jira is throttling requests; resume shortly.' : 'A source call did not complete; resume to continue from the last saved page.';
    }
    await persist();
    return job;
  }
}

function splitMulti(value: string | null | undefined): string[] {
  if (!value) return [];
  return value.split(MULTI_VALUE_SEPARATOR).map((v) => v.trim()).filter(Boolean);
}

/** Maps an issue's raw group field (single or multi-value, possibly renamed) to configured groups. */
export function resolveGroupsForIssue(config: RoutineConfig, raw: string | null | undefined): string[] {
  const values = splitMulti(raw).map((v) => v.toLowerCase());
  const out: string[] = [];
  for (const s of config.scopes) {
    if (values.includes(s.id.toLowerCase()) || values.includes(s.label.toLowerCase())) out.push(s.id);
  }
  return out;
}

export interface FinalizedCapture {
  snapshot: SnapshotPayload;
  subjects: Subject[];
  completeness: SnapshotPayload['completeness'];
  emptyConfirmed: boolean;
  reasons: string[];
  warnings: string[];
  populationCount: number;
  eventCount: number;
  worklogs: JiraWorklogRecord[];
}

/**
 * Verifies and assembles a capture. Missing parts, a population mismatch, repeated cursors, denied
 * items or unrecheckable mid-capture edits all make the result INCOMPLETE / PARTIAL_ACCESS; the caller
 * keeps the prior complete snapshot in force in that case.
 */
export async function finalizeCapture(params: {
  store: TrialStore;
  workSource: WorkSource;
  tenantKey: string;
  actorId: string;
  config: RoutineConfig;
  job: JobCheckpoint;
  periodKey: string;
  nowIso: string;
}): Promise<FinalizedCapture> {
  const { store, workSource, tenantKey, actorId, config, job, nowIso } = params;
  const c = job.capture!;
  const reasons = [...c.reasons];
  const warnings: string[] = [];
  const parts = await store.listCaptureParts(tenantKey, c.captureId);
  const byKind = (k: CapturePart['kind']) => parts.filter((p) => p.kind === k).sort((a, b) => a.partNumber - b.partNumber);

  const verifyContiguous = (kind: CapturePart['kind'], expected: number) => {
    const list = byKind(kind);
    for (let i = 0; i < expected; i++) {
      const p = list.find((x) => x.partNumber === i);
      if (!p) {
        reasons.push(`Saved ${kind.toLowerCase()} page ${i + 1} of ${expected} is missing; resume or recapture.`);
        continue;
      }
      if (digestCanonical(p.payload) !== p.digest) reasons.push(`Saved ${kind.toLowerCase()} page ${i + 1} failed its integrity check.`);
    }
    return list;
  };
  const issueParts = verifyContiguous('ISSUES', c.issuePage);
  const clParts = verifyContiguous('CHANGELOG', c.changelogPart);
  const wlParts = verifyContiguous('WORKLOG', c.worklogPart);
  if (!issueParts.length || !(issueParts[issueParts.length - 1]!.payload as IssuesPayload).isLast) {
    if (!reasons.some((r) => r.includes('repeated'))) reasons.push('The issue search did not reach its last page.');
  }

  // Assemble issues (overlapping pages are deduplicated by issue ID).
  const issueMap = new Map<string, JiraSearchPage['issues'][number]>();
  let overlap = 0;
  for (const p of issueParts) {
    for (const iss of (p.payload as IssuesPayload).issues) {
      if (issueMap.has(iss.id)) overlap++;
      issueMap.set(iss.id, iss);
    }
  }
  if (overlap > 0) warnings.push(`${overlap} item(s) appeared on more than one page and were counted once.`);
  const eventMap = new Map<string, EventRecord>();
  const missingCl = new Set<string>();
  const deniedCl = new Set<string>();
  for (const p of clParts) {
    const pl = p.payload as ChangelogPayload;
    for (const e of pl.events) eventMap.set(e.id, e);
    for (const id of pl.missingIssueIds) missingCl.add(id);
    for (const id of pl.deniedIssueIds) deniedCl.add(id);
  }
  const worklogs = wlParts.flatMap((p) => (p.payload as WorklogPayload).worklogs);

  // Consistency check: recheck anything edited after the capture boundary.
  if (c.phase !== 'CANCELLED') {
    const recheck = await workSource.searchIssuesPage({
      actorId,
      projectKeys: c.projectKeys,
      explicitIssueIds: c.explicitIssueIds.length ? c.explicitIssueIds : undefined,
      fields: c.fieldIds,
      maxResults: CAPTURE_PAGE_SIZE,
      updatedAfter: c.boundaryAt,
    });
    const changed = recheck.issues.filter((i) => issueMap.has(i.id) && !i.restricted && !(i.labels ?? []).includes(MANAGED_LABEL));
    const newcomers = recheck.issues.filter((i) => !issueMap.has(i.id));
    if (!recheck.isLast && recheck.nextPageToken) {
      reasons.push('More than 50 items changed during the capture; recapture when activity is lower.');
    }
    let recheckComplete = true;
    const recheckEvents: EventRecord[] = [];
    if (changed.length > 0) {
      let token: string | null = null;
      for (let guard = 0; guard < 5; guard++) {
        const page: JiraChangelogPage = await workSource.bulkFetchChangelogs({
          actorId,
          issueIds: changed.map((i) => i.id),
          fieldIds: c.changelogFieldIds,
          nextPageToken: token,
        });
        recheckEvents.push(...page.events);
        token = page.nextPageToken;
        if (!token) break;
      }
      if (token) recheckComplete = false;
      for (const i of changed) issueMap.set(i.id, i);
      for (const e of recheckEvents) eventMap.set(e.id, e);
      warnings.push(`${changed.length} item(s) changed while capturing and were rechecked.`);
    }
    if (newcomers.length > 0) {
      reasons.push(`${newcomers.length} item(s) entered the selection during capture; recapture to include them.`);
    }
    const payload: RecheckPayload = { issues: changed, events: recheckEvents, complete: recheckComplete };
    await savePart(store, tenantKey, config.id, c, 'RECHECK', 0, payload, changed.length, null, null, nowIso);
    if (!recheckComplete) reasons.push('Rechecking items changed during capture did not finish.');
  }

  const all = [...issueMap.values()];
  if (c.expectedTotal !== null && c.expectedTotal !== undefined && all.length < c.expectedTotal) {
    reasons.push(`Jira reported ${c.expectedTotal} items but ${all.length} were captured.`);
  }
  const restricted = all.filter((i) => i.restricted);
  const managed = all.filter((i) => !i.restricted && (i.labels ?? []).includes(MANAGED_LABEL));
  const readable = all.filter((i) => !i.restricted && !(i.labels ?? []).includes(MANAGED_LABEL));
  const managedIds = new Set(managed.map((i) => i.id));
  // SUBTRACT-generated tasks and their activity are excluded from discovery and replay.
  const events = [...eventMap.values()].filter((e) => !managedIds.has(e.subjectId) && issueMap.has(e.subjectId));

  const fm = config.fieldMap;
  const subjects: Subject[] = [];
  const unmatched: string[] = [];
  const overlapping: string[] = [];
  const currentValues: Record<string, Record<string, string | null>> = {};
  for (const iss of readable) {
    const groups = config.scopes.length === 1 ? [config.scopes[0]!.id] : resolveGroupsForIssue(config, iss.fields[fm.scopeFieldId]);
    if (groups.length === 0) {
      unmatched.push(iss.key);
      continue;
    }
    if (groups.length > 1) overlapping.push(iss.key);
    currentValues[iss.id] = {
      [fm.statusFieldId]: iss.fields[fm.statusFieldId] ?? null,
      [fm.trackedDateFieldId]: iss.fields[fm.trackedDateFieldId] ?? null,
    };
    subjects.push({
      id: iss.id,
      key: iss.key,
      label: iss.summary || iss.key,
      scope: groups[0]!,
      permittedReference: iss.key,
      metadata: { projectKey: iss.projectKey, ...(iss.createdAt ? { createdAt: iss.createdAt } : {}), ...(groups.length > 1 ? { alsoIn: groups.slice(1).join(',') } : {}) },
    });
  }
  if (unmatched.length || overlapping.length) reasons.push('Resolve unmatched and overlapping groups before validation.');
  if (unmatched.length > 0) warnings.push(`${unmatched.length} item(s) match no configured group and were left out: map them in setup.`);
  if (overlapping.length > 0) warnings.push(`${overlapping.length} item(s) match more than one group; each is counted in its first group until you resolve it.`);
  if (managed.length > 0) warnings.push(`${managed.length} SUBTRACT-created task(s) were excluded from discovery and replay.`);

  // Historical windows ending at the requested occurrence.
  const periods: PeriodWindow[] = [];
  const n = c.historyWeeks;
  for (let i = n - 1; i >= 0; i--) {
    const d = addDaysLocal(params.periodKey, -7 * i);
    periods.push(
      buildPeriodWindow(d, addDaysLocal(d, -7), {
        zone: config.zone,
        cutoff: config.cutoff,
        delivery: config.delivery,
        closeRule: config.closeRule,
        explicitCloseDates: config.explicitCloseDates,
      }),
    );
  }
  const subjectIds = subjects.map((s) => s.id);
  const missingIds = [...new Set([...missingCl])].filter((id) => subjectIds.includes(id));
  const deniedIds = [...new Set([...restricted.map((i) => i.id), ...deniedCl])];
  const changelogComplete = missingIds.length === 0 && deniedIds.length === 0 && reasons.length === 0;

  const derived = deriveBaselineFromChangelog({
    currentValues,
    events: events.filter((e) => e.field === fm.statusFieldId || e.field === fm.trackedDateFieldId),
    targetAsOf: periods[0]!.previousCutoff,
    changelogComplete,
    missingReasons: reasons,
    valueTypes: { [fm.trackedDateFieldId]: 'DATE' },
  });

  const periodSpecs: PeriodSpec[] = periods.map((p) => {
    // Membership as of each cutoff: items created after the cutoff are not in that period's population.
    const population = subjects
      .filter((s) => !s.metadata.createdAt || Date.parse(s.metadata.createdAt) <= Date.parse(p.cutoff))
      .map((s) => s.id)
      .sort();
    const groupMoves = events.filter((e) => e.field === fm.scopeFieldId && isInstantInWindow(e.observableAt, p));
    const periodReasons = [...reasons];
    if (groupMoves.length > 0) periodReasons.push(`${groupMoves.length} item(s) changed group during this window; membership cannot be fully verified.`);
    return {
      ...p,
      frozenPopulation: population,
      populationConfirmed: reasons.length === 0 && groupMoves.length === 0 && deniedIds.length === 0,
      sourceCursors: {},
      completeness: deniedIds.length > 0 ? 'PARTIAL_ACCESS' : periodReasons.length > 0 || !derived.complete ? 'INCOMPLETE' : 'COMPLETE',
      missingReasons: periodReasons,
      missingSubjectIds: [...new Set([...missingIds, ...deniedIds])].sort(),
    };
  });

  const completeness: SnapshotPayload['completeness'] =
    deniedIds.length > 0 ? 'PARTIAL_ACCESS' : periodSpecs.some(p=>p.completeness!=='COMPLETE') || reasons.length > 0 || !derived.complete || missingIds.length > 0 ? 'INCOMPLETE' : 'COMPLETE';
  const emptyConfirmed = completeness === 'COMPLETE' && subjects.length === 0;
  const snapshot: SnapshotPayload = {
    snapshotId: `snap-${c.captureId}`,
    routineId: config.id,
    periodKey: params.periodKey,
    sourceRevision: digestCanonical({ boundary: c.boundaryAt, query: c.queryDigest }),
    accessScope: actorId,
    completeness,
    digest: digestCanonical({ ids: [...subjectIds].sort(), evIds: events.map((e) => e.id).sort(), boundaryAt: c.boundaryAt }),
    baseline: {
      asOf: derived.asOf,
      values: derived.values,
      source: 'REVERSED_CHANGELOG',
      complete: derived.complete,
      missingReasons: derived.missingReasons,
    },
    events,
    responses: [],
    periods,
    periodSpecs,
    createdAt: nowIso,
  };
  return {
    snapshot,
    subjects,
    completeness,
    emptyConfirmed,
    reasons: [...reasons, ...derived.continuityErrors],
    warnings,
    populationCount: subjects.length,
    eventCount: events.length,
    worklogs,
  };
}
