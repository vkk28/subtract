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

const LINKED_PAGES_QUERY = `
query SubtractLinkedConfluencePages($id: ID!, $first: Int!, $after: String) {
  graphStore {
    confluencePageLinkedConfluencePages(id: $id, first: $first, after: $after) {
      edges {
        cursor
        node {
          id
          ... on ConfluencePage {
            title
            links { webui }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}
`;

const PAGE_OWNERS_QUERY = `
query SubtractConfluencePageOwners($id: ID!, $first: Int!) {
  graphStore {
    confluencePageOwners(id: $id, first: $first) {
      edges {
        node {
          id
          ... on AtlassianAccountUser {
            accountId
            name
          }
        }
      }
    }
  }
}
`;

const JIRA_HIERARCHY_QUERY = `
query SubtractJiraWorkItemHierarchy($id: ID!, $first: Int!, $after: String) {
  graphStore {
    jiraWorkItemHierarchy(id: $id, first: $first, after: $after) {
      edges {
        cursor
        node {
          id
          ... on JiraIssue {
            key
            summary
            project { key }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}
`;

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
      graphStore?: {
        confluencePageLinkedConfluencePages?: {
          edges?: Array<{ node?: { id?: string; title?: string; links?: { webui?: string } } | null }>;
          pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
        };
      };
    }>(LINKED_PAGES_QUERY, { id: fromAri, first, after: params.cursor ?? null }, 'SubtractLinkedConfluencePages');

    const conn = res.data?.graphStore?.confluencePageLinkedConfluencePages;
    const links: DiscoveryLink[] = [];
    let partial = res.partial;

    for (const edge of conn?.edges ?? []) {
      const node = edge.node;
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
        sourceUrl: node.links?.webui,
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
      graphStore?: {
        confluencePageOwners?: {
          edges?: Array<{ node?: { id?: string; accountId?: string; name?: string } | null }>;
        };
      };
    }>(PAGE_OWNERS_QUERY, { id, first: 10 }, 'SubtractConfluencePageOwners');

    const owners: Array<{ actorId: string; displayName: string }> = [];
    for (const edge of res.data?.graphStore?.confluencePageOwners?.edges ?? []) {
      const n = edge.node;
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
      graphStore?: {
        jiraWorkItemHierarchy?: {
          edges?: Array<{ node?: { id?: string; key?: string; summary?: string; project?: { key?: string } } | null }>;
          pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
        };
      };
    }>(JIRA_HIERARCHY_QUERY, { id: fromAri, first, after: params.cursor ?? null }, 'SubtractJiraWorkItemHierarchy');

    const conn = res.data?.graphStore?.jiraWorkItemHierarchy;
    const links: DiscoveryLink[] = [];
    let partial = res.partial;

    for (const edge of conn?.edges ?? []) {
      const node = edge.node;
      if (!node?.id) {
        partial = true;
        continue;
      }
      if (allowed && node.project?.key && !allowed.has(node.project.key.toUpperCase())) {
        continue; // Bound traversal to configured projects (§9.3).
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
