import { useCallback, useEffect, useState } from 'react';
import type { ReplacementEvaluation, ReplacementObservation, ReplacementProposal } from '@subtract/engine';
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
      {view.environment==='LIVE' ? <SharedOwners key={view.reviewId} stepId={stepId}/> :null}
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

interface ReplacementItem { taskKey: string; scope: string; applied: boolean; observations: ReplacementObservation[]; evaluation: ReplacementEvaluation }

/** Replace the last check at its source: compare the real cost, collect evidence, keep the check until it qualifies. */
export function ReplaceAtSourcePanel() {
  const { view, read, run, busy } = useActions();
  const [scope, setScope] = useState('');
  const [costs, setCosts] = useState({ expectedChangesPerOccurrence: 1, minutesPerRecordedChange: 3, correctionMinutesPerOccurrence: 2, quietWeekMinutes: 1, quietWeekShare: 0.25 });
  const [proposal, setProposal] = useState<{ proposal: ReplacementProposal | null; reason: string | null } | null>(null);
  const [items, setItems] = useState<ReplacementItem[]>([]);
  const [period, setPeriod] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const reviewId = view?.reviewId;
  const refresh = useCallback(async () => {
    if (!reviewId) return;
    const res = await read<{ replacements: ReplacementItem[] }>('listReplacements', {});
    if (res.ok) setItems(res.data.replacements);
  }, [read, reviewId]);
  useEffect(() => { void refresh(); }, [refresh, view?.revision]);
  if (!view) return null;
  const candidates = view.config.scopes.filter((sc) => view.config.sourceRules.some((r) => r.scope === sc.id && r.origin === 'REQUIRES_STEP'));
  const compare = async (id: string) => {
    setScope(id);
    setProposal(null);
    setErr(null);
    if (!id) return;
    const res = await read<{ proposal: ReplacementProposal | null; reason: string | null }>('proposeReplacement', { scope: id, costs });
    if (res.ok) setProposal(res.data);
    else setErr(res.error.message);
  };
  const num = (k: keyof typeof costs, label: string, step = 1) => (
    <div className="field"><label htmlFor={`rp-${k}`}>{label}</label>
      <input id={`rp-${k}`} className="input" type="number" min={0} step={step} value={costs[k]} onChange={(e) => setCosts({ ...costs, [k]: Number(e.target.value) })} /></div>
  );
  const current = items.find((i) => i.scope === scope);
  return (
    <section className="card" aria-labelledby="rp-h" data-testid="replace-panel">
      <h2 id="rp-h" className="card__title">Replace the last check at its source</h2>
      <p className="card__subtitle">If a group only checks because a fact is recorded while preparing the report, recording it when the promise is made could make the check unnecessary. The check stays until the new source qualifies.</p>
      {candidates.length === 0 ? <p className="muted">No group has a check that depends on preparation.</p> : (
        <>
          <div className="field"><label htmlFor="rp-scope">Group</label>
            <select id="rp-scope" className="select" value={scope} onChange={(e) => void compare(e.target.value)} disabled={busy}>
              <option value="">Choose…</option>
              {candidates.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select></div>
          <div className="grid-2">
            {num('expectedChangesPerOccurrence', 'Expected changes per occurrence', 0.5)}
            {num('minutesPerRecordedChange', 'Minutes to record one change')}
            {num('correctionMinutesPerOccurrence', 'Correction minutes per occurrence')}
            {num('quietWeekMinutes', 'Minutes to confirm a quiet week')}
            {num('quietWeekShare', 'Share of quiet weeks (0 to 1)', 0.05)}
          </div>
          {scope ? <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void compare(scope)}>Recompare</button> : null}
        </>
      )}
      {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
      {proposal?.proposal ? (
        <div className="stack section-gap" role="status">
          <p><strong>{proposal.proposal.evidenceChange}</strong></p>
          <p>{proposal.proposal.explanation}</p>
          <p className="muted">{proposal.proposal.alsoKeepsJiraCurrent ? 'This also satisfies the requirement to keep Jira current.' : 'It does not by itself satisfy any requirement to keep Jira current.'}</p>
          <ol>{proposal.proposal.qualification.map((q) => <li key={q}>{q}</li>)}</ol>
          {!current ? <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={async () => { const r = await run('startReplacement', { scope }, 'Started collecting evidence. The check stays in place.'); if (!r.ok && !r.stale) setErr(r.error.message); else void refresh(); }}>Start collecting evidence</button> : null}
        </div>
      ) : proposal?.reason ? <p className="muted section-gap">{proposal.reason}</p> : null}
      {current ? (
        <div className="stack section-gap" data-testid="replace-progress">
          <p><strong>{current.evaluation.status.replace(/_/g, ' ').toLowerCase()}</strong>. {current.evaluation.reasons.join(' ')}</p>
          <table className="data-table" style={{ width: '100%' }}>
            <caption className="sr-only">Evidence collected from the replacement source</caption>
            <thead><tr><th scope="col">Occurrence</th><th scope="col">Where recorded</th><th scope="col">Before preparation</th><th scope="col">Phase</th></tr></thead>
            <tbody>{current.observations.map((o) => <tr key={`${o.periodKey}-${o.preparationRan}`}><th scope="row">{o.periodKey}</th><td>{o.origin === 'AT_COMMITMENT' ? 'At commitment' : o.origin === 'MISSING' ? 'Did not arrive' : 'During preparation'}</td><td>{o.beforePreparation ? 'Yes' : 'No'}</td><td>{o.preparationRan ? 'Parallel' : 'Monitored cycle'}</td></tr>)}</tbody>
          </table>
          <div className="row">
            <div className="field"><label htmlFor="rp-period">Occurrence date</label><input id="rp-period" type="date" className="input" value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="2026-12-11" /></div>
            {[{ label: 'Recorded at commitment (parallel)', origin: 'AT_COMMITMENT', prep: true, ran: true }, { label: 'Recorded at commitment (monitored cycle)', origin: 'AT_COMMITMENT', prep: true, ran: false }, { label: 'Recorded during preparation', origin: 'DURING_PREPARATION', prep: false, ran: true }, { label: 'Did not arrive', origin: 'MISSING', prep: false, ran: false }].map((b) => (
              <button key={b.label} type="button" className="btn btn--sm" disabled={busy || !period.trim()} onClick={async () => { const r = await run('recordReplacementObservation', { scope, periodKey: period.trim(), origin: b.origin, beforePreparation: b.prep, preparationRan: b.ran }, 'Evidence recorded.'); if (!r.ok && !r.stale) setErr(r.error.message); else void refresh(); }}>{b.label}</button>
            ))}
          </div>
          {current.evaluation.status === 'QUALIFIED' && !current.applied ? (
            <button type="button" className="btn btn--primary btn--sm" disabled={busy || !period.trim()} onClick={async () => { const r = await run('recordReplacementObservation', { scope, periodKey: period.trim(), origin: 'AT_COMMITMENT', beforePreparation: true, preparationRan: false, confirmIfQualified: true }, 'New source confirmed.'); if (!r.ok && !r.stale) setErr(r.error.message); else void refresh(); }}>Confirm the new source (owner)</button>
          ) : null}
          {current.applied ? <p className="callout callout--success">The new source is confirmed. It reopens the dependency immediately if a record stops arriving.</p> : null}
        </div>
      ) : null}
    </section>
  );
}

function SharedOwners({stepId}:{stepId:string}){
  const {view,read,run,busy}=useActions();
  const [choices,setChoices]=useState<Array<{reviewId:string;title:string}>>([]);
  const [tasks,setTasks]=useState<Array<{taskKey:string;stepId:string;routineId:string;label:string;ownerActorId:string;status:string}>>([]);
  const [steps,setSteps]=useState<Array<{id:string;label:string}>>([]);
  const [other,setOther]=useState('');
  const [target,setTarget]=useState('');
  const [err,setErr]=useState('');
  const refresh=useCallback(async()=>{
    const r=await read<{tasks:typeof tasks}>('listSharedTasks');
    if(r.ok)setTasks(r.data.tasks);else setErr(r.error.message);
  },[read]);
  useEffect(()=>{void refresh();void read<{routines:typeof choices}>('listRoutines').then(r=>{if(r.ok)setChoices(r.data.routines);});},[read,refresh]);
  useEffect(()=>{
    let active=true;
    setSteps([]);setTarget('');
    if(other)void read<{config:{steps:typeof steps}}>('openReview',{reviewId:other}).then(r=>{if(active && r.ok)setSteps(r.data.config.steps);});
    return ()=>{active=false;};
  },[other,read]);
  if(!view)return null;
  return <div className="stack section-gap">
    {stepId && view.actorRoles.includes('COORDINATOR') && <>
      <label>Other review<select className="select" value={other} onChange={e=>setOther(e.target.value)}><option value="">Choose…</option>{choices.filter(c=>c.reviewId!==view.reviewId).map(c=><option key={c.reviewId} value={c.reviewId}>{c.title}</option>)}</select></label>
      <label>Same task<select className="select" value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose…</option>{steps.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      <button className="btn" disabled={busy||!target} onClick={async()=>{const r=await run('proposeSharedLink',{stepId,withRoutineId:other,withStepId:target},'Linked for owner review.');if(r.ok)await refresh();}}>Ask both owners</button>
    </>}
    {tasks.filter(t=>t.routineId===view.reviewId).map(t=>{
      const mine = t.ownerActorId===view.actorId;
      return (
        <div key={t.taskKey} className="row" style={{ gap: 8, alignItems: 'center' }}>
          <span><strong>{t.label}</strong> · <span className={`lozenge ${t.status==='CONFIRMED'?'lozenge--success':t.status==='DISMISSED'?'lozenge--danger':'lozenge--warn'}`}>{t.status.toLowerCase()}</span></span>
          {mine ? ['CONFIRM','DISMISS'].map(decision=><button className="btn btn--sm" key={decision} disabled={busy} onClick={async()=>{const r=await run('confirmSharedLink',{stepId:t.stepId,taskKey:t.taskKey,decision},'Decision recorded.');if(r.ok)await refresh();}}>{decision==='CONFIRM'?'Confirm same work':'Dismiss'}</button>) : <span className="muted">Awaiting owner confirmation</span>}
        </div>
      );
    })}
    {err && <p role="alert">{err}</p>}
  </div>;
}
