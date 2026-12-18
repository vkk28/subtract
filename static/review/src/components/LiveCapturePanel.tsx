import { useState } from 'react';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { callCommand, makeCmdId } from '../bridge.js';

interface CaptureCheckpoint {
  jobId: string;
  cursor: string | null;
}

interface CaptureResult {
  snapshotId: string;
  completeness: string;
  processedCount: number;
  eventCount: number;
  missingReasons: string[];
  checkpoint: CaptureCheckpoint;
}

interface LiveCapturePanelProps {
  view: ReviewViewPayload;
  onCaptured: () => Promise<void>;
  busy: boolean;
}

/**
 * Picks the period whose window contains "now": today if before today's cutoff,
 * otherwise the same weekday next week (weekly cadence).
 */
export function currentPeriodKey(nowIso: string, cutoff: string): string {
  const today = nowIso.slice(0, 10);
  const cutoffIso = `${today}T${cutoff}:00.000Z`;
  if (Date.parse(nowIso) < Date.parse(cutoffIso)) return today;
  const next = new Date(`${today}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 7);
  return next.toISOString().slice(0, 10);
}

export function LiveCapturePanel({ view, onCaptured, busy }: LiveCapturePanelProps) {
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<CaptureResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (view.environment !== 'LIVE') return null;

  const latest = view.periods[view.periods.length - 1];
  const subjectsById = new Map(view.config.subjects.map((s) => [s.id, s]));
  const movedIds = view.baselineReplay.periods[view.baselineReplay.periods.length - 1]?.predictedByObligation['moved'] ?? [];
  const blockedIds = view.baselineReplay.periods[view.baselineReplay.periods.length - 1]?.predictedByObligation['blocked'] ?? [];
  const labelFor = (id: string) => {
    const s = subjectsById.get(id);
    return s ? `${s.key ?? id} — ${s.label}` : id;
  };

  const capture = async () => {
    setWorking(true);
    setMessage(null);
    const periodKey = currentPeriodKey(view.now, view.config.cutoff);
    // Live time zone is fixed to UTC for the setup form, so the cutoff comparison above is exact.
    const res = await callCommand<CaptureResult>('capturePage', {
      commandId: makeCmdId('cap'),
      reviewId: view.reviewId,
      mode: 'LIVE',
      periodKey,
    });
    if (!res.ok) {
      setMessage(`${res.error.code}: ${res.error.message}`);
      setWorking(false);
      return;
    }
    let cursor = res.data.checkpoint.cursor;
    for (let i = 0; cursor && i < 20; i++) {
      const cont = await callCommand<{ checkpoint: CaptureCheckpoint; done: boolean }>('continueCapture', {
        commandId: makeCmdId('capc'),
        reviewId: view.reviewId,
        mode: 'LIVE',
        jobId: res.data.checkpoint.jobId,
      });
      if (!cont.ok) {
        setMessage(`${cont.error.code}: ${cont.error.message}`);
        break;
      }
      cursor = cont.data.checkpoint.cursor;
    }
    setResult(res.data);
    await onCaptured();
    setWorking(false);
  };

  return (
    <section className="card" data-testid="live-capture-panel">
      <div className="card__header">
        <div>
          <h2 className="card__title">Live Jira capture</h2>
          <p className="card__subtitle">
            Reads {view.config.sourceProjectKeys.join(', ')} as you, including status and{' '}
            {view.config.fieldMap.trackedDateFieldName ?? view.config.fieldMap.trackedDateFieldId} history. Nothing is written to Jira.
          </p>
        </div>
        <button type="button" className="btn btn--primary" onClick={() => void capture()} disabled={busy || working}>
          {working ? 'Capturing…' : view.latestSnapshotCompleteness === 'NONE' ? 'Capture Jira history' : 'Refresh capture'}
        </button>
      </div>
      {message ? <div className="callout callout--danger">{message}</div> : null}
      <dl className="grid-2" data-testid="live-capture-summary">
        <div>
          <dt className="muted">Snapshot</dt>
          <dd>{view.latestSnapshotCompleteness}</dd>
        </div>
        <div>
          <dt className="muted">Window</dt>
          <dd>{latest ? `${latest.previousCutoff} → ${latest.cutoff}` : '—'}</dd>
        </div>
        <div>
          <dt className="muted">Captured items</dt>
          <dd>{view.config.subjects.length}</dd>
        </div>
        <div>
          <dt className="muted">Last capture</dt>
          <dd>{result ? `${result.processedCount} items, ${result.eventCount} history events` : '—'}</dd>
        </div>
      </dl>
      {view.config.subjects.length > 0 ? (
        <div className="stack section-gap">
          <div>
            <strong>Date changes in window ({movedIds.length})</strong>
            <ul data-testid="live-moved-set">
              {movedIds.length === 0 ? <li className="muted">None</li> : movedIds.map((id) => <li key={id}>{labelFor(id)}</li>)}
            </ul>
          </div>
          <div>
            <strong>Blocked ({blockedIds.length})</strong>
            <ul>
              {blockedIds.length === 0 ? <li className="muted">None</li> : blockedIds.map((id) => <li key={id}>{labelFor(id)}</li>)}
            </ul>
          </div>
          <details>
            <summary>Captured items</summary>
            <ul data-testid="live-captured-items">
              {view.config.subjects.map((s) => (
                <li key={s.id}>{labelFor(s.id)}</li>
              ))}
            </ul>
          </details>
        </div>
      ) : null}
      {result?.missingReasons.length ? (
        <div className="callout callout--warn section-gap">{result.missingReasons.join(' ')}</div>
      ) : null}
    </section>
  );
}
