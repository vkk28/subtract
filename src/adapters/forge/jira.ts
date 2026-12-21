import api, { assumeTrustedRoute, route, type APIResponse, type RequestInit, type Route } from '@forge/api';
import type { EventRecord } from '@subtract/contracts';
import type {
  JiraChangelogPage,
  JiraCreateMeta,
  JiraFieldSummary,
  JiraProjectSummary,
  JiraSearchPage,
  JiraWorklogRecord,
  WorkSource,
  WorkWriter,
} from '../../application/ports';
import { AppError } from '../../application/errors';
import { digestCanonical } from '../../application/hashing';
import { executeProductCall } from './http';

export type RequestJiraFn = (url: Route, init?: RequestInit) => Promise<APIResponse>;

export function escapeJqlLiteral(value: string): string {
  const sanitized = value.replace(/[\r\n\0]/g, '');
  return `"${sanitized.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function validateProjectKey(key: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(key)) {
    throw new AppError('VALIDATION_ERROR', `Invalid Jira project key: ${key}`, { retryable: false });
  }
  return key.toUpperCase();
}

export function validateIssueIdOrKey(id: string): string {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) {
    throw new AppError('VALIDATION_ERROR', `Invalid Jira issue identifier.`, { retryable: false });
  }
  return id;
}

export function toAdfDocument(text: string): Record<string, unknown> {
  const paragraphs = text
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: line }],
    }));
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.length > 0 ? paragraphs : [{ type: 'paragraph', content: [{ type: 'text', text: ' ' }] }],
  };
}

/** Multi-value fields (components, multi-selects, labels) are normalized to a sorted "a|b" list. */
export const MULTI_VALUE_SEPARATOR = '|';

function stringifyFieldValue(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) {
    const parts = val.map((v) => stringifyFieldValue(v)).filter((v): v is string => Boolean(v));
    return parts.length === 0 ? null : [...new Set(parts)].sort().join(MULTI_VALUE_SEPARATOR);
  }
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.name === 'string') return obj.name;
    if (typeof obj.value === 'string') return obj.value;
    if (typeof obj.id === 'string') return obj.id;
    if (typeof obj.key === 'string') return obj.key;
  }
  return null;
}

export class ForgeJiraAdapter implements WorkSource, WorkWriter {
  private readonly requestJira: RequestJiraFn;
  private readonly sleep?: (ms: number) => Promise<void>;

  constructor(opts?: { requestJira?: RequestJiraFn; sleep?: (ms: number) => Promise<void> }) {
    this.requestJira = opts?.requestJira ?? ((url, init) => api.asUser().requestJira(url, init));
    this.sleep = opts?.sleep;
  }

  async canAccessAnchor(params: { kind: string; id: string }): Promise<boolean> {
    try {
      if (params.kind === 'JIRA_PROJECT') {
        const key = validateProjectKey(params.id);
        const resp = await executeProductCall(
          () => this.requestJira(route`/rest/api/3/project/${key}`, { method: 'GET', headers: { Accept: 'application/json' } }),
          { idempotent: true, operationName: 'checkJiraProjectAnchor', sleep: this.sleep },
        );
        return resp.ok;
      }
      if (params.kind === 'JIRA_ISSUE') {
        const id = validateIssueIdOrKey(params.id);
        const resp = await executeProductCall(
          () => this.requestJira(route`/rest/api/3/issue/${id}?fields=summary`, { method: 'GET', headers: { Accept: 'application/json' } }),
          { idempotent: true, operationName: 'checkJiraIssueAnchor', sleep: this.sleep },
        );
        return resp.ok;
      }
      return true;
    } catch (err) {
      if (err instanceof AppError && (err.code === 'ACCESS_REQUIRED' || err.code === 'NOT_FOUND')) {
        return false;
      }
      throw err;
    }
  }

  async checkPermissions(params: { projectKeys: string[]; permissions: string[] }) {
    const keys = params.projectKeys.map(validateProjectKey);
    const permList = params.permissions.join(',');
    const granted: Record<string, boolean> = {};
    for (const p of params.permissions) granted[p] = true;

    for (const projectKey of keys) {
      const resp = await executeProductCall(
        () =>
          this.requestJira(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=${permList}`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
          }),
        { idempotent: true, operationName: 'checkPermissions', sleep: this.sleep },
      );
      const data = (await resp.json()) as { permissions?: Record<string, { havePermission?: boolean }> };
      for (const p of params.permissions) {
        if (!data.permissions?.[p]?.havePermission) {
          granted[p] = false;
        }
      }
    }
    const denied = params.permissions.filter((p) => !granted[p]);
    return { granted, denied };
  }

  async listProjects(): Promise<JiraProjectSummary[]> {
    const resp = await executeProductCall(
      () => this.requestJira(route`/rest/api/3/project/search?maxResults=50`, { method: 'GET', headers: { Accept: 'application/json' } }),
      { idempotent: true, operationName: 'listProjects', sleep: this.sleep },
    );
    const data = (await resp.json()) as { values?: Array<{ id: string; key: string; name: string }> };
    return (data.values ?? []).map((p) => ({ id: String(p.id), key: String(p.key), name: String(p.name) }));
  }

  async listFields(): Promise<JiraFieldSummary[]> {
    const resp = await executeProductCall(
      () => this.requestJira(route`/rest/api/3/field`, { method: 'GET', headers: { Accept: 'application/json' } }),
      { idempotent: true, operationName: 'listFields', sleep: this.sleep },
    );
    const data = (await resp.json()) as Array<{ id: string; name: string; custom?: boolean; schema?: { type?: string } }>;
    return (data ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      custom: Boolean(f.custom),
      schemaType: f.schema?.type,
    }));
  }

  async searchIssuesPage(params: {
    projectKeys: string[];
    explicitIssueIds?: string[];
    fields: string[];
    nextPageToken?: string | null;
    maxResults?: number;
    updatedAfter?: string;
  }): Promise<JiraSearchPage> {
    const clauses: string[] = [];
    if (params.explicitIssueIds && params.explicitIssueIds.length > 0) {
      const safeIds = params.explicitIssueIds.map((id) => escapeJqlLiteral(validateIssueIdOrKey(id)));
      clauses.push(`id IN (${safeIds.join(',')})`);
    }
    if (params.projectKeys.length > 0) {
      const safeKeys = params.projectKeys.map((k) => escapeJqlLiteral(validateProjectKey(k)));
      clauses.push(`project IN (${safeKeys.join(',')})`);
    } else if (!clauses.length) {
      throw new AppError('VALIDATION_ERROR', 'Specify at least one Jira project key or explicit issue ID.', { retryable: false });
    }
    if (params.updatedAfter) {
      const t = new Date(params.updatedAfter);
      if (Number.isNaN(t.getTime())) throw new AppError('VALIDATION_ERROR', 'Invalid updatedAfter instant.', { retryable: false });
      // JQL accepts "yyyy/MM/dd HH:mm" in the user's zone; use epoch milliseconds to avoid zone ambiguity.
      clauses.push(`updated >= ${t.getTime()}`);
    }
    const jql = `${clauses.join(' AND ')} ORDER BY id ASC`;
    const body: Record<string, unknown> = {
      jql,
      fields: [...new Set(['summary', 'project', 'updated', 'created', 'labels', ...params.fields])],
      maxResults: Math.min(params.maxResults ?? 50, 100),
    };
    if (params.nextPageToken) body.nextPageToken = params.nextPageToken;

    const resp = await executeProductCall(
      () =>
        this.requestJira(route`/rest/api/3/search/jql`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      { idempotent: true, operationName: 'searchIssuesJql', sleep: this.sleep },
    );

    const data = (await resp.json()) as {
      issues?: Array<{ id: string; key: string; fields?: Record<string, unknown> }>;
      nextPageToken?: string;
      isLast?: boolean;
      total?: number;
    };

    const issues = (data.issues ?? []).map((iss) => {
      const rawFields = iss.fields ?? {};
      const mapped: Record<string, string | null> = {};
      for (const f of params.fields) {
        mapped[f] = stringifyFieldValue(rawFields[f]);
      }
      const proj = rawFields.project as { key?: string } | undefined;
      return {
        id: String(iss.id),
        key: String(iss.key),
        summary: stringifyFieldValue(rawFields.summary) ?? String(iss.key),
        projectKey: proj?.key ?? params.projectKeys[0] ?? '',
        updatedAt: rawFields.updated ? new Date(String(rawFields.updated)).toISOString() : undefined,
        createdAt: rawFields.created ? new Date(String(rawFields.created)).toISOString() : undefined,
        labels: Array.isArray(rawFields.labels) ? (rawFields.labels as unknown[]).map(String) : [],
        fields: mapped,
      };
    });

    const sourceRevision = digestCanonical(issues.map((i) => `${i.id}:${i.updatedAt ?? ''}`));
    const nextPageToken = data.nextPageToken ?? null;
    return {
      issues,
      nextPageToken,
      isLast: data.isLast ?? !nextPageToken,
      sourceRevision,
      total: data.total,
    };
  }

  async bulkFetchChangelogs(params: {
    issueIds: string[];
    fieldIds: string[];
    nextPageToken?: string | null;
  }): Promise<JiraChangelogPage> {
    if (params.issueIds.length === 0) {
      return { events: [], nextPageToken: null, missingIssueIds: [], deniedIssueIds: [], zeroEditIssueIds: [] };
    }
    const safeIds = params.issueIds.map(validateIssueIdOrKey);
    const body: Record<string, unknown> = {
      issueIdsOrKeys: safeIds,
      fieldIds: params.fieldIds,
      maxResults: 1000,
    };
    if (params.nextPageToken) body.nextPageToken = params.nextPageToken;

    const resp = await executeProductCall(
      () =>
        this.requestJira(route`/rest/api/3/changelog/bulkfetch`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      { idempotent: true, operationName: 'bulkFetchChangelogs', sleep: this.sleep },
    );

    const data = (await resp.json()) as {
      issueChangeLogs?: Array<{
        issueId: string;
        changeHistories?: Array<{
          id: string;
          created: string;
          author?: { accountId?: string };
          items?: Array<{ fieldId?: string; field?: string; from?: string | null; fromString?: string | null; to?: string | null; toString?: string | null }>;
        }>;
      }>;
      nextPageToken?: string;
    };

    const returnedIds = new Set<string>();
    const events: EventRecord[] = [];
    const zeroEditIssueIds: string[] = [];
    const fetchedAt = new Date().toISOString();

    for (const entry of data.issueChangeLogs ?? []) {
      const issueId = String(entry.issueId);
      returnedIds.add(issueId);
      const histories = entry.changeHistories ?? [];
      let addedForIssue = 0;
      for (const h of histories) {
        const items = h.items ?? [];
        items.forEach((it, idx) => {
          const field = it.fieldId || it.field || '';
          if (!field) return;
          if (params.fieldIds.length > 0 && !params.fieldIds.includes(field) && !params.fieldIds.includes(it.field ?? '')) {
            return;
          }
          addedForIssue++;
          const seqNum = Number(h.id);
          events.push({
            id: `jira-cl-${issueId}-${h.id}-${idx}`,
            subjectId: issueId,
            source: 'jira',
            sourceRevision: String(h.id),
            entryPosition: idx,
            field,
            oldValue: it.fromString ?? it.from ?? null,
            newValue: it.toString ?? it.to ?? null,
            occurredAt: new Date(h.created).toISOString(),
            observableAt: new Date(h.created).toISOString(),
            recordedAt: fetchedAt,
            sourceSequence: Number.isFinite(seqNum) ? seqNum : 0,
            authorId: h.author?.accountId,
            isIndependentAbsoluteObservation: false,
          });
        });
      }
      if (addedForIssue === 0) zeroEditIssueIds.push(issueId);
    }

    // Live Jira omits issues that have no changelog entries for the requested fields, including on the
    // final page. Permission failures reject the whole request (mapped by executeProductCall), so an issue
    // absent from the last page has verified zero matching edits rather than missing history. On earlier
    // pages an absent issue may still appear later, so it is neither missing nor zero-edit yet.
    const nextPageToken = data.nextPageToken ?? null;
    if (!nextPageToken) {
      for (const id of safeIds) {
        if (!returnedIds.has(id)) zeroEditIssueIds.push(id);
      }
    }
    return {
      events,
      nextPageToken,
      missingIssueIds: [],
      deniedIssueIds: [],
      zeroEditIssueIds,
    };
  }

  async getIssue(params: { issueIdOrKey: string }) {
    const id = validateIssueIdOrKey(params.issueIdOrKey);
    try {
      const resp = await executeProductCall(
        () =>
          this.requestJira(route`/rest/api/3/issue/${id}?fields=summary,status,assignee,labels,project,issuelinks,duedate`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
          }),
        { idempotent: true, operationName: 'getIssue', sleep: this.sleep },
      );
      const data = (await resp.json()) as {
        id: string;
        key: string;
        fields?: {
          summary?: string;
          status?: { name?: string };
          assignee?: { accountId?: string } | null;
          labels?: string[];
          project?: { key?: string };
          issuelinks?: Array<{ inwardIssue?: { id: string }; outwardIssue?: { id: string } }>;
          [k: string]: unknown;
        };
      };
      const f = data.fields ?? {};
      const links: string[] = [];
      for (const l of f.issuelinks ?? []) {
        if (l.inwardIssue?.id) links.push(l.inwardIssue.id);
        if (l.outwardIssue?.id) links.push(l.outwardIssue.id);
      }
      return {
        id: String(data.id),
        key: String(data.key),
        projectKey: f.project?.key ?? '',
        summary: f.summary ?? '',
        status: f.status?.name ?? '',
        assigneeId: f.assignee?.accountId ?? null,
        labels: Array.isArray(f.labels) ? f.labels : [],
        links,
        fields: {},
      };
    } catch (err) {
      if (err instanceof AppError && (err.code === 'NOT_FOUND' || err.code === 'ACCESS_REQUIRED')) {
        return null;
      }
      throw err;
    }
  }

  async searchByCorrelationMarker(params: { projectKey: string; marker: string }) {
    const pk = validateProjectKey(params.projectKey);
    const safeMarker = escapeJqlLiteral(params.marker);
    const jql = `project = ${escapeJqlLiteral(pk)} AND labels = ${safeMarker} ORDER BY created ASC`;
    const resp = await executeProductCall(
      () =>
        this.requestJira(route`/rest/api/3/search/jql`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ jql, fields: ['summary', 'assignee', 'labels'], maxResults: 10 }),
        }),
      { idempotent: true, operationName: 'searchByCorrelationMarker', sleep: this.sleep },
    );
    const data = (await resp.json()) as {
      issues?: Array<{ id: string; key: string; fields?: { summary?: string; assignee?: { accountId?: string } | null; labels?: string[] } }>;
    };
    return (data.issues ?? []).map((i) => ({
      id: String(i.id),
      key: String(i.key),
      summary: i.fields?.summary ?? '',
      assigneeId: i.fields?.assignee?.accountId ?? null,
      labels: i.fields?.labels ?? [],
    }));
  }

  async resolveAccounts(params: { accountIds: string[] }): Promise<Array<{ accountId: string; displayName: string; active: boolean }>> {
    const ids = [...new Set(params.accountIds)].filter((id) => /^[A-Za-z0-9:_-]{1,128}$/.test(id)).slice(0, 200);
    const out: Array<{ accountId: string; displayName: string; active: boolean }> = [];
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const qs = chunk.map((id) => `accountId=${encodeURIComponent(id)}`).join('&');
      const resp = await executeProductCall(
        // Each account ID is validated against a strict pattern and URI-encoded above.
        () => this.requestJira(assumeTrustedRoute(`/rest/api/3/user/bulk?${qs}&maxResults=50`), { method: 'GET', headers: { Accept: 'application/json' } }),
        { idempotent: true, operationName: 'resolveAccounts', sleep: this.sleep },
      );
      const data = (await resp.json()) as { values?: Array<{ accountId: string; displayName?: string; active?: boolean }> };
      for (const u of data.values ?? []) out.push({ accountId: u.accountId, displayName: u.displayName ?? u.accountId, active: u.active !== false });
    }
    return out;
  }

  async searchPeople(params: { query: string; maxResults?: number }): Promise<Array<{ accountId: string; displayName: string }>> {
    const q = params.query.trim().slice(0, 100);
    if (q.length < 2) return [];
    const resp = await executeProductCall(
      () => this.requestJira(route`/rest/api/3/user/search?query=${q}&maxResults=${String(Math.min(params.maxResults ?? 20, 50))}`, { method: 'GET', headers: { Accept: 'application/json' } }),
      { idempotent: true, operationName: 'searchPeople', sleep: this.sleep },
    );
    const data = (await resp.json()) as Array<{ accountId: string; displayName?: string; active?: boolean; accountType?: string }>;
    return (Array.isArray(data) ? data : [])
      .filter((u) => u.active !== false && (u.accountType ?? 'atlassian') === 'atlassian')
      .map((u) => ({ accountId: u.accountId, displayName: u.displayName ?? u.accountId }));
  }

  async getWorklogs(params: { issueId: string }): Promise<JiraWorklogRecord[]> {
    const id = validateIssueIdOrKey(params.issueId);
    const out: JiraWorklogRecord[] = [];
    let expected: number | undefined;
    const seen = new Set<string>();
    const partial = () => new Error('Incomplete Jira worklog response. Refresh the preview before importing.');
    for (let startAt = 0, guard = 0; guard < 50; guard++) {
      const resp = await executeProductCall(
        () =>
          this.requestJira(route`/rest/api/3/issue/${id}/worklog?startAt=${String(startAt)}&maxResults=100`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
          }),
        { idempotent: true, operationName: 'getWorklogs', sleep: this.sleep },
      );
      const data = (await resp.json()) as {
        startAt?: number;
        maxResults?: number;
        total?: number;
        worklogs?: Array<{ id: string; author?: { accountId?: string }; timeSpentSeconds?: number; started?: string; visibility?: unknown }>;
      };
      const page = data.worklogs;
      if (!page || data.startAt !== startAt || data.total === undefined || !Number.isSafeInteger(data.total) ||
          (expected !== undefined && expected !== data.total) || startAt + page.length > data.total) throw partial();
      expected = data.total;
      for (const w of page) {
        if (!w.id || seen.has(w.id) || !w.started || !Number.isSafeInteger(w.timeSpentSeconds) || w.timeSpentSeconds! < 0) throw partial();
        seen.add(w.id);
        out.push({
          worklogId: String(w.id),
          issueId: id,
          authorId: w.author?.accountId ?? 'unknown',
          timeSpentSeconds: Number(w.timeSpentSeconds ?? 0),
          startedAt: w.started ? new Date(w.started).toISOString() : new Date(0).toISOString(),
          restricted: Boolean(w.visibility) || !w.author?.accountId,
        });
      }
      startAt += page.length;
      if (startAt === expected) return out;
      if (!page.length) throw partial();
    }
    throw partial();
  }

  async getCreateMeta(params: { projectKey: string; issueTypeId: string }): Promise<JiraCreateMeta> {
    const pk = validateProjectKey(params.projectKey);
    const itId = await this.resolveIssueTypeId(pk, validateIssueIdOrKey(params.issueTypeId));
    const resp = await executeProductCall(
      () =>
        this.requestJira(route`/rest/api/3/issue/createmeta/${pk}/issuetypes/${itId}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }),
      { idempotent: true, operationName: 'getCreateMeta', sleep: this.sleep },
    );
    const data = (await resp.json()) as {
      fields?: Array<{ fieldId?: string; required?: boolean; hasDefaultValue?: boolean }>;
      values?: Array<{ fieldId?: string; required?: boolean; hasDefaultValue?: boolean }>;
    };
    const fields = data.fields ?? data.values ?? [];
    const ids = new Set(fields.map((f) => f.fieldId ?? ''));
    // Required fields Jira fills itself (a default value, or reporter = calling user) don't block creation.
    const requiredFields = fields
      .filter((f) => f.required && f.fieldId && !f.hasDefaultValue && f.fieldId !== 'reporter')
      .map((f) => f.fieldId!);
    return {
      projectKey: pk,
      issueTypeId: itId,
      requiredFields,
      allowsLabels: ids.size === 0 || ids.has('labels'),
      allowsAssignee: ids.size === 0 || ids.has('assignee'),
      allowsDueDate: ids.size === 0 || ids.has('duedate'),
      metadataVersion: digestCanonical(requiredFields.sort()),
    };
  }

  /**
   * Issue type IDs are project-specific (team-managed projects have their own). Keep the requested ID
   * when the project offers it; otherwise use the project's "Task" type, then its first standard type.
   */
  private async resolveIssueTypeId(projectKey: string, requested: string): Promise<string> {
    const resp = await executeProductCall(
      () =>
        this.requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }),
      { idempotent: true, operationName: 'listCreateIssueTypes', sleep: this.sleep },
    );
    const data = (await resp.json()) as {
      issueTypes?: Array<{ id: string; name?: string; subtask?: boolean }>;
      values?: Array<{ id: string; name?: string; subtask?: boolean }>;
    };
    const types = (data.issueTypes ?? data.values ?? []).filter((t) => t && t.id);
    if (types.some((t) => String(t.id) === requested)) return requested;
    const standard = types.filter((t) => !t.subtask);
    const pick = standard.find((t) => (t.name ?? '').toLowerCase() === 'task') ?? standard[0];
    if (!pick) {
      throw new AppError('VALIDATION_ERROR', `Project ${projectKey} offers no creatable standard issue type.`, { retryable: false });
    }
    return String(pick.id);
  }

  async getTransitions(params: { issueId: string }) {
    const id = validateIssueIdOrKey(params.issueId);
    const resp = await executeProductCall(
      () => this.requestJira(route`/rest/api/3/issue/${id}/transitions`, { method: 'GET', headers: { Accept: 'application/json' } }),
      { idempotent: true, operationName: 'getTransitions', sleep: this.sleep },
    );
    const data = (await resp.json()) as { transitions?: Array<{ id: string; name: string; to?: { name?: string } }> };
    return (data.transitions ?? []).map((t) => ({ id: String(t.id), name: t.name, toStatus: t.to?.name ?? '' }));
  }

  async createIssue(params: {
    projectKey: string;
    issueTypeId: string;
    summary: string;
    description: string;
    assigneeId: string | null;
    dueDate?: string;
    labels: string[];
  }): Promise<{ id: string; key: string }> {
    const pk = validateProjectKey(params.projectKey);
    const fields: Record<string, unknown> = {
      project: { key: pk },
      issuetype: { id: validateIssueIdOrKey(params.issueTypeId) },
      summary: params.summary.slice(0, 255),
      description: toAdfDocument(params.description),
    };
    if (params.assigneeId) fields.assignee = { accountId: params.assigneeId };
    if (params.dueDate) fields.duedate = params.dueDate;
    if (params.labels.length > 0) fields.labels = params.labels;

    // Non-idempotent write: executeProductCall will NEVER blindly retry (§10 & §13)!
    const resp = await executeProductCall(
      () =>
        this.requestJira(route`/rest/api/3/issue`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields }),
        }),
      { idempotent: false, operationName: 'createIssue', sleep: this.sleep },
    );
    const data = (await resp.json()) as { id?: string; key?: string };
    if (!data.id || !data.key) {
      throw new AppError('WRITE_UNCERTAIN', 'Jira create response omitted issue ID/key.', { retryable: true });
    }
    return { id: String(data.id), key: String(data.key) };
  }

  async linkIssues(params: { inwardIssueId: string; outwardIssueId: string; linkType?: string }) {
    try {
      await executeProductCall(
        () =>
          this.requestJira(route`/rest/api/3/issueLink`, {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: { name: params.linkType ?? 'Relates' },
              inwardIssue: { id: validateIssueIdOrKey(params.inwardIssueId) },
              outwardIssue: { id: validateIssueIdOrKey(params.outwardIssueId) },
            }),
          }),
        { idempotent: false, operationName: 'linkIssues', sleep: this.sleep },
      );
      return { linked: true };
    } catch (err) {
      return { linked: false, reason: err instanceof Error ? err.message : 'Issue link unavailable' };
    }
  }

  async transitionIssue(params: { issueId: string; transitionId: string }): Promise<void> {
    const id = validateIssueIdOrKey(params.issueId);
    await executeProductCall(
      () =>
        this.requestJira(route`/rest/api/3/issue/${id}/transitions`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ transition: { id: params.transitionId } }),
        }),
      { idempotent: false, operationName: 'transitionIssue', sleep: this.sleep },
    );
  }
}
