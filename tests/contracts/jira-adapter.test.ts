import { describe, expect, it } from 'vitest';
import type { APIResponse } from '@forge/api';
import { escapeJqlLiteral, ForgeJiraAdapter, toAdfDocument } from '../../src/adapters/forge/jira.js';

function mockResp(status: number, body: unknown, headers: Record<string, string> = {}): APIResponse {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: {
      get: (k: string) => lower.get(k.toLowerCase()) ?? null,
      has: (k: string) => lower.has(k.toLowerCase()),
      append: () => {},
      delete: () => {},
      set: () => {},
      forEach: () => {},
    },
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

const noSleep = async () => {};

describe('ForgeJiraAdapter contract tests', () => {
  it('escapes JQL literals safely and rejects invalid project keys', async () => {
    expect(escapeJqlLiteral('foo"bar\\baz')).toBe('"foo\\"bar\\\\baz"');
    const adapter = new ForgeJiraAdapter({
      requestJira: async () => mockResp(200, { issues: [] }),
      sleep: noSleep,
    });
    await expect(
      adapter.searchIssuesPage({ projectKeys: ['BAD; DROP'], fields: ['status'] }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('retries 429 and 5xx on reads (honoring Retry-After), never retries 401/403/404', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const adapter = new ForgeJiraAdapter({
      sleep: async (ms) => { sleeps.push(ms); },
      requestJira: async () => {
        calls++;
        if (calls === 1) return mockResp(429, {}, { 'Retry-After': '1' });
        if (calls === 2) return mockResp(503, {});
        return mockResp(200, { values: [{ id: '1', key: 'OPS', name: 'Ops' }] });
      },
    });
    const projects = await adapter.listProjects();
    expect(calls).toBe(3);
    expect(sleeps[0]).toBe(1000);
    expect(projects[0]?.key).toBe('OPS');

    for (const status of [401, 403]) {
      let c = 0;
      const a = new ForgeJiraAdapter({
        sleep: noSleep,
        requestJira: async () => { c++; return mockResp(status, {}); },
      });
      await expect(a.listProjects()).rejects.toMatchObject({ code: 'ACCESS_REQUIRED' });
      expect(c).toBe(1);
    }

    let c404 = 0;
    const a404 = new ForgeJiraAdapter({
      sleep: noSleep,
      requestJira: async () => { c404++; return mockResp(404, {}); },
    });
    await expect(a404.listProjects()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(c404).toBe(1);
  });

  it('NEVER retries createIssue on 5xx or network error and returns WRITE_UNCERTAIN', async () => {
    let calls = 0;
    const adapter = new ForgeJiraAdapter({
      sleep: noSleep,
      requestJira: async () => { calls++; return mockResp(502, { message: 'bad gateway' }); },
    });
    await expect(
      adapter.createIssue({
        projectKey: 'OPS',
        issueTypeId: '10001',
        summary: 'Test',
        description: 'Hello\nWorld',
        assigneeId: null,
        labels: ['subtract-ref-123'],
      }),
    ).rejects.toMatchObject({ code: 'WRITE_UNCERTAIN' });
    expect(calls).toBe(1);

    // Network drop after dispatch
    let calls2 = 0;
    const adapter2 = new ForgeJiraAdapter({
      sleep: noSleep,
      requestJira: async () => { calls2++; throw new Error('socket hang up'); },
    });
    await expect(
      adapter2.createIssue({ projectKey: 'OPS', issueTypeId: '10001', summary: 'T', description: 'D', assigneeId: null, labels: [] }),
    ).rejects.toMatchObject({ code: 'WRITE_UNCERTAIN' });
    expect(calls2).toBe(1);
  });

  it('treats issues omitted from the final bulkFetchChangelogs page as verified zero-edit (live Jira behavior)', async () => {
    const adapter = new ForgeJiraAdapter({
      sleep: noSleep,
      requestJira: async () =>
        mockResp(200, {
          issueChangeLogs: [
            {
              issueId: '100',
              changeHistories: [
                {
                  id: '55',
                  created: '2026-12-02T10:00:00.000+0000',
                  author: { accountId: 'acc-1' },
                  items: [{ fieldId: 'duedate', fromString: '2026-12-11', toString: '2026-12-18' }],
                },
              ],
            },
            { issueId: '101', changeHistories: [] }, // verified zero edits
            // 102 is omitted: live Jira omits issues with no matching changelog entries.
          ],
        }),
    });
    const res = await adapter.bulkFetchChangelogs({ issueIds: ['100', '101', '102'], fieldIds: ['duedate'] });
    expect(res.events).toHaveLength(1);
    expect(res.events[0]?.subjectId).toBe('100');
    expect(res.zeroEditIssueIds).toEqual(['101', '102']);
    expect(res.missingIssueIds).toEqual([]);
  });

  it('does not classify issues absent from a non-final bulkFetchChangelogs page', async () => {
    const adapter = new ForgeJiraAdapter({
      sleep: noSleep,
      requestJira: async () => mockResp(200, { issueChangeLogs: [{ issueId: '100', changeHistories: [] }], nextPageToken: 'p2' }),
    });
    const res = await adapter.bulkFetchChangelogs({ issueIds: ['100', '101'], fieldIds: ['duedate'] });
    expect(res.nextPageToken).toBe('p2');
    expect(res.zeroEditIssueIds).toEqual(['100']);
    expect(res.missingIssueIds).toEqual([]);
  });

  it('formats Atlassian Document Format paragraphs safely', () => {
    const adf = toAdfDocument('Line one\n\nLine two');
    expect(adf.type).toBe('doc');
    expect(adf.version).toBe(1);
    expect((adf.content as unknown[]).length).toBe(2);
  });
});
