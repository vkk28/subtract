import type { DiscoveryLink } from '@subtract/contracts';
import type { GraphDiscovery, GraphDiscoveryResult } from '../../application/ports';

export class FakeGraphAdapter implements GraphDiscovery {
  linkedPages = new Map<string, DiscoveryLink[]>();
  pageOwners = new Map<string, Array<{ actorId: string; displayName: string }>>();
  jiraHierarchy = new Map<string, DiscoveryLink[]>();
  partialMode = false;
  warnings: string[] = [];

  async findLinkedConfluencePages(params: { pageId: string }): Promise<GraphDiscoveryResult> {
    const links = this.linkedPages.get(params.pageId) ?? [];
    return {
      links: links.map((l) => ({ ...l })),
      hasNextPage: false,
      endCursor: null,
      partial: this.partialMode,
      warnings: [...this.warnings],
    };
  }

  async findConfluencePageOwners(params: { pageId: string }) {
    return (this.pageOwners.get(params.pageId) ?? []).map((o) => ({ ...o }));
  }

  async findJiraWorkItemHierarchy(params: { issueId: string }): Promise<GraphDiscoveryResult> {
    const links = this.jiraHierarchy.get(params.issueId) ?? [];
    return {
      links: links.map((l) => ({ ...l })),
      hasNextPage: false,
      endCursor: null,
      partial: this.partialMode,
      warnings: [...this.warnings],
    };
  }
}
