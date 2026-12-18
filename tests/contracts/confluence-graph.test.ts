import { describe, expect, it } from 'vitest';
import type { APIResponse } from '@forge/api';
import {
  extractVisibleTextFromAdf,
  extractVisibleTextFromStorage,
  ForgeConfluenceAdapter,
} from '../../src/adapters/forge/confluence.js';
import { buildConfluencePageAri, ForgeGraphAdapter } from '../../src/adapters/forge/graph.js';

function mockResp(status: number, body: unknown): APIResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: () => null, has: () => false, append: () => {}, delete: () => {}, set: () => {}, forEach: () => {} },
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

describe('ForgeConfluenceAdapter & ForgeGraphAdapter contract tests', () => {
  it('safely extracts visible text from ADF and storage XHTML without executing scripts', () => {
    const adf = {
      type: 'doc',
      version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Submit packs every Friday.' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Second paragraph.' }] },
      ],
    };
    expect(extractVisibleTextFromAdf(adf)).toBe('Submit packs every Friday.\nSecond paragraph.');
    expect(
      extractVisibleTextFromStorage('<p>Hello <script>alert(1)</script><strong>world</strong></p><style>.x{}</style>'),
    ).toBe('Hello world');
  });

  it('rejects draft Confluence pages and never lets latest version substitute for a missing historical version', async () => {
    const adapter = new ForgeConfluenceAdapter({
      sleep: async () => {},
      requestConfluence: async (url) => {
        const s = String(url.value);
        if (s.includes('draft')) return mockResp(200, { id: 'draft', status: 'draft', version: { number: 1 } });
        if (s.includes('version=2')) return mockResp(200, { id: 'p1', status: 'current', version: { number: 5 } }); // wrong version returned!
        return mockResp(403, {});
      },
    });
    expect(await adapter.getPage({ pageId: 'draft' })).toBeNull();
    expect(await adapter.getPageVersion({ pageId: 'p1', version: 2 })).toBeNull();
    expect(await adapter.getPage({ pageId: 'secret' })).toBeNull();
  });

  it('caps Teamwork Graph page size at 25, detects HTTP 200 GraphQL errors, and stops on repeated cursor', async () => {
    expect(buildConfluencePageAri('cloud-1', '123')).toBe('ari:cloud:confluence:cloud-1:page/123');
    let seenFirst = 0;
    const graph = new ForgeGraphAdapter({
      requestGraph: async (_q, vars) => {
        seenFirst = Number(vars?.first ?? 0);
        return mockResp(200, {
          data: {
            confluencePageLinkedConfluencePages: {
              edges: [
                {
                  node: {
                    id: 'ari:cloud:confluence:cloud-1:page/200',
                    pageId: '200',
                    title: 'Finance Checklist',
                    owner: { accountId: 'acc-claire', name: 'Claire' },
                  },
                },
                { node: null }, // inaccessible node
              ],
              pageInfo: { hasNextPage: true, endCursor: 'cur-1' },
            },
          },
          errors: [{ message: 'Partial permission denial on one edge' }],
        });
      },
    });

    const res = await graph.findLinkedConfluencePages({ cloudId: 'cloud-1', pageId: '100', limit: 99, cursor: 'cur-1' });
    expect(seenFirst).toBe(25);
    expect(res.partial).toBe(true);
    expect(res.hasNextPage).toBe(false); // repeated cursor 'cur-1' stopped!
    expect(res.links).toHaveLength(1);
    expect(res.links[0]).toMatchObject({ ownerActorId: 'acc-claire', ownerDisplayName: 'Claire', status: 'SUGGESTED' });
    expect(res.warnings.some((w) => w.includes('Partial permission'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('Repeated Teamwork Graph cursor'))).toBe(true);
  });

  it('maps Teamwork Graph 403/429 and filters jiraWorkItemHierarchy to allowed project keys', async () => {
    const denied = new ForgeGraphAdapter({ requestGraph: async () => mockResp(403, {}) });
    await expect(denied.findLinkedConfluencePages({ cloudId: 'c', pageId: '1' })).rejects.toMatchObject({ code: 'ACCESS_REQUIRED' });

    const limited = new ForgeGraphAdapter({ requestGraph: async () => mockResp(429, {}) });
    await expect(limited.findLinkedConfluencePages({ cloudId: 'c', pageId: '1' })).rejects.toMatchObject({ code: 'RATE_LIMITED' });

    const hier = new ForgeGraphAdapter({
      requestGraph: async () =>
        mockResp(200, {
          data: {
            jiraWorkItemHierarchy: {
              edges: [
                { node: { id: 'ari:1', key: 'OPS-1', summary: 'Allowed' } },
                { node: { id: 'ari:2', key: 'SECRET-1', summary: 'Other' } },
                { node: { id: 'ari:3', summary: 'No key' } },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        }),
    });
    const out = await hier.findJiraWorkItemHierarchy({ cloudId: 'c', issueId: '10', allowedProjectKeys: ['OPS'] });
    expect(out.links.map((l) => l.toTitle)).toEqual(['OPS-1 • Allowed']);
  });
});
