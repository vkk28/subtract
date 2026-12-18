import { useState } from 'react';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import type { AutomationModeResult } from '../../../../src/application/automation.js';
import { callCommand } from '../bridge.js';

interface AutomationConfigSurfaceProps {
  view: ReviewViewPayload;
  onBackToGlobal?: () => void;
}

export function AutomationConfigSurface({ view, onBackToGlobal }: AutomationConfigSurfaceProps) {
  const [reviewId, setReviewId] = useState(view.reviewId);
  const [occurrence, setOccurrence] = useState(view.trial?.cycleKey ?? view.periods[view.periods.length - 1]?.localDate ?? view.now.slice(0, 10));
  const [region, setRegion] = useState(view.config.scopes.find((s) => s.id === 'west')?.id ?? view.config.scopes[0]?.id ?? 'west');
  const [result, setResult] = useState<AutomationModeResult | null>(null);
  const [busy, setBusy] = useState(false);

  const handleTest = async () => {
    setBusy(true);
    const res = await callCommand<AutomationModeResult>('checkAutomationMode', {
      reviewId,
      occurrence,
      region,
    });
    if (res.ok) setResult(res.data);
    setBusy(false);
  };

  return (
    <main className="main-wrap main-wrap--narrow" id="main-content" data-testid="automation-config-surface">
      <div className="card stack">
        <div className="row row--between">
          <div className="row">
            <img src="./icon.svg" alt="" width={20} height={20} aria-hidden="true" />
            <strong style={{ fontSize: 14 }}>Automation: Check SUBTRACT cycle mode</strong>
          </div>
          {onBackToGlobal ? (
            <button type="button" className="btn btn--sm btn--subtle" onClick={onBackToGlobal}>
              Full app
            </button>
          ) : null}
        </div>

        <p className="muted">
          Returns a typed <code>mode</code> smart value of <code>FULL</code>, <code>CHECK</code>, or <code>SKIP</code> from a fresh, verified trial state. Always defaults safely to <code>FULL</code> if absent, stale, unauthenticated, expired, or uncertain.
        </p>

        <div className="field">
          <label htmlFor="auto-rev">Review ID</label>
          <input id="auto-rev" className="input mono" value={reviewId} onChange={(e) => setReviewId(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="auto-occ">Occurrence date (YYYY-MM-DD)</label>
          <input id="auto-occ" className="input num" value={occurrence} onChange={(e) => setOccurrence(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="auto-reg">Region / scope</label>
          <select id="auto-reg" className="select" value={region} onChange={(e) => setRegion(e.target.value)}>
            {view.config.scopes.map((s) => (
              <option key={s.id} value={s.id}>{s.label} ({s.id})</option>
            ))}
          </select>
        </div>

        <button type="button" className="btn btn--primary" onClick={handleTest} disabled={busy} data-testid="test-automation-btn">
          Test smart value output
        </button>

        {result ? (
          <div className={`callout ${result.verified ? 'callout--success' : 'callout--warn'}`} data-testid="automation-result">
            <div className="row row--between">
              <strong>mode = <code>{result.mode}</code></strong>
              <span className="lozenge">{result.verified ? 'Verified trial' : 'Fail-safe default'}</span>
            </div>
            <p style={{ margin: '6px 0 0' }}>{result.reason}</p>
            {result.expiresAt ? <div className="muted">Expires: {result.expiresAt}</div> : null}
          </div>
        ) : null}

        <div className="callout callout--info">
          <strong>Rule owner reminder:</strong> Maintain a separate human recovery owner and manual fallback outside Automation in case a rule halts or is delayed.
        </div>
      </div>
    </main>
  );
}
