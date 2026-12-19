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

export interface FakeJiraIssue {
  id: string;
  key: string;
  projectKey: string;
  summary: string;
  status: string;
  assigneeId: string | null;
  labels: string[];
  links: string[];
  fields: Record<string, string | null>;
  restricted?: boolean;
  updatedAt?: string;
  createdAt?: string;
}

export interface FakeJiraFaults {
  crashAfterCreate?: boolean;
  hideFromSearchOnce?: boolean;
  searchReturnsDuplicates?: boolean;
  repeatedCursor?: boolean;
  failNextReadWith?: 'RATE_LIMITED' | 'ACCESS_REQUIRED' | 'INTERNAL_ERROR' | null;
  staleMetadataRequiredField?: string | null;
  deniedPermissions?: string[];
  revokedActors?: Set<string>;
  deniedIssueIds?: Set<string>;
  missingChangelogIssueIds?: Set<string>;
  sourceRevision?: string;
}

export class FakeJiraAdapter implements WorkSource, WorkWriter {
  readonly projects: JiraProjectSummary[] = [{ id: '10000', key: 'OPS', name: 'Operations Sandbox' }];
  readonly fields: JiraFieldSummary[] = [
    { id: 'status', name: 'Status', custom: false, schemaType: 'status' },
    { id: 'duedate', name: 'Due date', custom: false, schemaType: 'date' },
    { id: 'customfield_10050', name: 'Promised date', custom: true, schemaType: 'date' },
    { id: 'customfield_10051', name: 'Region', custom: true, schemaType: 'string' },
  ];
  readonly issues = new Map<string, FakeJiraIssue>();
  readonly changelogs: EventRecord[] = [];
  readonly worklogs: JiraWorklogRecord[] = [];
  readonly transitions = new Map<string, Array<{ id: string; name: string; toStatus: string }>>();
  readonly faults: FakeJiraFaults = {
    revokedActors: new Set(),
    deniedIssueIds: new Set(),
    missingChangelogIssueIds: new Set(),
    sourceRevision: 'rev-1',
  };
  createCallCount = 0;
  searchCallCount = 0;
  /** Page size for changelog pagination (simulates multi-page changelog responses). */
  changelogPageSize = Infinity;
  /** Called after each search page is served (lets tests mutate data mid-capture). */
  onSearchPage?: (pageIndex: number) => void;
  private seq = 500;
  private hiddenMarkerOnce = new Set<string>();

  addIssue(issue: FakeJiraIssue): void {
    this.issues.set(issue.id, { ...issue, labels: [...issue.labels], links: [...issue.links], fields: { ...issue.fields } });
  }

  private checkActor(actorId: string): void {
    if (this.faults.revokedActors?.has(actorId)) {
      throw new AppError('ACCESS_REQUIRED', 'Actor permission was revoked.', { retryable: false });
    }
    if (this.faults.failNextReadWith) {
      const code = this.faults.failNextReadWith;
      this.faults.failNextReadWith = null;
      throw new AppError(code, `Simulated fault: ${code}`);
    }
  }

  async canAccessAnchor(params: { actorId: string }): Promise<boolean> {
    return !(this.faults.revokedActors?.has(params.actorId) ?? false);
  }

  /** Accounts known to this fake site (tests add more). Unknown IDs are treated as non-existent. */
  readonly accounts = new Map<string, { displayName: string; active: boolean }>();

  async resolveAccounts(params: { actorId: string; accountIds: string[] }) {
    this.checkActor(params.actorId);
    return params.accountIds
      .map((id) => {
        const known = this.accounts.get(id);
        if (known) return { accountId: id, ...known };
        // Test convenience: "user-*" accounts exist and are active unless registered otherwise.
        return id.startsWith('user-') ? { accountId: id, displayName: id, active: true } : null;
      })
      .filter((x): x is { accountId: string; displayName: string; active: boolean } => x !== null);
  }

  async searchPeople(params: { actorId: string; query: string; maxResults?: number }) {
    this.checkActor(params.actorId);
    const q = params.query.toLowerCase();
    return [...this.accounts.entries()]
      .filter(([, v]) => v.active && v.displayName.toLowerCase().includes(q))
      .slice(0, params.maxResults ?? 20)
      .map(([accountId, v]) => ({ accountId, displayName: v.displayName }));
  }

