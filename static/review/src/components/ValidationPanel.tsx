import { useEffect, useState } from 'react';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { formatIsoShort } from '../utils/format.js';
import { useActions } from './actions.js';

interface AdjudicationItem {
  adjudicationId: string;
  runId: string;
  periodKey: string;
  obligationId: string;
  subjectId: string | null;
  kind: 'CORRECTION' | 'DISCREPANCY_OPEN' | 'DISCREPANCY_RESOLVED' | 'CONFIRM_MISS' | 'CONFIRM_EXTRA';
  authorId: string;
  createdAt: string;
  supersedesId: string | null;
  rationale: string;
  evidenceRef: string;
}

/** Independent validation as a first-class workflow: agree the test, freeze predictions, record the reference, compare. */
export function ValidationPanel() {
  const { view, run, read, busy, isSample } = useActions();
  const [picked,setPicked]=useState('');
  const [expected, setExpected] = useState('');
  const [heldOut, setHeldOut] = useState('');
  const [evidence, setEvidence] = useState('');
  const [manualLabel, setManualLabel] = useState('');
  const [manualMinutes, setManualMinutes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [refDraft, setRefDraft] = useState<Record<string, Set<string>>>({});
  const [confirmedEmpty, setConfirmedEmpty] = useState<Record<string, boolean>>({});
  const [adjs, setAdjs] = useState<AdjudicationItem[]>([]);
  const [adjKind, setAdjKind] = useState<AdjudicationItem['kind']>('DISCREPANCY_OPEN');
  const [adjRationale, setAdjRationale] = useState('');
  const [adjEvidence, setAdjEvidence] = useState('');
  const [adjErr, setAdjErr] = useState<string | null>(null);
  const selectedRunId = picked || view?.runs.filter((r) => r.frozen)[0]?.runId || '';
  const reviewId = view?.reviewId;

  useEffect(() => {
    if (!reviewId) return;
    let active = true;
    void read<{ adjudications: AdjudicationItem[] }>('listAdjudications', { runId: selectedRunId || undefined }).then((r) => {
      if (active && r.ok) setAdjs(r.data.adjudications);
    });
    return () => { active = false; };
  }, [reviewId, selectedRunId, view?.revision, read]);

  if (!view) return null;
  const cfg = view.config;
  const isCoord = view.actorRoles.includes('COORDINATOR');
  const isEval = view.actorRoles.includes('EVALUATOR');
  const plan = cfg.validationPlan;
  const frozen = view.runs.filter((r) => r.frozen);
  const runId=picked || frozen[0]?.runId;
  const inParallel = view.state === 'PARALLEL';
  const cellKey = (p: string, o: string) => `${p}::${o}`;
  const outcomeDate=frozen.find(r=>r.runId===runId)?.outcomeDate;
  const periodKeys = outcomeDate ? [outcomeDate] : plan ? [...plan.expectedPeriodKeys,...plan.heldOutPeriodKeys] : view.periods.map((p) => p.key);
  const obligations = cfg.obligations.filter((o) => o.includeInListComparison);
  const incompleteCells = periodKeys.flatMap((p) => obligations.map((o) => ({ p, o: o.id }))).filter(({ p, o }) => (refDraft[cellKey(p, o)]?.size ?? 0) === 0 && !confirmedEmpty[cellKey(p, o)]);

  const savePlan = async () => {
    setErr(null);
    const csv = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
    const mins = csv(manualMinutes).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
    const r = await run('saveValidationPlan', { plan: { expectedPeriodKeys: csv(expected), heldOutPeriodKeys: csv(heldOut), actionTypes: obligations.map((o) => o.id), recipients: [...new Set(cfg.requirements.map((q) => q.recipientActorId).filter((x): x is string => Boolean(x)))], evidenceRequirements: evidence, manualAlternative: manualLabel ? { label: manualLabel, minutesPerOccurrence: mins, recordedBy: view.actorId, recordedAt: view.now } : undefined } }, 'The test was agreed and recorded.');
    if (r.ok) setMsg('Agreed. The manual alternative is recorded before the recommendation is shown.');
    else if (!r.stale) setErr(r.error.message);
  };
  const freeze = async () => {
    setErr(null);
    const r = await run('rehearse', { freezeRun: true }, 'Predictions frozen.');
    if (!r.ok && !r.stale) setErr(r.error.message);
  };
  const seal = async () => {
    setErr(null);
    const entries = periodKeys.map((p) => ({ periodKey: p, expectedByObligation: Object.fromEntries(obligations.map((o) => [o.id, [...(refDraft[cellKey(p, o.id)] ?? [])]])) }));
    const r = await run('sealReference', { entries,runId }, 'Reference sealed.');
    if (r.ok) setMsg('Your answers are sealed. Predictions can now be compared.');
    else if (!r.stale) setErr(r.error.message);
  };
  return (
    <div className="stack" style={{ gap: 16 }} data-testid="validation-panel">
      <section className="card" aria-labelledby="vp-h">
        <h2 id="vp-h" className="card__title">Independent validation</h2>
        <p className="card__subtitle">Original work continues while predictions are frozen and a different person records what actually needed action. A complete capture alone is not validation.</p>
        <ol className="stepper" aria-label="Validation steps">
          {['Agree the test', 'Run in parallel', 'Record the reference', 'Compare', 'Qualify a cycle'].map((s, i) => <li key={s} className="stepper__item">{i + 1}. {s}</li>)}
        </ol>
        {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
        {msg ? <div className="callout callout--success" role="status">{msg}</div> : null}
      </section>

      <section className="card" aria-labelledby="vp-1">
        <h3 id="vp-1" className="card__title">1 · Agree the test</h3>
        {plan ? (
          <div className="callout callout--info">
            Recorded {formatIsoShort(plan.recordedAt)}. Expected periods: {plan.expectedPeriodKeys.join(', ') || 'all captured'}. Held-out exception periods: {plan.heldOutPeriodKeys.join(', ') || 'none'}.
            {plan.manualAlternative ? ` Best manual redesign: “${plan.manualAlternative.label}”, recorded before the recommendation.` : ' No manual redesign recorded yet.'}
          </div>
        ) : <p className="muted">Nothing is agreed yet. Record the periods, held-out exception and your best manual redesign before looking at the recommendation.</p>}
        {isCoord && !isSample ? (
          <div className="grid-2 section-gap">
            <div className="field"><label htmlFor="vp-exp">Expected periods (comma separated)</label><input id="vp-exp" className="input" value={expected} onChange={(e) => setExpected(e.target.value)} placeholder={periodKeys.slice(0, 3).join(', ')} /></div>
            <div className="field"><label htmlFor="vp-held">Held-out exception periods (never used to tune)</label><input id="vp-held" className="input" value={heldOut} onChange={(e) => setHeldOut(e.target.value)} /></div>
            <div className="field"><label htmlFor="vp-evid">Evidence requirements</label><input id="vp-evid" className="input" value={evidence} onChange={(e) => setEvidence(e.target.value)} /></div>
            <div className="field"><label htmlFor="vp-man">Your best manual redesign</label><input id="vp-man" className="input" value={manualLabel} onChange={(e) => setManualLabel(e.target.value)} placeholder="e.g. a short check from every group" /></div>
            <div className="field"><label htmlFor="vp-min">Its minutes per occurrence (comma separated)</label><input id="vp-min" className="input" value={manualMinutes} onChange={(e) => setManualMinutes(e.target.value)} placeholder="85, 85, 85, 310" /></div>
          </div>
        ) : null}
        {isCoord && !isSample ? <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void savePlan()}>Agree and record the test</button> : null}
      </section>

      <section className="card" aria-labelledby="vp-2">
        <h3 id="vp-2" className="card__title">2 · Run in parallel</h3>
        <p className="muted">Freezes the policy version, window, evidence, replies, per-period plan, engine version and predictions. Predictions stay hidden from the evaluator until their answers are sealed.</p>
        <button type="button" className="btn btn--sm" disabled={busy || !isCoord} onClick={() => void freeze()}>Freeze predictions</button>
        {inParallel && isCoord ? <button type="button" className="btn btn--sm" style={{ marginLeft: 8 }} disabled={busy} onClick={() => void run('exitParallel', { reason: 'Leaving parallel validation' }, 'Left validation. Runs and evidence are kept.')}>Leave validation without restoring</button> : null}
      </section>

      {frozen.length>0?<label>Frozen study<select className="select" value={runId} onChange={e=>{setPicked(e.target.value);setRefDraft({});setConfirmedEmpty({});}}>{frozen.map((r,i)=><option key={r.runId} value={r.runId}>{i+1} · {r.outcomeDate ? 'Outcome '+r.outcomeDate : formatIsoShort(r.createdAt)}</option>)}</select></label>:null}
      <section className="card" aria-labelledby="vp-3">
        <h3 id="vp-3" className="card__title">3 · Record the reference (independent evaluator)</h3>
        {!isEval ? <p className="muted">Only a designated evaluator records the reference. Missing entries count as incomplete.</p> : (
          <>
            <p className="muted">For each period and obligation, tick the cases that genuinely needed action. Confirm an empty list explicitly for a quiet period.</p>
            <div className="table-wrap">
              <table style={{ width: '100%' }}>
                <caption className="sr-only">Reference answers by period and obligation</caption>
                <thead><tr><th scope="col">Period</th>{obligations.map((o) => <th key={o.id} scope="col">{o.label}</th>)}</tr></thead>
                <tbody>{periodKeys.map((p) => (
                  <tr key={p}>
                    <th scope="row">{p}</th>
                    {obligations.map((o) => {
                      const k = cellKey(p, o.id);
                      const sel = refDraft[k] ?? new Set<string>();
                      return (
                        <td key={o.id}>
                          <details className="disclosure"><summary>{sel.size} selected{confirmedEmpty[k] ? ' · confirmed empty' : ''}</summary>
                            {cfg.subjects.map((s) => (
                              <label key={s.id} className="row" style={{ gap: 4 }}><input type="checkbox" checked={sel.has(s.id)} onChange={(e) => setRefDraft((d) => { const n = new Set(d[k] ?? []); if (e.target.checked) n.add(s.id); else n.delete(s.id); return { ...d, [k]: n }; })} />{s.label} ({s.key})</label>
                            ))}
                            <label className="row" style={{ gap: 4 }}><input type="checkbox" checked={Boolean(confirmedEmpty[k])} disabled={sel.size > 0} onChange={(e) => setConfirmedEmpty((d) => ({ ...d, [k]: e.target.checked }))} /> Confirm nothing needed action</label>
                          </details>
                        </td>
                      );
                    })}
                  </tr>))}</tbody>
              </table>
            </div>
            <button type="button" className="btn btn--primary btn--sm section-gap" disabled={busy || !runId || incompleteCells.length > 0} onClick={() => void seal()}>Seal reference</button>
            {incompleteCells.length > 0 ? <span className="muted"> {incompleteCells.length} cell(s) still need a list or an explicit “nothing needed action”.</span> : null}
          </>
        )}
      </section>

      <section className="card" aria-labelledby="vp-4">
        <h3 id="vp-4" className="card__title">4 · Compare and history</h3>
        {view.runs.length === 0 ? <p className="muted">No runs yet.</p> : (
          <table className="data-table" style={{ width: '100%' }} data-testid="run-history">
            <caption className="sr-only">Validation history</caption>
            <thead><tr><th scope="col">When</th><th scope="col">Plan</th><th scope="col">Frozen</th><th scope="col">Lists matching</th><th scope="col">Result</th><th scope="col"><span className="sr-only">Action</span></th></tr></thead>
            <tbody>{view.runs.map((r) => (
              <tr key={r.runId}>
                <th scope="row">{formatIsoShort(r.createdAt)}</th>
                <td className="mono">{r.planKey.length > 40 ? `${r.planKey.slice(0, 40)}…` : r.planKey}</td>
                <td>{r.frozen ? 'Yes' : 'No'}{r.hypothetical ? ' · hypothetical' : ''}</td>
                <td className="num">{r.matchingListPeriods !== undefined ? `${r.matchingListPeriods}/${r.totalPeriods}` : 'Not scored'}</td>
                <td>{r.matchingListPeriods === undefined ? 'Waiting for a reference' : <RunResult run={r} />}</td>
                <td>{isEval && r.frozen && r.matchingListPeriods===undefined ? <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void run('evaluateRun', { runId: r.runId }, 'Run scored against the sealed reference.')}>{r.matchingListPeriods === undefined ? 'Score' : 'Score again'}</button> : null}</td>
              </tr>))}</tbody>
          </table>
        )}
        {frozen.length > 0 && inParallel && isCoord ? (
          <div className="row section-gap"><button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void run('completeParallel', { runId }, 'Validation recorded for this cycle.')}>Use the selected scored run for this cycle</button></div>
        ) : null}
      </section>

      <section className="card" aria-labelledby="vp-5" data-testid="adjudication-panel">
        <h3 id="vp-5" className="card__title">5 · Append-only adjudication &amp; discrepancy log</h3>
        <p className="muted">Original scores and references stay immutable. Unresolved discrepancies withhold verified savings; a run author cannot self-adjudicate their own run.</p>
        {adjs.length > 0 ? (
          <table className="data-table section-gap" style={{ width: '100%' }}>
            <thead><tr><th scope="col">When</th><th scope="col">Kind</th><th scope="col">Period</th><th scope="col">Rationale</th><th scope="col">Evidence</th></tr></thead>
            <tbody>
              {adjs.map((a) => (
                <tr key={a.adjudicationId}>
                  <td className="num">{formatIsoShort(a.createdAt)}</td>
                  <td>{a.kind.replace(/_/g, ' ').toLowerCase()}</td>
                  <td className="num">{a.periodKey}</td>
                  <td>{a.rationale}</td>
                  <td className="muted">{a.evidenceRef || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted section-gap">No corrections or discrepancies recorded yet.</p>}
        {runId && (isEval || isCoord) ? (
          <div className="grid-3 section-gap" style={{ alignItems: 'end' }}>
            <div className="field">
              <label htmlFor="adj-kind">Entry type</label>
              <select id="adj-kind" className="select" value={adjKind} onChange={(e) => setAdjKind(e.target.value as AdjudicationItem['kind'])}>
                <option value="DISCREPANCY_OPEN">Open discrepancy</option>
                <option value="DISCREPANCY_RESOLVED">Resolve discrepancy (evaluator)</option>
                <option value="CONFIRM_MISS">Confirm miss (evaluator)</option>
                <option value="CONFIRM_EXTRA">Confirm extra (evaluator)</option>
                <option value="CORRECTION">Append correction</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="adj-rat">Rationale</label>
              <input id="adj-rat" className="input" value={adjRationale} onChange={(e) => setAdjRationale(e.target.value)} placeholder="Explain what differed and why" />
            </div>
            <div className="field">
              <label htmlFor="adj-ev">Evidence reference</label>
              <input id="adj-ev" className="input" value={adjEvidence} onChange={(e) => setAdjEvidence(e.target.value)} placeholder="Jira key or note" />
            </div>
            <button
              type="button"
              className="btn btn--sm"
              disabled={busy || !adjRationale.trim() || !obligations[0]}
              onClick={async () => {
                setAdjErr(null);
                const r = await read<{ adjudication: AdjudicationItem }>('recordAdjudication', {
                  commandId: `adj-${Date.now().toString(36)}`,
                  runId,
                  periodKey: periodKeys[0] ?? view.now.slice(0, 10),
                  obligationId: obligations[0]!.id,
                  kind: adjKind,
                  rationale: adjRationale.trim(),
                  evidenceRef: adjEvidence.trim(),
                });
                if (r.ok) {
                  setAdjs((prev) => [...prev, r.data.adjudication]);
                  setAdjRationale('');
                  setAdjEvidence('');
                } else {
                  setAdjErr(r.error.message);
                }
              }}
            >
              Append entry
            </button>
          </div>
        ) : null}
        {adjErr ? <div className="callout callout--danger section-gap" role="alert">{adjErr}</div> : null}
      </section>
    </div>
  );
}

function RunResult({ run }: { run: ReviewViewPayload['runs'][number] }) {
  const match = run.matchingListPeriods === run.totalPeriods;
  return (
    <span>
      <span className={`lozenge ${match ? 'lozenge--success' : 'lozenge--danger'}`}>{match ? 'Lists match' : 'Misses found'}</span>{' '}
      <span className={`lozenge ${run.independent ? 'lozenge--success' : ''}`} data-testid="run-independence">{run.independent ? 'Independent check' : 'Not independent'}</span>
      {run.periodProblems && run.periodProblems.length > 0 ? <span className="muted" style={{ display: 'block' }}>{run.periodProblems.join(' ')}</span> : null}
    </span>
  );
}
