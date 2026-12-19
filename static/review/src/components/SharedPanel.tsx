import { useState } from 'react';
import type { RetirementReport } from '@subtract/engine';
import { formatMinutes } from '../utils/format.js';
import { useActions } from './actions.js';

interface Report {
  report: RetirementReport;
  sharedWith: Array<{ restricted: boolean; routineTitle?: string; feasible?: boolean; savingsMinutes?: number; blocker?: string | null }>;
  canRetireEverywhere: boolean;
  totalSavingsMinutes: number;
  note: string;
}

/** "Who still needs this?" for each preparation step, with coordinated retirement across routines. */
export function SharedPanel() {
  const { view, read, busy } = useActions();
  const [stepId, setStepId] = useState('');
  const [rep, setRep] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!view) return null;
  const steps = view.config.steps.filter((s) => s.isCurrent);
  const ask = async (id: string) => {
    setStepId(id);
    setErr(null);
    setRep(null);
    const res = await read<Report>('getRetirementReport', { stepId: id });
    if (res.ok) setRep(res.data);
    else setErr(res.error.message);
  };
  return (
    <section className="card" aria-labelledby="sh-h" data-testid="shared-panel">
      <h2 id="sh-h" className="card__title">Who still needs this?</h2>
      <p className="card__subtitle">Pick a piece of today’s work to see what would be missed if it stopped, the smallest set of changes that would release it, and what blocks it next.</p>
      <div className="field"><label htmlFor="sh-step">Work</label>
        <select id="sh-step" className="select" value={stepId} onChange={(e) => void ask(e.target.value)} disabled={busy}>
          <option value="">Choose…</option>
          {steps.map((s) => <option key={s.id} value={s.id}>{s.label} ({s.minutes} min)</option>)}
        </select></div>
      {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
      {rep ? (
        <div className="stack section-gap" role="status">
          <p><strong>{rep.report.label}</strong>: {rep.report.feasible ? <>can be retired, saving <strong className="num">{formatMinutes(rep.report.savingsMinutes)}</strong> ({rep.report.baselineMinutes} → {rep.report.proposedMinutes} min).</> : 'cannot be retired on its own.'}</p>
          {rep.report.consumers.length > 0 ? <div><strong>Still needed by</strong><ul>{rep.report.consumers.map((c) => <li key={c}>{c}</li>)}</ul></div> : <p className="muted">No requirement depends on it directly.</p>}
          {rep.report.coordinatedChanges.length > 0 ? <div><strong>Smallest coordinated change</strong><ul>{rep.report.coordinatedChanges.map((c) => <li key={c}>{c}</li>)}</ul></div> : null}
          {rep.report.nextBlocker ? <div className="callout callout--warn"><strong>Next control that blocks retirement:</strong> {rep.report.nextBlocker.label} — {rep.report.nextBlocker.controls.join('; ')}</div> : null}
          {rep.sharedWith.length > 0 ? (
            <div>
              <strong>Shared with other routines</strong>
              <ul>{rep.sharedWith.map((o, i) => <li key={i}>{o.restricted ? 'A routine you cannot see depends on this. It is a safe block: nothing can be retired until its owner agrees.' : `${o.routineTitle}: ${o.feasible ? `can release it (saves ${o.savingsMinutes} min)` : 'cannot release it'}${o.blocker ? `; blocked by ${o.blocker}` : ''}`}</li>)}</ul>
              <p>{rep.canRetireEverywhere ? `Retiring it everywhere saves ${formatMinutes(rep.totalSavingsMinutes)} (each shared occurrence counted once).` : 'Not every affected routine can release it, so it stays in place everywhere.'}</p>
            </div>
          ) : null}
          <p className="muted">{rep.note}</p>
        </div>
      ) : null}
    </section>
  );
}
