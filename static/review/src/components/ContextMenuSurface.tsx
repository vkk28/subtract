import { useEffect, useState } from 'react';
import type { Cadence } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import type { RovoPriceRequestOutput } from '../../../../src/application/rovo.js';
import { callCommand, makeCmdId, openGlobalReview } from '../bridge.js';
import { formatDelta, formatMinutesBoth } from '../utils/format.js';

interface ContextMenuSurfaceProps {
  view: ReviewViewPayload;
  pageId: string;
  selectedText: string;
  onBackToGlobal?: () => void;
  onRefresh: () => Promise<void>;
  liveRoutines?: Array<{ reviewId: string; title: string }>;
  onSelectRoutine?: (reviewId: string) => Promise<void>;
  onViewUpdated?: (view: ReviewViewPayload) => void;
}

interface DiscoveredLink {
  id: string;
  toTitle: string;
  toType?: string;
  ownerActorId?: string;
  ownerDisplayName?: string;
  status: string;
  pageVersion?: number;
}

export function ContextMenuSurface({
  view,
  pageId,
  selectedText,
  onBackToGlobal,
  onRefresh,
  liveRoutines = [],
  onSelectRoutine,
  onViewUpdated,
}: ContextMenuSurfaceProps) {
  const [graphMsg, setGraphMsg] = useState<string | null>(null);
  const [graphBusy, setGraphBusy] = useState(false);
  const [cadence, setCadence] = useState<Cadence>('WEEKLY');
  const [occurrenceIndex, setOccurrenceIndex] = useState(0);
  const [pricing, setPricing] = useState<RovoPriceRequestOutput | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isSample = view.environment === 'SAMPLE';
  const pricingStartDate = isSample
    ? '2026-11-06'
    : view.periods[view.periods.length - 1]?.localDate ?? view.now.slice(0, 10);
  const financeLink = view.config.discoveryLinks.find((l) => l.toType === 'CONFLUENCE_PAGE');
  const pageLinks: DiscoveredLink[] = isSample ? [] : view.config.discoveryLinks.filter((l) => l.toType === 'CONFLUENCE_PAGE');

  const handleDiscover = async () => {
    setGraphBusy(true);
    setGraphMsg(null);
    const res = await callCommand<{ links: DiscoveredLink[]; partial: boolean; warnings: string[]; graphAvailable: boolean }>('discoverUses', {
      reviewId: view.reviewId,
      mode: 'LIVE',
      briefPageId: pageId,
    });
    if (res.ok) {
      const found = res.data.links.filter((l) => l.toType === 'CONFLUENCE_PAGE').length;
      setGraphMsg(
        `Teamwork Graph: ${found} linked page(s)${res.data.partial ? ' (partial)' : ''}.${res.data.warnings.length ? ` ${res.data.warnings.join(' ')}` : ''}`,
      );
      await onRefresh();
    } else {
      setGraphMsg(`${res.error.code}: ${res.error.message}`);
    }
    setGraphBusy(false);
  };

  const handleConfirmLink = async (linkId: string, decision: 'BINDING_WEEKLY' | 'BINDING_CLOSE_ONLY' | 'DISMISS') => {
    setGraphBusy(true);
    setGraphMsg(null);
    const res = await callCommand<ReviewViewPayload>('confirmUse', {
      commandId: makeCmdId('use'),
      expectedRevision: view.revision,
      reviewId: view.reviewId,
      mode: 'LIVE',
      discoveryLinkId: linkId,
      decision,
    });
    if (res.ok) {
      onViewUpdated?.(res.data);
      setGraphMsg(`Owner decision saved: ${decision}.`);
    } else {
      setGraphMsg(`${res.error.code}: ${res.error.message}`);
    }
    setGraphBusy(false);
  };
  const existingBinding = view.config.confluenceBindings.find((b) => b.pageId === pageId);
  const pageVersionLabel = existingBinding ? `v${existingBinding.pageVersion}` : isSample ? 'v7' : 'current version';

  useEffect(() => {
    let active = true;
    const load = async () => {
      const res = await callCommand<RovoPriceRequestOutput>('rovoPriceRequest', {
        reviewId: view.reviewId,
        cadence,
        startDate: pricingStartDate,
        sampleActorId: isSample ? view.actorId : undefined,
      });
      if (active && res.ok) setPricing(res.data);
    };
    void load();
    return () => {
      active = false;
    };
  }, [view.reviewId, view.actorId, cadence, pricingStartDate, isSample]);

  const handleBind = async () => {
    setBusy(true);
    setErrMsg(null);
    const res = await callCommand<{ binding: { id: string; pageVersion: number }; occurrenceCount: number }>('bindConfluenceSelection', {
      commandId: makeCmdId('cbind'),
      expectedRevision: view.revision,
      reviewId: view.reviewId,
      mode: view.environment,
      pageId,
      selectedText,
      occurrenceIndex,
      cadence,
    });
    if (res.ok) {
      setSavedMsg(`Bound to page v${res.data.binding.pageVersion} (occurrence ${occurrenceIndex + 1} of ${res.data.occurrenceCount}).`);
      await onRefresh();
    } else {
      setErrMsg(`${res.error.code}: ${res.error.message}`);
    }
    setBusy(false);
  };

  return (
    <main className="main-wrap main-wrap--narrow" id="main-content" data-testid="context-menu-surface">
      <div className="card stack">
        <div className="row row--between">
          <div className="row">
            <img src="./subtract-logo.svg" alt="" width={20} height={20} aria-hidden="true" />
            <strong style={{ fontSize: 14 }}>Price this request</strong>
            {view.environment === 'SAMPLE' ? <span className="sample-pill">Sample</span> : null}
          </div>
          {onBackToGlobal ? (
            <button type="button" className="btn btn--sm btn--subtle" onClick={onBackToGlobal}>
              Full app
            </button>
          ) : null}
        </div>

        {!isSample && liveRoutines.length > 1 && onSelectRoutine ? (
          <div className="field">
            <label htmlFor="cm-routine">Live routine to price</label>
            <select id="cm-routine" className="select" value={view.reviewId} onChange={(e) => void onSelectRoutine(e.target.value)}>
              {liveRoutines.map((r) => (
                <option key={r.reviewId} value={r.reviewId}>
                  {r.title}
                </option>
              ))}
            </select>
          </div>
        ) : !isSample ? (
          <div className="muted">Routine: {view.config.title}</div>
        ) : null}

        <div className="callout callout--info">
          <div className="muted">Selected phrase (page {pageId}, {pageVersionLabel}):</div>
          <strong style={{ fontSize: 15 }}>“{selectedText}”</strong>
        </div>

        <div className="field">
          <label htmlFor="cm-occ">If phrase appears multiple times, choose occurrence</label>
          <select id="cm-occ" className="select" value={occurrenceIndex} onChange={(e) => setOccurrenceIndex(Number(e.target.value))}>
            {isSample ? (
              <>
                <option value={0}>Occurrence 1 — “…submit all five detailed update packs every Friday by 13:00 UTC.”</option>
                <option value={1}>Occurrence 2 — “…shares a single reviewed list … every Friday afternoon.”</option>
              </>
            ) : (
              <>
                <option value={0}>Occurrence 1 (first match on page)</option>
                <option value={1}>Occurrence 2 (second match on page)</option>
                <option value={2}>Occurrence 3 (third match on page)</option>
              </>
            )}
          </select>
        </div>

        <div className="field">
          <label htmlFor="cm-cadence">Cadence to price (4 Fridays from {pricingStartDate})</label>
          <select id="cm-cadence" className="select" value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)}>
            <option value="WEEKLY">Every Friday (weekly full detail)</option>
            <option value="MONTHLY_CLOSE">Monthly close only (recommended)</option>
          </select>
        </div>

        {pricing ? (
          <div className="kpi" data-testid="cm-pricing-kpi">
            <div className="kpi__label">4-Friday total ({cadence})</div>
            <div className="kpi__value num">{formatMinutesBoth(pricing.proposedTotalMinutes)}</div>
            <div className="kpi__meta">
              Current close-aware baseline: {formatMinutesBoth(pricing.baseTotalMinutes)} • Delta:{' '}
              <strong>{formatDelta(pricing.deltaTotalMinutes)}</strong>
            </div>
          </div>
        ) : null}

        {!isSample ? (
          <div className="stack" data-testid="cm-graph">
            <div className="row">
              <button type="button" className="btn btn--sm" onClick={() => void handleDiscover()} disabled={graphBusy}>
                {graphBusy ? 'Checking…' : 'Find linked pages (Teamwork Graph)'}
              </button>
            </div>
            {graphMsg ? <div className="muted" role="status">{graphMsg}</div> : null}
            {pageLinks.map((l) => {
              const isOwner = l.ownerActorId === view.actorId;
              return (
                <div key={l.id} className="callout callout--warn">
                  <div>
                    <strong>{l.toTitle}</strong> • Owner: <strong>{l.ownerDisplayName ?? l.ownerActorId ?? 'unknown'}</strong> • Status: {l.status}
                  </div>
                  {l.status === 'SUGGESTED' ? (
                    isOwner ? (
                      <div className="row section-gap">
                        <button type="button" className="btn btn--sm" onClick={() => void handleConfirmLink(l.id, 'BINDING_CLOSE_ONLY')} disabled={graphBusy}>
                          Owner: needed at close only
                        </button>
                        <button type="button" className="btn btn--sm" onClick={() => void handleConfirmLink(l.id, 'BINDING_WEEKLY')} disabled={graphBusy}>
                          Owner: needed every Friday
                        </button>
                        <button type="button" className="btn btn--sm" onClick={() => void handleConfirmLink(l.id, 'DISMISS')} disabled={graphBusy}>
                          Owner: not a dependency
                        </button>
                      </div>
                    ) : (
                      <div className="muted">Only the page owner can confirm this dependency.</div>
                    )
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {financeLink && isSample ? (
          <div className="callout callout--warn">
            <strong>Teamwork Graph linked checklist:</strong> {financeLink.toTitle} (v{financeLink.pageVersion ?? 1}) • Owner:{' '}
            <strong>{financeLink.ownerDisplayName ?? financeLink.ownerActorId}</strong>. Only the owner can confirm the binding cadence.
          </div>
        ) : null}

        {errMsg ? <div className="callout callout--danger">{errMsg}</div> : null}
        {savedMsg ? <div className="callout callout--success">{savedMsg}</div> : null}

        <div className="row">
          <button type="button" className="btn btn--primary btn--sm" onClick={handleBind} disabled={busy}>
            Save wording reference
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              if (onBackToGlobal) onBackToGlobal();
              else void openGlobalReview(view.reviewId, 'repair');
            }}
          >
            Open details in SUBTRACT
          </button>
        </div>
      </div>
    </main>
  );
}
