import { lazy, Suspense, useEffect, useState } from 'react';
import { openGlobalReview } from '../bridge.js';
import { BrandMark } from './BrandMark.js';
import { useActions } from './actions.js';

const WordingPanel = lazy(() => import('./WordingPanel.js').then((m) => ({ default: m.WordingPanel })));

interface Match {
  occurrenceIndex: number;
  before: string;
  match: string;
  after: string;
}
interface Link {
  id: string;
  toTitle: string;
  ownerDisplayName?: string;
  status: string;
}

/**
 * Confluence: highlight a sentence and see what it costs. Pick the exact occurrence, link it to specific
 * requirements, compare both schedules, and leave the confirmation to the accountable owner.
 */
export function ContextMenuSurface({ pageId, selectedText, routines, onPickRoutine, onBackToGlobal }: { pageId: string; selectedText: string; routines: Array<{ reviewId: string; title: string }>; onPickRoutine: (id: string) => void; onBackToGlobal?: () => void }) {
  const { view, read, run, busy, isSample } = useActions();
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [occ, setOcc] = useState(0);
  const [pageInfo, setPageInfo] = useState<{ title: string; version: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const [graphMsg, setGraphMsg] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMoreLinks, setHasMoreLinks] = useState(false);
  const bindingId: string | undefined = undefined;
  const reviewId = view?.reviewId;

  useEffect(() => {
    if (!reviewId) return;
    let live = true;
    void (async () => {
      const res = await read<{ pageTitle: string; pageVersion: number; matches: Match[] }>('findPassage', { pageId, selectedText });
      if (!live) return;
      if (res.ok) { setMatches(res.data.matches); setPageInfo({ title: res.data.pageTitle, version: res.data.pageVersion }); setErr(null); }
      else setErr(res.error.message);
    })();
    return () => { live = false; };
  }, [reviewId, pageId, selectedText]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!view) {
    return (
      <main className="main-wrap main-wrap--narrow" id="main-content" data-testid="context-menu-surface">
        <div className="card stack">
          <div className="row"><BrandMark size={20} decorative /><strong>Price this request</strong></div>
          <div className="callout callout--info" data-testid="cm-empty">
            <strong>No review you can open is linked to this page yet.</strong>
            <div className="muted">Start a review of the report this sentence describes, or ask its coordinator to add you. Nothing is chosen for you.</div>
          </div>
          {routines.length > 0 ? <ul style={{ listStyle: 'none', padding: 0 }}>{routines.map((r) => <li key={r.reviewId}><button type="button" className="btn btn--sm" onClick={() => onPickRoutine(r.reviewId)}>{r.title}</button></li>)}</ul> : null}
        </div>
      </main>
    );
  }
  const existing = view.config.confluenceBindings.find((b) => b.pageId === pageId && b.selectedText === selectedText && b.occurrenceIndex === occ && b.status !== 'DISMISSED');
  const active = bindingId ?? existing?.id;
  const bind = async () => {
    setErr(null);
    const r = await run('bindConfluenceSelection', { pageId, selectedText, occurrenceIndex: occ, contextBefore: matches?.[occ]?.before.slice(-80) ?? '', contextAfter: matches?.[occ]?.after.slice(0, 80) ?? '' }, 'The passage is saved. Link it to the requirements it governs next.');
    if (!r.ok && !r.stale) setErr(r.error.message);
  };
  const discover = async (cursor?: string | null) => {
    setGraphMsg(null);
    const r = await read<{ links: Link[]; partial: boolean; warnings: string[]; graphAvailable: boolean; hasMore?: boolean; nextCursor?: string | null }>('discoverUses', { briefPageId: pageId, ...(cursor ? { cursor } : {}) });
    if (r.ok) {
      setLinks((prev) => {
        if (!cursor) return r.data.links;
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...r.data.links.filter((x) => !seen.has(x.id))];
      });
      setHasMoreLinks(Boolean(r.data.hasMore && r.data.nextCursor));
      setNextCursor(r.data.nextCursor ?? null);
      setGraphMsg(!r.data.graphAvailable ? 'Teamwork Graph is not available here, so link requirements by hand. This does not mean there are no dependencies.' : r.data.partial ? `Partial result: ${r.data.warnings.join(' ')} Missing results are not evidence of no dependency.` : `${r.data.links.length} related source(s) found. Suggestions only; an owner confirms before anything binds.`);
    } else setGraphMsg(r.error.message);
  };
  return (
    <main className="main-wrap main-wrap--narrow" id="main-content" data-testid="context-menu-surface">
      <div className="stack" style={{ gap: 12 }}>
        <div className="card stack">
          <div className="row row--between">
            <div className="row"><BrandMark size={20} decorative /><strong>Price this request</strong>{isSample ? <span className="sample-pill">Sample</span> : null}</div>
            <button type="button" className="btn btn--sm btn--subtle" onClick={() => (onBackToGlobal ? onBackToGlobal() : void openGlobalReview(view.reviewId, 'decisions'))}>Open review</button>
          </div>
          {routines.length > 1 ? (
            <div className="field"><label htmlFor="cm-routine">Review</label>
              <select id="cm-routine" className="select" value={view.reviewId} onChange={(e) => onPickRoutine(e.target.value)}>{routines.map((r) => <option key={r.reviewId} value={r.reviewId}>{r.title}</option>)}</select></div>
          ) : <div className="muted">Review: {view.config.title}</div>}
          <fieldset style={{ border: 0, padding: 0 }}>
            <legend><strong>“{selectedText}”</strong> on {pageInfo ? `${pageInfo.title} (version ${pageInfo.version})` : 'this page'}</legend>
            {matches === null && !err ? <p className="muted" role="status">Finding the passage…</p> : null}
            {matches && matches.length === 0 ? <div className="callout callout--warn">That text is not on the current published version. Refresh the page and select it again.</div> : null}
            {matches?.map((m) => (
              <label key={m.occurrenceIndex} className="row" style={{ gap: 8, alignItems: 'flex-start', padding: '4px 0' }}>
                <input type="radio" name="occurrence" checked={occ === m.occurrenceIndex} onChange={() => setOcc(m.occurrenceIndex)} />
                <span>Match {m.occurrenceIndex + 1}: <span className="muted">…{m.before}</span><mark>{m.match}</mark><span className="muted">{m.after}…</span></span>
              </label>
            ))}
          </fieldset>
          {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
          <div className="row">
            {!existing ? <button type="button" className="btn btn--primary btn--sm" disabled={busy || !matches?.length} onClick={() => void bind()} data-testid="cm-bind-btn">Use this passage</button> : <span className="lozenge lozenge--success">Saved · {existing.status === 'UNBOUND' ? 'not linked to requirements yet' : existing.status.toLowerCase().replace('_', ' ')}</span>}
            {!isSample ? <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void discover(null)}>Find related work</button> : null}
            {!isSample && hasMoreLinks && nextCursor ? <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void discover(nextCursor)}>Load more related work</button> : null}
          </div>
          {graphMsg ? <div className="callout callout--info" role="status">{graphMsg}</div> : null}
          {links.length > 0 ? <ul>{links.map((l) => <li key={l.id}>{l.toTitle} — {l.status.toLowerCase().replace(/_/g, ' ')}{l.ownerDisplayName ? `, owner ${l.ownerDisplayName}` : ', owner unknown'}</li>)}</ul> : null}
        </div>
        <Suspense fallback={<p className="muted" role="status">Loading…</p>}>
          <WordingPanel key={active ?? 'none'} bindingId={active} defaultStart={isSample ? '2026-11-06' : undefined} />
        </Suspense>
      </div>
    </main>
  );
}
