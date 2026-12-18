import api, { type APIResponse } from '@forge/api';
import type { DiscoveryLink } from '@subtract/contracts';
import type { GraphDiscovery, GraphDiscoveryResult } from '../../application/ports';
import { AppError } from '../../application/errors';
import { sha256Hex } from '../../application/hashing';

export type RequestTeamworkGraphFn = (
  query: string,
  variables?: Record<string, unknown>,
  operationName?: string,
) => Promise<APIResponse>;

const MAX_GRAPH_PAGE_SIZE = 25; // §9.3 documented maximum of 25 items per page

// Curated Teamwork Graph queries are root Query fields (no `graphStore` wrapper). Field and type names
// were checked against the live /gateway/api/graphql/twg/schema SDL on 2026-12-18. Edge `cursor` is not
// selected: the live API can return null for it (non-null violation); pagination uses pageInfo only.
const LINKED_PAGES_QUERY = `
query subtract_linkedConfluencePages($id: ID!, $first: Int!, $after: String) {
  confluencePageLinkedConfluencePages(id: $id, first: $first, after: $after) {
    edges {
      node {
        __typename
        ... on ConfluencePage {
          id
          pageId
          title
          webUrl
          owner {
            ... on AtlassianUser {
              accountId
              name
            }
          }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}
`;

const PAGE_OWNERS_QUERY = `
query subtract_confluencePageOwners($id: ID!, $first: Int!) {
  confluencePageOwners(id: $id, first: $first) {
    edges {
      node {
        ... on AtlassianUser {
          id
          accountId
          name
        }
      }
    }
  }
}
`;

const JIRA_HIERARCHY_QUERY = `
query subtract_jiraWorkItemHierarchy($id: ID!, $first: Int!, $after: String) {
  jiraWorkItemHierarchy(id: $id, first: $first, after: $after) {
    edges {
      node {
        ... on JiraWorkItem {
          id
          key
          summary
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}
`;

type GraphOwner = { accountId?: string; name?: string } | null | undefined;

export function buildConfluencePageAri(cloudId: string, pageId: string): string {
  return `ari:cloud:confluence:${cloudId}:page/${pageId}`;
}

export function buildJiraIssueAri(cloudId: string, issueId: string): string {
  return `ari:cloud:jira:${cloudId}:issue/${issueId}`;
}

export class ForgeGraphAdapter implements GraphDiscovery {
  private readonly requestGraph: RequestTeamworkGraphFn;

  constructor(opts?: { requestGraph?: RequestTeamworkGraphFn }) {
    this.requestGraph =
      opts?.requestGraph ??
      ((query, variables, operationName) => api.asUser().requestTeamworkGraph(query, variables, operationName));
  }

  private async runQuery<T>(
    query: string,
    variables: Record<string, unknown>,
    operationName: string,
  ): Promise<{ data: T | null; partial: boolean; warnings: string[] }> {
    const resp = await this.requestGraph(query, variables, operationName);
    if (resp.status === 401 || resp.status === 403) {
      throw new AppError('ACCESS_REQUIRED', `Teamwork Graph denied access (${resp.status}) for ${operationName}.`, {
        retryable: false,
      });
    }
    if (resp.status === 429) {
      throw new AppError('RATE_LIMITED', 'Teamwork Graph rate limit reached.', { retryable: true });
    }
    if (!resp.ok) {
      return { data: null, partial: true, warnings: [`Teamwork Graph returned HTTP ${resp.status} for ${operationName}.`] };
    }
    // Always inspect GraphQL errors even when HTTP succeeds (§9.3)!
    const payload = (await resp.json()) as { data?: T; errors?: Array<{ message?: string }> };
    const warnings = (payload.errors ?? []).map((e) => e.message ?? 'Partial Teamwork Graph error');
    return {
      data: payload.data ?? null,
      partial: warnings.length > 0,
      warnings,
    };
  }

