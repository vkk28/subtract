import { useEffect, useRef, useState } from 'react';
import type { RequirementSchedule } from '@subtract/contracts';
import type { WordingPreview } from '@subtract/engine';
import { formatDelta, formatMinutes } from '../utils/format.js';
import { useActions } from './actions.js';

type Kind = RequirementSchedule['kind'];

const KIND_LABEL: Record<Kind, string> = {
  EVERY_OCCURRENCE: 'every occurrence (for example every Friday)',
  CLOSE_ONLY: 'at month-end only',
  ORDINARY_ONLY: 'on ordinary occurrences only',
  BIWEEKLY: 'every other occurrence',
  EXPLICIT_DATES: 'on specific dates',
};

/**
 * "What does this sentence cost?" Choose the specific requirements a passage governs, the schedule the
 * new wording would create, and see both schedules, the work that returns and a narrower alternative.
 */
export function WordingPanel({ bindingId: fixedBinding, defaultStart }: { bindingId?: string; defaultStart?: string }) {
  const { view, read, run, busy, isSample } = useActions();
  const [bindingId, setBindingId] = useState(fixedBinding ?? '');
  const [reqIds, setReqIds] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState<Kind>('EVERY_OCCURRENCE');
  const [changeMode, setChangeMode] = useState<'ADD' | 'REPLACE'>('ADD');
  const [anchor, setAnchor] = useState('');
  const [dates, setDates] = useState('');
  const [preview, setPreview] = useState<WordingPreview | null>(null);
  const [clar, setClar] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const seq = useRef(0);

  const binding = view?.config.confluenceBindings.find((b) => b.id === bindingId);
  useEffect(() => {
    if (binding && binding.requirementIds.length > 0) setReqIds(new Set(binding.requirementIds));
  }, [binding?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!view) return null;
  const cfg = view.config;
  const start = defaultStart ?? view.periods[view.periods.length - 1]?.localDate ?? view.now.slice(0, 10);
  const schedule: RequirementSchedule = { kind, anchorDate: anchor || undefined, dates: dates.split(',').map((d) => d.trim()).filter(Boolean), exceptDates: [] };
  const owners = binding ? [...new Set(binding.requirementIds.map((id) => cfg.requirements.find((r) => r.id === id)?.ownerActorId ?? cfg.requirements.find((r) => r.id === id)?.recipientActorId).filter((x): x is string => Boolean(x)))] : [];
  const iAmOwner = owners.includes(view.actorId) || binding?.ownerActorId===view.actorId;

  const doPreview = async () => {
    setErr(null);
    setNote(null);
    const mine = ++seq.current;
    const res = await read<{ status: string; preview: WordingPreview | null; clarification: string | null }>('previewWording', { bindingId: bindingId || undefined, requirementIds: bindingId ? undefined : [...reqIds], changeMode, to: schedule, startDate: start, count: 4 });
    if (mine !== seq.current) return;
    if (!res.ok) { setErr(res.error.message); return; }
    setPreview(res.data.preview);
    setClar(res.data.clarification);
  };

  const propose = async () => {
    if (!binding) return;
    setErr(null);
    const current: RequirementSchedule = binding.schedule ?? { kind: 'CLOSE_ONLY', dates: [], exceptDates: [] };
    const r = await run('proposeBinding', { bindingId: binding.id, requirementIds: [...reqIds], schedule: current }, 'Passage linked to the selected requirements.');
    if (r.ok) setNote('Linked. The accountable owner must confirm before anything changes.');
    else if (!r.stale) setErr(r.error.message);
  };
  const confirm = async (decision: 'CONFIRM' | 'DISMISS') => {
    if (!binding) return;
    setErr(null);
    const r = await run('confirmBinding', { bindingId: binding.id, decision }, decision === 'CONFIRM' ? 'Agreement confirmed.' : 'Passage dismissed.');
    if (r.ok) setNote(decision === 'CONFIRM' ? 'Confirmed and versioned.' : 'Dismissed.');
    else if (!r.stale) setErr(r.error.message);
  };

  const draftText = preview?.narrowerWording ? `${preview.narrowerWording.text}\n\n${preview.narrowerWording.schedule}\nReview: ${typeof window !== 'undefined' ? window.location.pathname : ''}?reviewId=${encodeURIComponent(view.reviewId)}&view=decisions` : '';

  return (
    <div className="stack" style={{ gap: 16 }} data-testid="wording-panel">
      {!isSample && <>
        {cfg.discoveryLinks.filter(l=>l.status==='SUGGESTED' && l.ownerActorId===view.actorId).map(l=>
          <DiscoveredUse key={l.id} id={l.id} title={l.toTitle}/>)}
        {view.actorRoles.includes('COORDINATOR') && <div className="row">
          <button className="btn" disabled={busy} onClick={async()=>{
            const check=await run('recheckBindings',{},'Page versions checked.');
            if(check.ok) await run('detectChanges',{},'Changes checked. New reminders are in My work.');
          }}>Check page versions and notify affected owners</button>
        </div>}
      </>}
      <section className="card" aria-labelledby="wd-h">
        <h2 id="wd-h" className="card__title">What does this sentence cost?</h2>
        <p className="card__subtitle">Pick the exact passage and the requirements it governs. Nothing is changed in the document or in Jira by this preview.</p>
        {cfg.confluenceBindings.length === 0 ? (
          <div className="callout callout--info">No document passage is linked yet. In Confluence, highlight a sentence and choose “Price this request”, or choose the requirements directly below.</div>
        ) : (
          <div className="field">
            <label htmlFor="wd-binding">Passage</label>
            <select id="wd-binding" className="select" value={bindingId} onChange={(e) => { setBindingId(e.target.value); setPreview(null); }} disabled={Boolean(fixedBinding)}>
              <option value="">None (choose requirements)</option>
              {cfg.confluenceBindings.map((b) => <option key={b.id} value={b.id}>“{b.selectedText}” on {b.pageTitle} v{b.pageVersion} · {b.status.toLowerCase().replace('_', ' ')}</option>)}
            </select>
          </div>
        )}
        {binding ? (
          <div className="status-line" style={{ margin: '4px 0 8px' }}>
            <span>Status <strong>{binding.status === 'UNBOUND' ? 'not linked yet' : binding.status.toLowerCase().replace('_', ' ')}</strong></span>
            <span>Agreement v{binding.agreementVersion}</span>
            {binding.needsReconfirmation ? <span className="lozenge lozenge--warn">The page changed: review again</span> : null}
            <span>Owner: {owners.map((o) => cfg.participants.find((p) => p.actorId === o)?.displayName ?? o).join(', ') || 'not set'}</span>
          </div>
        ) : null}
        <fieldset style={{ border: 0, padding: 0 }}>
          <legend>Requirements this wording governs</legend>
          {cfg.requirements.filter((r) => r.active || reqIds.has(r.id)).slice(0, 60).map((r) => (
            <label key={r.id} className="row" style={{ gap: 6, padding: '2px 0' }}>
              <input type="checkbox" checked={reqIds.has(r.id)} disabled={Boolean(binding && binding.status === 'CONFIRMED')} onChange={(e) => setReqIds((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />
              <span>{r.label} <span className="muted">· {r.closeOnly || r.schedule?.kind === 'CLOSE_ONLY' ? 'month-end' : 'every occurrence'}</span></span>
            </label>
          ))}
          {reqIds.size === 0 ? <p className="muted">Select at least one. Subtract never selects requirements by category.</p> : null}
        </fieldset>
        <div className="grid-3 section-gap">
          <div className="field"><label htmlFor="wd-kind">If the wording said</label>
            <select id="wd-kind" className="select" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
              {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select></div>
          <div className="field"><label htmlFor="wd-mode">How it interacts with existing obligations</label>
            <select id="wd-mode" className="select" value={changeMode} onChange={(e) => setChangeMode(e.target.value as 'ADD' | 'REPLACE')}>
              <option value="ADD">Add request (keep existing close/weekly rules)</option>
              <option value="REPLACE">Replace schedule on selected requirements</option>
            </select></div>
          {kind === 'BIWEEKLY' ? <div className="field"><label htmlFor="wd-anchor">First occurrence (YYYY-MM-DD)</label><input id="wd-anchor" className="input" value={anchor} onChange={(e) => setAnchor(e.target.value)} /></div> : null}
          {kind === 'EXPLICIT_DATES' ? <div className="field"><label htmlFor="wd-dates">Dates (comma separated)</label><input id="wd-dates" className="input" value={dates} onChange={(e) => setDates(e.target.value)} /></div> : null}
        </div>
        <p className="muted" style={{ marginTop: -4, marginBottom: 8 }}>
          {changeMode === 'ADD'
            ? 'ADD keeps existing commitments in force alongside the requested wording. Confirmed changes re-evaluate Jira follow-ups and require owner confirmation.'
            : 'REPLACE swaps the schedule on the selected requirements only. Unselected obligations remain untouched; Subtract never edits Confluence or Jira automatically.'}
        </p>
        <div className="row">
          <button type="button" className="btn btn--primary" disabled={busy || (!bindingId && reqIds.size === 0)} onClick={() => void doPreview()} data-testid="wording-preview-btn">Compare schedules</button>
          {binding && binding.status !== 'CONFIRMED' && !isSample ? <button type="button" className="btn" disabled={busy || reqIds.size === 0 || !view.actorRoles.some((r) => r === 'COORDINATOR' || r === 'RECIPIENT' || r === 'FINANCE')} onClick={() => void propose()}>Link passage to these requirements</button> : null}
          {binding && (binding.status === 'PROPOSED' || binding.status === 'NEEDS_REVIEW') && !isSample ? (
            <>
              <button type="button" className="btn btn--primary" disabled={busy || !iAmOwner} onClick={() => void confirm('CONFIRM')}>Confirm as owner</button>
              <button type="button" className="btn" disabled={busy || !iAmOwner} onClick={() => void confirm('DISMISS')}>Dismiss</button>
            </>
          ) : null}
        </div>
        {binding && (binding.status === 'PROPOSED' || binding.status === 'NEEDS_REVIEW') && !iAmOwner ? <p className="muted">Only the accountable owner can confirm this. A coordinator can propose it but not confirm for them.</p> : null}
        {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
        {note ? <div className="callout callout--success" role="status">{note}</div> : null}
        {clar ? <div className="callout callout--warn" role="status"><strong>One detail is missing.</strong> {clar}</div> : null}
      </section>

      {preview ? (
        <section className="card" aria-labelledby="wd-res" data-testid="wording-result">
          <h3 id="wd-res" className="card__title">Both schedules</h3>
          {preview.confidence === 'PARTIAL' ? <div className="callout callout--warn">Related work discovery was partial. This answer may be missing consumers.</div> : null}
          {preview.zeroDifference ? <div className="callout callout--success"><strong>No difference.</strong> This wording costs the same on every date, so the change is safe to make for effort.</div> : null}
          <table className="data-table" style={{ width: '100%' }}>
            <caption className="sr-only">Effort per occurrence under today’s wording and the new wording</caption>
            <thead><tr><th scope="col">Occurrence</th><th scope="col">Today</th><th scope="col">New wording</th><th scope="col">Change</th></tr></thead>
            <tbody>{preview.rows.map((r) => (
              <tr key={r.date} className={r.changed ? 'week-tile--fail' : undefined}>
                <th scope="row">{r.date}{r.isClose ? ' · month-end' : ''}</th>
                <td className="num">{formatMinutes(r.baseMinutes)}</td>
                <td className="num">{formatMinutes(r.proposedMinutes)}</td>
                <td className={`num ${r.changed ? 'diff-add' : 'diff-same'}`}>{r.changed ? `${formatDelta(r.deltaMinutes)} (changed)` : 'unchanged'}</td>
              </tr>))}
              <tr><th scope="row">Total</th><td className="num">{formatMinutes(preview.baseTotalMinutes)}</td><td className="num">{formatMinutes(preview.proposedTotalMinutes)}</td><td className="num diff-add">{formatDelta(preview.deltaTotalMinutes)}</td></tr></tbody>
          </table>
          {preview.returningWork.length > 0 ? (
            <div className="section-gap">
              <strong>Work that returns</strong>
              <ul>{preview.returningWork.map((w) => <li key={w.stepId}>{w.ownerName} · {w.label} ({w.minutes} min) on {w.dates.join(', ')}{w.controls.length ? ` — required by ${w.controls.join('; ')}` : ' — needed to deliver the packs'}</li>)}</ul>
            </div>
          ) : null}
          {preview.preservedObligations.length > 0 ? <details className="disclosure"><summary>{preview.preservedObligations.length} other obligations stay as they are</summary><ul>{preview.preservedObligations.slice(0, 20).map((o) => <li key={o}>{o}</li>)}</ul></details> : null}
        </section>
      ) : null}

      {preview?.narrowerWording ? (
        <section className="card" aria-labelledby="wd-narrow" data-testid="narrower-wording">
          <h3 id="wd-narrow" className="card__title">A narrower sentence</h3>
          <blockquote className="quote-box">{preview.narrowerWording.text}</blockquote>
          <p className="muted">{preview.narrowerWording.schedule}</p>
          <ul>{preview.narrowerWording.preserves.map((p) => <li key={p}>{p}</li>)}</ul>
          <div className="row">
            <button type="button" className="btn btn--sm" onClick={async () => { try { await navigator.clipboard.writeText(draftText); setCopied(true); } catch { setCopied(false); setErr('Copy is not available here. Select the text above instead.'); } }}>Copy draft</button>
            {copied ? <span className="muted" role="status">Copied. Editing the document is a separate human decision.</span> : <span className="muted">Subtract never edits the document.</span>}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function DiscoveredUse({id,title}:{id:string;title:string}) {
  const {view,run,busy}=useActions();
  const [target,setTarget]=useState('');
  if(!view) return null;
  const save=(decision:'BINDING_WEEKLY'|'BINDING_CLOSE_ONLY'|'DISMISS')=>{
    const create=target.startsWith('new/');
    return run('confirmUse',{discoveryLinkId:id,decision,
      mapToRequirementIds:decision==='DISMISS'||create?[]:[target.slice(4)],
      createForGroups:decision!=='DISMISS'&&create?[target.slice(4)]:undefined},
      decision==='DISMISS'?'Suggested use dismissed.':'Your requirement was saved. Check the revised calendar.');
  };
  return <section className="card">
    <h2 className="card__title">Does {title} need this report?</h2>
    <label className="field">Choose the requirement you own or add full detail for one group
      <select className="input" value={target} onChange={e=>setTarget(e.target.value)}>
        <option value="">Choose a requirement</option>
        {view.config.requirements.filter(r=>(r.ownerActorId ?? r.recipientActorId)===view.actorId).map(r=>
          <option key={r.id} value={'req/'+r.id}>{r.label}</option>)}
        {view.config.scopes.map(s=><option key={s.id} value={'new/'+s.id}>New full detail for {s.label}</option>)}
      </select>
    </label>
    <div className="row">
      <button className="btn" disabled={busy||!target} onClick={()=>void save('BINDING_WEEKLY')}>Require every week</button>
      <button className="btn" disabled={busy||!target} onClick={()=>void save('BINDING_CLOSE_ONLY')}>Require at close only</button>
      <button className="btn" disabled={busy} onClick={()=>void save('DISMISS')}>Dismiss suggestion</button>
    </div>
  </section>;
}