  async checkPermissions(params: { permissions: string[]; actorId: string }) {
    this.checkActor(params.actorId);
    const denied = params.permissions.filter((p) => this.faults.deniedPermissions?.includes(p));
    const granted: Record<string, boolean> = {};
    for (const p of params.permissions) granted[p] = !denied.includes(p);
    return { granted, denied };
  }

  async listProjects(actorId: string): Promise<JiraProjectSummary[]> {
    this.checkActor(actorId);
    return [...this.projects];
  }

  async listFields(actorId: string): Promise<JiraFieldSummary[]> {
    this.checkActor(actorId);
    return [...this.fields];
  }

  async searchIssuesPage(params: {
    actorId: string;
    projectKeys: string[];
    explicitIssueIds?: string[];
    fields: string[];
    nextPageToken?: string | null;
    maxResults?: number;
    updatedAfter?: string;
  }): Promise<JiraSearchPage> {
    this.checkActor(params.actorId);
    this.searchCallCount += 1;
    const all = [...this.issues.values()].filter((iss) => {
      if (params.updatedAfter && !(iss.updatedAt && Date.parse(iss.updatedAt) >= Date.parse(params.updatedAfter))) return false;
      if (params.explicitIssueIds?.length) return params.explicitIssueIds.includes(iss.id);
      return params.projectKeys.includes(iss.projectKey);
    });
    const offset = params.nextPageToken ? Number(params.nextPageToken.replace('tok-', '')) || 0 : 0;
    const limit = params.maxResults ?? 50;
    const slice = all.slice(offset, offset + limit);
    const pageIndex = Math.floor(offset / limit);
    const snapshotIssues = slice.map((iss) => ({ ...iss, fields: { ...iss.fields }, labels: [...iss.labels] }));
    const isLast = offset + limit >= all.length;
    const nextPageToken = this.faults.repeatedCursor
      ? params.nextPageToken ?? 'tok-loop'
      : isLast
        ? null
        : `tok-${offset + limit}`;

    const result = {
      issues: snapshotIssues.map((iss) => ({
        id: iss.id,
        key: iss.key,
        summary: iss.restricted ? 'Restricted' : iss.summary,
        projectKey: iss.projectKey,
        restricted: iss.restricted || this.faults.deniedIssueIds?.has(iss.id),
        fields: iss.restricted ? {} : { ...iss.fields, status: iss.status },
        labels: iss.restricted ? [] : [...iss.labels],
        updatedAt: iss.updatedAt,
        createdAt: iss.createdAt,
      })),
      nextPageToken,
      isLast: !nextPageToken,
      sourceRevision: this.faults.sourceRevision ?? 'rev-1',
      total: all.length,
    };
    this.onSearchPage?.(pageIndex);
    return result;
  }

  async bulkFetchChangelogs(params: {
    actorId: string;
    issueIds: string[];
    fieldIds: string[];
    nextPageToken?: string | null;
  }): Promise<JiraChangelogPage> {
    this.checkActor(params.actorId);
    if (this.faults.repeatedCursor) {
      return {
        events: [],
        nextPageToken: params.nextPageToken ?? 'cl-loop',
        missingIssueIds: [],
        deniedIssueIds: [],
        zeroEditIssueIds: [],
      };
    }
    const denied = params.issueIds.filter((id) => this.faults.deniedIssueIds?.has(id));
    const missing = params.issueIds.filter((id) => this.faults.missingChangelogIssueIds?.has(id) || !this.issues.has(id));
    const readable = params.issueIds.filter((id) => !denied.includes(id) && !missing.includes(id));
    const allEvents = this.changelogs.filter(
      (e) => readable.includes(e.subjectId) && (params.fieldIds.length === 0 || params.fieldIds.includes(e.field)),
    );
    const offset = params.nextPageToken ? Number(params.nextPageToken.replace('cl-', '')) || 0 : 0;
    const size = Number.isFinite(this.changelogPageSize) ? this.changelogPageSize : allEvents.length || 1;
    const events = allEvents.slice(offset, offset + size);
    const more = offset + size < allEvents.length;
    const withEdits = new Set(allEvents.map((e) => e.subjectId));
    return {
      events,
      nextPageToken: more ? `cl-${offset + size}` : null,
      missingIssueIds: more ? [] : missing,
      deniedIssueIds: more ? [] : denied,
      zeroEditIssueIds: more ? [] : readable.filter((id) => !withEdits.has(id)),
    };
  }

