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
}

export function ContextMenuSurface({
  view,
  pageId,
  selectedText,
  onBackToGlobal,
  onRefresh,
}: ContextMenuSurfaceProps) {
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
  const existingBinding = view.config.confluenceBindings.find((b) => b.pageId === pageId);
  const pageVersionLabel = existingBinding ? `v${existingBinding.pageVersion}` : isSample ? 'v7' : 'current version';

  useEffect(() => {
    let active = true;
    const load = async () => {
      const res = await callCommand<RovoPriceRequestOutput>('rovoPriceRequest', {
        reviewId: view.reviewId,
        cadence,
        startDate: pricingStartDate,
        sampleActorId: view.actorId,
      });
      if (active && res.ok) setPricing(res.data);
    };
    void load();
    return () => {
      active = false;
    };
  }, [view.reviewId, view.actorId, cadence, pricingStartDate]);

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
            <img src="./icon.svg" alt="" width={20} height={20} aria-hidden="true" />
            <strong style={{ fontSize: 14 }}>Price this request</strong>
            {view.environment === 'SAMPLE' ? <span className="sample-pill">Sample</span> : null}
          </div>
          {onBackToGlobal ? (
            <button type="button" className="btn btn--sm btn--subtle" onClick={onBackToGlobal}>
              Full app
            </button>
          ) : null}
        </div>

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

        {financeLink ? (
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
