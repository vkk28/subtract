import { useEffect, useRef, useState } from 'react';
import type { JobCheckpoint } from '@subtract/contracts';
import { callCommand, makeCmdId } from '../bridge.js';
import { formatIsoShort } from '../utils/format.js';
import { useActions } from './actions.js';

interface CaptureResult {
  checkpoint: JobCheckpoint;
  captureId: string;
  done: boolean;
  completeness: string;
  emptyConfirmed: boolean;
  processedCount: number;
  eventCount: number;
  progress: { phase: string; issuePages: number; changelogPages: number; worklogPages: number; counts: { issues: number; restricted: number; managedExcluded: number; events: number; worklogs: number }; expectedTotal: number | null };
  missingReasons: string[];
  warnings: string[];
  lastError: string | null;
}

const KEY = (reviewId: string) => `subtract_capture_${reviewId}`;

/** Resumable Jira capture with visible progress, retry and cancel. Resumes exactly the same capture after a reload. */
export function SourcePanel() {
  const { view, reload, announce } = useActions();
  const [res, setRes] = useState<CaptureResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [end,setEnd]=useState('');
  const [weeks, setWeeks] = useState(1);
  const [worklogs, setWorklogs] = useState(false);
  const cancelled = useRef(false);
  const reviewId = view?.reviewId;

  useEffect(() => {
    setRes(null);
    setErr(null);
  }, [reviewId]);

  if (!view || view.environment !== 'LIVE') {
    return (
      <section className="card"><h2 className="card__title">Sources</h2><p className="muted">The sample uses synthetic history. Install SUBTRACT on your Jira site to capture real history.</p></section>
    );
  }
  const periodKey = end || view.trial?.cycleKey || view.nextOccurrence;

  const drive = async (first: CaptureResult | null) => {
    cancelled.current = false;
    setBusy(true);
    setErr(null);
    let cur = first;
    for (let guard = 0; guard < 60 && !cancelled.current; guard++) {
      const r: Awaited<ReturnType<typeof callCommand<CaptureResult>>> = cur
        ? await callCommand<CaptureResult>('continueCapture', { commandId: makeCmdId('cc'), reviewId: view.reviewId, mode: 'LIVE', jobId: cur.checkpoint.jobId })
        : await callCommand<CaptureResult>('capturePage', { commandId: makeCmdId('cap'), reviewId: view.reviewId, mode: 'LIVE', periodKey, historyWeeks: weeks, includeWorklogs: worklogs });
      if (!r.ok) {
        setErr(r.error.message);
        break;
      }
      cur = r.data;
      setRes(r.data);
      try { window.sessionStorage.setItem(KEY(view.reviewId), r.data.checkpoint.jobId); } catch { /* ignore */ }
      if (r.data.done) break;
      if (r.data.lastError) {
        // Throttled or interrupted: stop and offer an explicit retry instead of looping.
        break;
      }
    }
    setBusy(false);
    if (cur?.done) {
      announce(`Capture ${cur.completeness.toLowerCase().replace('_', ' ')}.`);
      await reload();
    }
  };

  const resumeId = (() => { try { return window.sessionStorage.getItem(KEY(view.reviewId)); } catch { return null; } })();
  const inProgress = res && !res.done;
  return (
    <section className="card" aria-labelledby="src-h" data-testid="source-panel">
      <div className="card__header">
        <div>
          <h2 id="src-h" className="card__title">Capture Jira history</h2>
          <p className="card__subtitle">Reads as you, page by page. Reload or retry resumes the same capture. A partial or failed capture never replaces the last complete one.</p>
        </div>
        <div className="row">
          {inProgress && !busy ? <button type="button" className="btn btn--primary btn--sm" onClick={() => void drive(res)}>Resume</button> : null}
          {busy ? <button type="button" className="btn btn--sm" onClick={() => { cancelled.current = true; if (res) void callCommand('continueCapture', { commandId: makeCmdId('cx'), reviewId: view.reviewId, mode: 'LIVE', jobId: res.checkpoint.jobId, cancel: true }); }}>Cancel</button> : null}
          {!inProgress ? <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void drive(null)} data-testid="capture-btn">{view.captureStatus.inUse ? 'Refresh capture' : 'Capture history'}</button> : null}
        </div>
      </div>
      <div className="grid-2">
        <div className="field"><label htmlFor="cap-end">Final occurrence</label><input id="cap-end" className="input" type="date" value={periodKey} onChange={e=>setEnd(e.target.value)}/></div>
        <div className="field"><label htmlFor="cap-weeks">Weeks of history</label><input id="cap-weeks" type="number" min={1} max={26} className="input num" value={weeks} onChange={(e) => setWeeks(Math.min(26, Math.max(1, Number(e.target.value) || 1)))} /></div>
        <label className="row" style={{ gap: 6, alignSelf: 'end' }}><input type="checkbox" checked={worklogs} onChange={(e) => setWorklogs(e.target.checked)} /> Also import worklogs (for outcome accounting)</label>
      </div>
      {resumeId && !res ? <div className="callout callout--info section-gap">An unfinished capture from this browser can be resumed. <button type="button" className="btn btn--sm" onClick={() => void drive({ checkpoint: { jobId: resumeId } as JobCheckpoint } as CaptureResult)}>Resume it</button></div> : null}
      {err ? <div className="callout callout--danger section-gap" role="alert">{err}</div> : null}
      {res ? (
        <div className="section-gap" role="status" aria-live="polite" data-testid="capture-status">
          <div className="bar-track" aria-hidden="true"><div className="bar-fill" style={{ width: `${res.done ? 100 : res.progress.expectedTotal ? Math.min(95, Math.round((res.progress.counts.issues / Math.max(1, res.progress.expectedTotal)) * 100)) : 20}%` }} /></div>
          <p>
            {res.done ? <strong>{res.completeness === 'COMPLETE' ? (res.emptyConfirmed ? 'Complete: confirmed no matching cases.' : 'Complete.') : `Not complete (${res.completeness.toLowerCase().replace('_', ' ')}).`} </strong> : <strong>In progress ({res.progress.phase.toLowerCase()}). </strong>}
            {res.progress.counts.issues} case(s) read{res.progress.expectedTotal ? ` of ${res.progress.expectedTotal}` : ''} · {res.progress.counts.events} recorded changes · {res.progress.issuePages} issue page(s), {res.progress.changelogPages} change page(s).
          </p>
          {res.lastError ? <div className="callout callout--warn">{res.lastError} <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void drive(res)}>Retry</button></div> : null}
          {res.missingReasons.length > 0 ? <ul className="muted">{res.missingReasons.map((m) => <li key={m}>{m}</li>)}</ul> : null}
          {res.warnings.length > 0 ? <ul className="muted">{res.warnings.map((m) => <li key={m}>{m}</li>)}</ul> : null}
        </div>
      ) : null}
      {view.captureStatus.inUse ? (
        <p className="muted section-gap">In use: {view.captureStatus.inUse.population} cases, {view.captureStatus.inUse.eventCount} changes, captured {formatIsoShort(view.captureStatus.inUse.capturedAt)}{view.captureStatus.inUse.stale ? ' (stale)' : ''}.</p>
      ) : <p className="muted section-gap">Nothing captured yet, so there is no real history to review.</p>}
    </section>
  );
}
