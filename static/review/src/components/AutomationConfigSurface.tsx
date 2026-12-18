import { useEffect, useRef, useState } from 'react';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import type { AutomationModeResult } from '../../../../src/application/automation.js';
import { callCommand, onAutomationSubmit, submitAutomationConfig } from '../bridge.js';

interface AutomationConfigSurfaceProps {
  /** Sample view (standalone preview). In Forge the surface configures a live routine instead. */
  view: ReviewViewPayload | null;
  /** True inside Jira Automation's action configuration panel. */
  isForge?: boolean;
  /** Previously saved action inputs from the Automation rule. */
  savedInputs?: Record<string, unknown>;
  onBackToGlobal?: () => void;
}

interface RoutineOption {
  reviewId: string;
  title: string;
  environment?: string;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function AutomationConfigSurface({ view, isForge = false, savedInputs, onBackToGlobal }: AutomationConfigSurfaceProps) {
  const [reviewId, setReviewId] = useState(str(savedInputs?.reviewId) || view?.reviewId || '');
  const [occurrence, setOccurrence] = useState(
    str(savedInputs?.occurrence) ||
      (isForge ? '' : view?.trial?.cycleKey ?? view?.periods[view.periods.length - 1]?.localDate ?? view?.now.slice(0, 10) ?? ''),
  );
  const [region, setRegion] = useState(
    str(savedInputs?.region) || view?.config.scopes.find((s) => s.id === 'west')?.id || view?.config.scopes[0]?.id || '',
  );
  const [routines, setRoutines] = useState<RoutineOption[]>([]);
  const [scopes, setScopes] = useState<Array<{ id: string; label: string }>>(view?.config.scopes ?? []);
  const [result, setResult] = useState<AutomationModeResult | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef({ reviewId, occurrence, region });
  latest.current = { reviewId, occurrence, region };

  // Live: offer only routines the signed-in user participates in.
  useEffect(() => {
    if (!isForge) return;
    void (async () => {
      const list = await callCommand<{ routines: RoutineOption[] }>('listRoutines', { mode: 'LIVE' });
      if (list.ok) setRoutines(list.data.routines.filter((r) => !r.environment || r.environment === 'LIVE'));
    })();
  }, [isForge]);

  // Live: load the selected routine's scopes for the region picker.
  useEffect(() => {
    if (!isForge || !reviewId) return;
    void (async () => {
      const res = await callCommand<ReviewViewPayload>('openReview', { mode: 'LIVE', reviewId });
      if (res.ok) {
        setScopes(res.data.config.scopes);
        if (!latest.current.region && res.data.config.scopes[0]) setRegion(res.data.config.scopes[0].id);
      }
    })();
  }, [isForge, reviewId]);

  // Live: keep Automation's form state current and handle its native "Next" button.
  useEffect(() => {
    if (!isForge || !reviewId || !region) return;
    void submitAutomationConfig({ reviewId, region, occurrence: occurrence || undefined }).then((ok) =>
      setSaved(ok ? 'Configuration staged for this rule. Use Next to save it.' : null),
    );
  }, [isForge, reviewId, region, occurrence]);

  useEffect(() => {
    if (!isForge) return;
    let unsub: () => void = () => {};
    void onAutomationSubmit(() => {
      const cur = latest.current;
      if (cur.reviewId && cur.region) void submitAutomationConfig({ ...cur, occurrence: cur.occurrence || undefined });
    }).then((u) => {
      unsub = u;
    });
    return () => unsub();
  }, [isForge]);

  const handleTest = async () => {
    setBusy(true);
    const res = await callCommand<AutomationModeResult>('checkAutomationMode', {
      reviewId,
      occurrence: occurrence || undefined,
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
            <img src="./subtract-logo.svg" alt="" width={20} height={20} aria-hidden="true" />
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
          <label htmlFor="auto-rev">Review</label>
          {isForge ? (
            <select id="auto-rev" className="select" value={reviewId} onChange={(e) => { setReviewId(e.target.value); setRegion(''); }}>
              <option value="">Select a live routine…</option>
              {routines.map((r) => (
                <option key={r.reviewId} value={r.reviewId}>{r.title}</option>
              ))}
            </select>
          ) : (
            <input id="auto-rev" className="input mono" value={reviewId} onChange={(e) => setReviewId(e.target.value)} />
          )}
        </div>
        <div className="field">
          <label htmlFor="auto-occ">Occurrence date (YYYY-MM-DD, optional)</label>
          <input id="auto-occ" className="input num" value={occurrence} placeholder="Any active cycle" onChange={(e) => setOccurrence(e.target.value.trim())} />
        </div>
        <div className="field">
          <label htmlFor="auto-reg">Region / scope</label>
          <select id="auto-reg" className="select" value={region} onChange={(e) => setRegion(e.target.value)}>
            {scopes.length === 0 ? <option value="">—</option> : null}
            {scopes.map((s) => (
              <option key={s.id} value={s.id}>{s.label} ({s.id})</option>
            ))}
          </select>
        </div>

        {saved ? <div className="muted" role="status">{saved}</div> : null}

        <button type="button" className="btn btn--primary" onClick={handleTest} disabled={busy || !reviewId || !region} data-testid="test-automation-btn">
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
