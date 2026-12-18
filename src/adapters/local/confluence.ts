import type { ConfluencePageRecord, PageSource } from '../../application/ports';

export class FakeConfluenceAdapter implements PageSource {
  private readonly pages = new Map<string, ConfluencePageRecord[]>();
  readonly deniedActors = new Set<string>();

  addPage(page: ConfluencePageRecord): void {
    const list = this.pages.get(page.id) ?? [];
    list.push({ ...page });
    list.sort((a, b) => a.version - b.version);
    this.pages.set(page.id, list);
  }

  async getPage(params: { actorId: string; pageId: string }): Promise<ConfluencePageRecord | null> {
    if (this.deniedActors.has(params.actorId)) return null;
    const list = this.pages.get(params.pageId);
    if (!list || list.length === 0) return null;
    const latest = list[list.length - 1]!;
    if (latest.restricted) return null;
    return { ...latest };
  }

  async getPageVersion(params: { actorId: string; pageId: string; version: number }): Promise<ConfluencePageRecord | null> {
    if (this.deniedActors.has(params.actorId)) return null;
    const list = this.pages.get(params.pageId);
    const found = list?.find((p) => p.version === params.version);
    if (!found || found.restricted) return null;
    return { ...found };
  }

  async listPageVersions(params: { actorId: string; pageId: string }) {
    if (this.deniedActors.has(params.actorId)) return [];
    const list = this.pages.get(params.pageId) ?? [];
    return list.filter((p) => !p.restricted).map((p) => ({ number: p.version, createdAt: p.updatedAt }));
  }
}
