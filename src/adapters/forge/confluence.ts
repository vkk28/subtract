import api, { route, type APIResponse, type RequestInit, type Route } from '@forge/api';
import type { ConfluencePageRecord, PageSource } from '../../application/ports';
import { AppError } from '../../application/errors';
import { executeProductCall } from './http';

export type RequestConfluenceFn = (url: Route, init?: RequestInit) => Promise<APIResponse>;

function validatePageId(id: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    throw new AppError('VALIDATION_ERROR', 'Invalid Confluence content identifier.', { retryable: false });
  }
  return id;
}

/**
 * Extracts visible text safely from Confluence ADF (atlas_doc_format) or storage XHTML
 * without executing scripts or relying on a DOM parser (§9.3).
 */
export function extractVisibleTextFromAdf(node: unknown, out: string[] = []): string {
  if (!node || typeof node !== 'object') return out.join(' ');
  const rec = node as Record<string, unknown>;
  if (rec.type === 'text' && typeof rec.text === 'string') {
    out.push(rec.text);
  }
  if (rec.type === 'hardBreak') {
    out.push('\n');
  }
  if (Array.isArray(rec.content)) {
    for (const child of rec.content) {
      extractVisibleTextFromAdf(child, out);
    }
    if (rec.type === 'paragraph' || rec.type === 'heading' || rec.type === 'listItem') {
      out.push('\n');
    }
  }
  return out.join('').replace(/[ \t]+/g, ' ').replace(/\n+/g, '\n').trim();
}

export function extractVisibleTextFromStorage(xhtml: string): string {
  return xhtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n+/g, '\n')
    .trim();
}

export function extractPageVisibleText(body: {
  atlas_doc_format?: { value?: string };
  storage?: { value?: string };
} | undefined): string {
  if (!body) return '';
  if (body.atlas_doc_format?.value) {
    try {
      const parsed = JSON.parse(body.atlas_doc_format.value) as unknown;
      return extractVisibleTextFromAdf(parsed);
    } catch {
      return '';
    }
  }
  if (body.storage?.value) {
    return extractVisibleTextFromStorage(body.storage.value);
  }
  return '';
}

export class ForgeConfluenceAdapter implements PageSource {
  private readonly requestConfluence: RequestConfluenceFn;
  private readonly sleep?: (ms: number) => Promise<void>;

  constructor(opts?: { requestConfluence?: RequestConfluenceFn; sleep?: (ms: number) => Promise<void> }) {
    this.requestConfluence = opts?.requestConfluence ?? ((url, init) => api.asUser().requestConfluence(url, init));
    this.sleep = opts?.sleep;
  }

  async getPage(params: { pageId: string }): Promise<ConfluencePageRecord | null> {
    const id = validatePageId(params.pageId);
    try {
      const resp = await executeProductCall(
        () =>
          this.requestConfluence(route`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
          }),
        { idempotent: true, operationName: 'getConfluencePage', sleep: this.sleep },
      );
      const data = (await resp.json()) as {
        id: string;
        title?: string;
        status?: string;
        spaceId?: string;
        version?: { number?: number; createdAt?: string };
        body?: { atlas_doc_format?: { value?: string }; storage?: { value?: string } };
      };
      if (data.status && data.status !== 'current') {
        return null; // Only read published pages (§9.3).
      }
      return {
        id: String(data.id),
        title: data.title ?? 'Untitled page',
        spaceKey: data.spaceId ?? '',
        version: Number(data.version?.number ?? 1),
        visibleText: extractPageVisibleText(data.body),
        updatedAt: data.version?.createdAt ?? new Date().toISOString(),
        disclosureLevel: 'SHARED_SUMMARY',
      };
    } catch (err) {
      if (err instanceof AppError && (err.code === 'ACCESS_REQUIRED' || err.code === 'NOT_FOUND')) {
        return null;
      }
      throw err;
    }
  }

  async getPageVersion(params: { pageId: string; version: number }): Promise<ConfluencePageRecord | null> {
    const id = validatePageId(params.pageId);
    if (!Number.isInteger(params.version) || params.version < 1) return null;
    try {
      const resp = await executeProductCall(
        () =>
          this.requestConfluence(route`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format&version=${params.version}`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
          }),
        { idempotent: true, operationName: 'getConfluencePageVersion', sleep: this.sleep },
      );
      const data = (await resp.json()) as {
        id: string;
        title?: string;
        spaceId?: string;
        version?: { number?: number; createdAt?: string };
        body?: { atlas_doc_format?: { value?: string }; storage?: { value?: string } };
      };
      // Never let a latest version silently stand in for a missing historical one (§9.3)!
      if (data.version?.number !== params.version) {
        return null;
      }
      return {
        id: String(data.id),
        title: data.title ?? 'Untitled page',
        spaceKey: data.spaceId ?? '',
        version: params.version,
        visibleText: extractPageVisibleText(data.body),
        updatedAt: data.version?.createdAt ?? new Date().toISOString(),
        disclosureLevel: 'SHARED_SUMMARY',
      };
    } catch (err) {
      if (err instanceof AppError && (err.code === 'ACCESS_REQUIRED' || err.code === 'NOT_FOUND')) {
        return null;
      }
      throw err;
    }
  }

  async listPageVersions(params: { pageId: string }) {
    const id = validatePageId(params.pageId);
    const resp = await executeProductCall(
      () =>
        this.requestConfluence(route`/wiki/api/v2/pages/${id}/versions?limit=25`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }),
      { idempotent: true, operationName: 'listConfluencePageVersions', sleep: this.sleep },
    );
    const data = (await resp.json()) as {
      results?: Array<{ number: number; createdAt: string; message?: string }>;
    };
    return (data.results ?? []).map((v) => ({
      number: v.number,
      createdAt: v.createdAt,
      message: v.message,
    }));
  }
}