  async getIssue(params: { actorId: string; issueIdOrKey: string }) {
    this.checkActor(params.actorId);
    for (const iss of this.issues.values()) {
      if (iss.id === params.issueIdOrKey || iss.key === params.issueIdOrKey) {
        if (iss.restricted || this.faults.deniedIssueIds?.has(iss.id)) return null;
        return { ...iss, labels: [...iss.labels], links: [...iss.links], fields: { ...iss.fields } };
      }
    }
    return null;
  }

  async searchByCorrelationMarker(params: { actorId: string; projectKey: string; marker: string }) {
    this.checkActor(params.actorId);
    if (this.faults.hideFromSearchOnce && !this.hiddenMarkerOnce.has(params.marker)) {
      this.hiddenMarkerOnce.add(params.marker);
      return [];
    }
    const matches = [...this.issues.values()]
      .filter((i) => i.projectKey === params.projectKey && i.labels.includes(params.marker))
      .map((i) => ({ id: i.id, key: i.key, summary: i.summary, assigneeId: i.assigneeId, labels: [...i.labels] }));
    if (this.faults.searchReturnsDuplicates && matches.length === 1) {
      matches.push({ ...matches[0]!, id: `${matches[0]!.id}-dup`, key: `${matches[0]!.key}-DUP` });
    }
    return matches;
  }

  async getWorklogs(params: { actorId: string; issueId: string }): Promise<JiraWorklogRecord[]> {
    this.checkActor(params.actorId);
    return this.worklogs.filter((w) => w.issueId === params.issueId);
  }

  async getCreateMeta(params: { actorId: string; projectKey: string; issueTypeId: string }): Promise<JiraCreateMeta> {
    this.checkActor(params.actorId);
    return {
      projectKey: params.projectKey,
      issueTypeId: params.issueTypeId,
      requiredFields: ['summary', 'issuetype', 'project', ...(this.faults.staleMetadataRequiredField ? [this.faults.staleMetadataRequiredField] : [])],
      allowsLabels: true,
      allowsAssignee: true,
      allowsDueDate: true,
      metadataVersion: 'fake-v1',
    };
  }

  async getTransitions(params: { actorId: string; issueId: string }) {
    this.checkActor(params.actorId);
    return this.transitions.get(params.issueId) ?? [];
  }

  async createIssue(params: {
    actorId: string;
    projectKey: string;
    issueTypeId: string;
    summary: string;
    description: string;
    assigneeId: string | null;
    dueDate?: string;
    labels: string[];
  }): Promise<{ id: string; key: string }> {
    this.checkActor(params.actorId);
    if (this.faults.deniedPermissions?.includes('CREATE_ISSUES')) {
      throw new AppError('ACCESS_REQUIRED', 'CREATE_ISSUES denied.', { retryable: false });
    }
    this.createCallCount += 1;
    this.seq += 1;
    const id = `jira-${this.seq}`;
    const key = `${params.projectKey}-${this.seq}`;
    this.issues.set(id, {
      id,
      key,
      projectKey: params.projectKey,
      summary: params.summary,
      status: 'Open',
      assigneeId: params.assigneeId,
      labels: [...params.labels],
      links: [],
      fields: { duedate: params.dueDate ?? null },
    });
    if (this.faults.crashAfterCreate) {
      this.faults.crashAfterCreate = false;
      throw new Error('Simulated crash/timeout AFTER Jira created the issue');
    }
    return { id, key };
  }

  async linkIssues(params: { actorId: string; inwardIssueId: string; outwardIssueId: string }) {
    this.checkActor(params.actorId);
    const a = this.issues.get(params.inwardIssueId);
    if (a) a.links.push(params.outwardIssueId);
    return { linked: true };
  }

  async transitionIssue(params: { actorId: string; issueId: string; transitionId: string }) {
    this.checkActor(params.actorId);
    const iss = this.issues.get(params.issueId);
    if (!iss) throw new AppError('NOT_FOUND', 'Issue not found');
    const tr = (this.transitions.get(params.issueId) ?? []).find((t) => t.id === params.transitionId);
    iss.status = tr?.toStatus ?? params.transitionId;
  }
}