  async findLinkedConfluencePages(params: {
    cloudId: string;
    pageId: string;
    cursor?: string | null;
    limit?: number;
  }): Promise<GraphDiscoveryResult> {
    const fromAri = buildConfluencePageAri(params.cloudId, params.pageId);
    const first = Math.max(1, Math.min(params.limit ?? MAX_GRAPH_PAGE_SIZE, MAX_GRAPH_PAGE_SIZE));
    const res = await this.runQuery<{
      confluencePageLinkedConfluencePages?: {
        edges?: Array<{
          node?: { id?: string; pageId?: string; title?: string; webUrl?: string; owner?: GraphOwner } | null;
        } | null>;
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      } | null;
    }>(LINKED_PAGES_QUERY, { id: fromAri, first, after: params.cursor ?? null }, 'subtract_linkedConfluencePages');

    const conn = res.data?.confluencePageLinkedConfluencePages;
    const links: DiscoveryLink[] = [];
    let partial = res.partial;

    for (const edge of conn?.edges ?? []) {
      const node = edge?.node;
      if (!node?.id) {
        partial = true;
        continue;
      }
      links.push({
        id: `disc-g-${sha256Hex(`${fromAri}|${node.id}`).slice(0, 16)}`,
        sourceSystem: 'TEAMWORK_GRAPH',
        queryName: 'confluencePageLinkedConfluencePages',
        fromAri,
        toAri: node.id,
        toType: 'CONFLUENCE_PAGE',
        toTitle: node.title ?? 'Inaccessible linked page',
        relationship: 'links_to',
        status: node.title ? 'SUGGESTED' : 'INACCESSIBLE',
        disclosureLevel: node.title ? 'SHARED_SUMMARY' : 'PRIVATE',
        sourceUrl: node.webUrl,
        ...(node.owner?.accountId ? { ownerActorId: node.owner.accountId, ownerDisplayName: node.owner.name ?? node.owner.accountId } : {}),
      });
    }

    const endCursor = conn?.pageInfo?.endCursor ?? null;
    const repeated = Boolean(params.cursor && endCursor && params.cursor === endCursor);
    return {
      links,
      hasNextPage: !repeated && Boolean(conn?.pageInfo?.hasNextPage),
      endCursor: repeated ? null : endCursor,
      partial: partial || repeated,
      warnings: repeated ? [...res.warnings, 'Repeated Teamwork Graph cursor detected; stopped pagination.'] : res.warnings,
    };
  }

  async findConfluencePageOwners(params: { cloudId: string; pageId: string }) {
    const id = buildConfluencePageAri(params.cloudId, params.pageId);
    const res = await this.runQuery<{
      confluencePageOwners?: {
        edges?: Array<{ node?: { id?: string; accountId?: string; name?: string } | null } | null>;
      } | null;
    }>(PAGE_OWNERS_QUERY, { id, first: 10 }, 'subtract_confluencePageOwners');

    const owners: Array<{ actorId: string; displayName: string }> = [];
    // Null owner nodes (e.g. app accounts) are skipped rather than failing discovery.
    for (const edge of res.data?.confluencePageOwners?.edges ?? []) {
      const n = edge?.node;
      const actorId = n?.accountId ?? n?.id?.split('/').pop();
      if (actorId) {
        owners.push({ actorId, displayName: n?.name ?? actorId });
      }
    }
    return owners;
  }

  async findJiraWorkItemHierarchy(params: {
    cloudId: string;
    issueId: string;
    cursor?: string | null;
    limit?: number;
    allowedProjectKeys?: string[];
  }): Promise<GraphDiscoveryResult> {
    const fromAri = buildJiraIssueAri(params.cloudId, params.issueId);
    const first = Math.max(1, Math.min(params.limit ?? MAX_GRAPH_PAGE_SIZE, MAX_GRAPH_PAGE_SIZE));
    const allowed = params.allowedProjectKeys ? new Set(params.allowedProjectKeys.map((k) => k.toUpperCase())) : null;

    const res = await this.runQuery<{
      jiraWorkItemHierarchy?: {
        edges?: Array<{ node?: { id?: string; key?: string; summary?: string } | null } | null>;
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      } | null;
    }>(JIRA_HIERARCHY_QUERY, { id: fromAri, first, after: params.cursor ?? null }, 'subtract_jiraWorkItemHierarchy');

    const conn = res.data?.jiraWorkItemHierarchy;
    const links: DiscoveryLink[] = [];
    let partial = res.partial;

    for (const edge of conn?.edges ?? []) {
      const node = edge?.node;
      if (!node?.id) {
        partial = true;
        continue;
      }
      // JiraWorkItem exposes no project field; the project key is the issue key prefix.
      const projectKey = node.key?.includes('-') ? node.key.slice(0, node.key.lastIndexOf('-')) : undefined;
      if (allowed && (!projectKey || !allowed.has(projectKey.toUpperCase()))) {
        continue; // Bound traversal to configured projects (§9.3); unknown project = excluded.
      }
      links.push({
        id: `disc-g-${sha256Hex(`${fromAri}|${node.id}`).slice(0, 16)}`,
        sourceSystem: 'TEAMWORK_GRAPH',
        queryName: 'jiraWorkItemHierarchy',
        fromAri,
        toAri: node.id,
        toType: 'JIRA_ISSUE',
        toTitle: node.key ? `${node.key} • ${node.summary ?? ''}`.trim() : 'Related Jira item',
        relationship: 'hierarchy',
        status: 'SUGGESTED',
        disclosureLevel: 'SHARED_SUMMARY',
      });
    }

    const endCursor = conn?.pageInfo?.endCursor ?? null;
    const repeated = Boolean(params.cursor && endCursor && params.cursor === endCursor);
    return {
      links,
      hasNextPage: !repeated && Boolean(conn?.pageInfo?.hasNextPage),
      endCursor: repeated ? null : endCursor,
      partial: partial || repeated,
      warnings: repeated ? [...res.warnings, 'Repeated Teamwork Graph cursor detected; stopped pagination.'] : res.warnings,
    };
  }
}
