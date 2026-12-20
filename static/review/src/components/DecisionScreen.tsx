import { useMemo, useState } from 'react';
import type { CandidatePlan, PeriodPrediction } from '@subtract/engine';
import type { SourceOrigin } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { formatDelta, formatIsoShort, formatMinutes, stateLabel } from '../utils/format.js';
import { useActions } from './actions.js';
import { Modal } from './Modal.js';

type PlanKey = 'current' | 'cheapest' | 'smallest';

function planSummary(view: ReviewViewPayload, plan: CandidatePlan): string {
  const cfg = view.config;
  const delivery = cfg.choiceGroups.find((g) => g.kind === 'DELIVERY');
  const del = delivery?.options.find((o) => o.id === plan.selectedChoices[delivery.id]);
  const label = (id: string) => cfg.scopes.find((s) => s.id === id)?.label ?? id;
  const checks = Object.entries(plan.modeByScope).filter(([, m]) => m === 'CHECK').map(([s]) => label(s));
  const fulls = Object.entries(plan.modeByScope).filter(([, m]) => m === 'FULL').map(([s]) => label(s));
  const total = Object.keys(plan.modeByScope).length;
  const parts: string[] = [];
  if (fulls.length === total && total > 0 && del?.isOriginalOutput) return `All ${total} packs`;
  if (del && !del.isOriginalOutput) parts.push(del.label.replace(/^Shared /, '').replace(/ \(\d+ min\)/, ''));
  if (fulls.length > 0) parts.push(fulls.length === total ? 'all packs' : `${fulls.join(', ')} full`);
  if (checks.length === total && total > 0) parts.push('a check from every group');
  else if (checks.length > 0) parts.push(`${checks.join(', ')} check`);
  return parts.join(" + ");
}

function focusPeriod(view: ReviewViewPayload): string | null {
  const chosen = view.chosenReplay;
  const naive = view.naiveReplay;
  const differs = (a: PeriodPrediction, b: PeriodPrediction) =>
    Object.keys({ ...a.predictedByObligation, ...b.predictedByObligation }).some((ob) => (a.predictedByObligation[ob] ?? []).join() !== (b.predictedByObligation[ob] ?? []).join());
  // The first occurrence where the shortcut loses a case that today's work finds is the most instructive.
  for (const p of naive.periods) {
    const base = view.baselineReplay.periods.find((x) => x.periodKey === p.periodKey);
    if (base && differs(base, p)) return p.periodKey;
  }
  if (chosen) {
    for (const p of naive.periods) {
      const c = chosen.periods.find((x) => x.periodKey === p.periodKey);
      if (c && differs(p, c)) return p.periodKey;
    }
  }
  return view.periods[view.periods.length - 1]?.key ?? null;
}

export function DecisionScreen() {
  const { view, run, busy, go, isSample } = useActions();
  const [selected, setSelected] = useState<PlanKey>('cheapest');
  const [activeCase, setActiveCase] = useState<string | null>(null);
  const [stillUseOpen, setStillUseOpen] = useState(false);
  const [openNode, setOpenNode] = useState<string | null>(null);
  const [period,setPeriod]=useState('');
  const analysis = useMemo(() => (view ? analyze(view, selected,period) : null), [view, selected,period]);
  if (!view || !analysis) return null;
  const { planResult } = view;
  const smallest = planResult.chosenPlan;
  const cheapest = planResult.bestRejectedShortcut;
  const current = planResult.baselinePlan;
  const plans: Array<{ key: PlanKey; kicker: string; plan: CandidatePlan | null; note: string }> = [
    { key: 'current', kicker: 'Current work', plan: current, note: 'What the team does today.' },
    { key: 'cheapest', kicker: 'Cheapest rejected', plan: cheapest, note: cheapest ? 'Lower cost, but it does not cover every need.' : 'No cheaper option was rejected.' },
    { key: 'smallest', kicker: 'Smallest supported', plan: smallest, note: smallest ? 'The least work that still covers every requirement.' : 'No supported plan exists yet.' },
  ];
  const calendar=view.calendarPricing;
  const original=calendar.strategies.find(x=>x.strategyId==='original');
  const manual=calendar.strategies.find(x=>x.strategyId==='checks-everywhere');
  const checks=view.config.scopes.filter(s=>smallest?.modeByScope[s.id]==='CHECK');
  const skips=view.config.scopes.filter(s=>smallest?.modeByScope[s.id]==='SKIP');
  const cap = view.captureStatus.inUse;
  const q = view.questions[0];
  const me = view.actorId;
  const iOwnQ = q ? q.ownerActorId === me : false;
  const inForce = Object.values(view.instructions);
  const inForceCount = inForce.filter((i) => i.verified && i.code === 'IN_FORCE').length;
  const closeDates = view.config.requirements.some((r) => r.active && (r.closeOnly || r.schedule?.kind === 'CLOSE_ONLY'));
  const confirmOrigin = (ruleId: string, origin: SourceOrigin) => void run('confirmOrigin', { sourceRuleId: ruleId, origin }, 'Origin recorded.');

  return (
    <div className="stack" style={{ gap: 16 }} data-testid="decision-screen">
      {/* 1. Header */}
      <section className="card" aria-labelledby="decision-h">
        <div className="row row--between" style={{ alignItems: 'flex-start' }}>
          <div>
            <h1 id="decision-h" className="card__title">{view.config.title}</h1>
            {checks.length===1 && skips.length>0?<p className="decision-lead">{skips.length} groups could skip preparation if {checks[0]?.label} confirms the changes.</p>:null}
            <div className="status-line">
              <span><label>Replay <select aria-label="Replay occurrence" value={analysis.periodKey??''} onChange={e=>setPeriod(e.target.value)}>{view.periods.map(p=><option key={p.key} value={p.key}>{p.localDate}{p.isClose?' · close':''}</option>)}</select></label></span>
              <span>{view.config.zone}</span>
              {closeDates ? <span className="lozenge lozenge--warn">Month-end needs full detail</span> : null}
              <span className={`lozenge ${isSample ? 'lozenge--discovery' : 'lozenge--success'}`}>{isSample ? 'Sample (synthetic)' : 'Live'}</span>
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <span className="lozenge lozenge--brand" data-testid="proposed-indicator">Ordinary proposal · {smallest ? formatMinutes(smallest.recurringMinutes) : 'none'}</span>
            <span className={`lozenge ${inForceCount > 0 ? 'lozenge--success' : ''}`} data-testid="inforce-indicator">
              In force: {inForceCount > 0 ? `${inForceCount} group(s) · ${stateLabel(view.state)}` : 'nothing (original work)'}
            </span>
          </div>
        </div>
        <details className="disclosure" style={{ marginTop: 8 }}>
          <summary>
            {cap ? `Data: ${cap.completeness === 'COMPLETE' ? 'complete' : cap.completeness.toLowerCase().replace('_', ' ')} · captured ${formatIsoShort(cap.capturedAt)}${cap.stale ? ' (stale)' : ''}` : isSample ? 'Data: synthetic sample' : 'Data: nothing captured yet'}
          </summary>
          <div className="stack" style={{ gap: 4, marginTop: 4 }}>
            {cap ? <span>{cap.population} cases and {cap.eventCount} recorded changes are in use.</span> : <span className="muted">Capture history from Jira in Setup to see real cases.</span>}
            {view.captureStatus.latestAttempt ? (
              <span className="callout callout--warn">The latest refresh is {view.captureStatus.latestAttempt.completeness.toLowerCase().replace('_', ' ')} and was not used. {view.captureStatus.latestAttempt.reasons[0] ?? ''}</span>
            ) : null}
            {view.approvalBlockReasons.length > 0 ? <ul className="muted">{view.approvalBlockReasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
          </div>
        </details>
      </section>

      {/* 2. Plan selector */}
      <section className="card" aria-labelledby="plans-h">
        <h2 id="plans-h" className="card__title">Compare plans</h2>

        <div className="plan-grid section-gap" role="radiogroup" aria-label="Plans">
          {plans.map((p) => (
            <button key={p.key} type="button" role="radio" aria-checked={selected === p.key} disabled={!p.plan} className="plan-card" onClick={() => setSelected(p.key)} data-testid={`plan-${p.key}`}>
              <span className="plan-card__kicker">{p.kicker}</span>
              <span className="plan-card__minutes">{p.plan ? formatMinutes(p.plan.recurringMinutes) : '—'}</span>
              <span>{p.plan ? planSummary(view, p.plan) : p.note}</span>
              <span className="muted">{p.note}</span>
              {p.plan && p.key !== 'current' ? <span className={p.plan.feasible ? 'diff-same' : 'diff-add'}>{p.plan.feasible ? `${formatDelta(current.recurringMinutes - p.plan.recurringMinutes)} saved · covers every requirement` : `${formatDelta(current.recurringMinutes - p.plan.recurringMinutes)} saved · uncovered requirements · ${p.plan.coverage.uncoveredRequirements.length}`}</span> : null}
            </button>
          ))}
        </div>
        <div className="horizon" data-testid="horizon">
          <span>{calendar.periods.map(p=>p.localDate).join(' · ')}</span>
          {original && <span>Today <strong>{formatMinutes(original.totalMinutes)}</strong></span>}
          {manual && <span>Manual <strong>{formatMinutes(manual.totalMinutes)}</strong></span>}
          <span>Targeted <strong>{formatMinutes(calendar.proposedTotalMinutes)}</strong></span>
          {view.scenario.kind==='DRAFT' && <span>Unsaved draft vs saved {formatMinutes(view.savedCalendarPricing.proposedTotalMinutes)}</span>}
        </div>
      </section>

      {/* 3. Consequence */}
      <section className="card" aria-labelledby="cons-h" data-testid="consequence">
        <h2 id="cons-h" className="card__title">Who needs a follow-up on {analysis.periodKey ?? 'this occurrence'}?</h2>
        {analysis.headline ? <p className="callout callout--warn" role="status">{analysis.headline}</p> : <p className="callout callout--success" role="status">Every case on today’s lists is still on the lists under this plan.</p>}
        {selected==='cheapest' && checks.length===1 && analysis.cases.some(c=>c.status==='dropped') ? <button className="btn btn--primary btn--sm" onClick={()=>setSelected('smallest')}>Add {checks[0]?.label} check · {formatMinutes((smallest?.recurringMinutes??0)-(cheapest?.recurringMinutes??0))}</button>:null}
        <div role="list" aria-label="Cases">
          {analysis.cases.slice().sort((a,b)=>Number(a.status==='kept')-Number(b.status==='kept')).map((c) => (
            <div key={`${c.obligation}:${c.id}`} role="listitem" className={`case-row case-row--${c.status === 'dropped' ? 'lost' : 'kept'}`} aria-current={activeCase === c.id ? 'true' : undefined}>
              <div>
                <button type="button" className="btn btn--subtle btn--sm" onClick={() => setActiveCase(activeCase === c.id ? null : c.id)} aria-pressed={activeCase === c.id}>{c.label}</button>
                <div className="muted">{c.group} · {c.obligation}</div>
              </div>
              <div>{c.detail}</div>
              <span className={`lozenge ${c.status === 'dropped' ? 'lozenge--danger' : c.status === 'recovered' ? 'lozenge--success' : 'lozenge--brand'}`}>
                {c.status === 'dropped' ? 'Dropped' : c.status === 'recovered' ? 'Recovered by a check' : 'Stays on the list'}
              </span>
            </div>
          ))}
          {analysis.cases.length === 0 ? <p className="muted">No cases moved or were blocked in this occurrence.</p> : null}
        </div>
      </section>

      {/* 4. Evidence */}
      <section className="card" aria-labelledby="evid-h" data-testid="evidence">
        {view.evidencePaged && analysis.periodKey && <EvidencePages key={[view.reviewId,view.revision,view.baselineReplay.predictionDigest,analysis.periodKey].join('/')} periodKey={analysis.periodKey} />}
        <h2 id="evid-h" className="card__title">Why the evidence disappears</h2>
        <p className="card__subtitle">From the source, through the preparation, to the evidence left and who still needs it.</p>
        {analysis.paths.map((p) => (
          <div key={p.groupId} className="section-gap">
            <strong>{p.groupLabel}</strong>
            <div className="path" role="group" aria-label={`Evidence path for ${p.groupLabel}`}>
              {p.nodes.map((n, i) => (
                <span key={n.id} style={{ display: 'contents' }}>
                  {i > 0 ? <span className="path__arrow" aria-hidden="true">→</span> : null}
                  <button type="button" className={`path__node path__node--${n.state}`} aria-expanded={openNode === `${p.groupId}:${n.id}`} onClick={() => setOpenNode(openNode === `${p.groupId}:${n.id}` ? null : `${p.groupId}:${n.id}`)}>
                    <strong>{n.title}</strong>
                    <div>{n.value}</div>
                    {n.state === 'deleted' ? <div className="sr-only">removed in this plan</div> : null}
                  </button>
                </span>
              ))}
            </div>
            {p.nodes.map((n) => (openNode === `${p.groupId}:${n.id}` ? <div key={n.id} className="callout callout--info" style={{ marginTop: 6 }}>{n.detail}</div> : null))}
          </div>
        ))}
        <details className="disclosure section-gap">
          <summary>Why can’t Jira tell?</summary>
          {view.counterfactual ? (
            <div className="grid-2 section-gap">
              <div className="callout">
                <strong>What actually happened</strong>
                <div>Jira shows {view.counterfactual.worldA.visibleDate ?? '—'} · follow-up needed: {view.counterfactual.worldA.requiredFollowUp ? 'yes' : 'no'}</div>
              </div>
              <div className="callout">
                <strong>If the date had not moved (constructed)</strong>
                <div>Jira shows {view.counterfactual.worldB.visibleDate ?? '—'} · follow-up needed: {view.counterfactual.worldB.requiredFollowUp ? 'yes' : 'no'}</div>
              </div>
              <p className="muted" style={{ gridColumn: '1 / -1' }}>{view.counterfactual.summary}</p>
            </div>
          ) : (
            <p className="muted">No recorded change depends on a removed step in this plan, so Jira alone tells the two situations apart.</p>
          )}
        </details>
        <table className="data-table" style={{ width: '100%', marginTop: 12 }}>
          <caption className="sr-only">Equivalent table of evidence paths</caption>
          <thead><tr><th scope="col">Group</th><th scope="col">Work in this plan</th><th scope="col">Date source</th><th scope="col">Evidence left</th><th scope="col">Still needed by</th></tr></thead>
          <tbody>
            {analysis.paths.map((p) => (
              <tr key={p.groupId}>
                <th scope="row">{p.groupLabel}</th>
                {p.nodes.filter((n) => ['prep', 'source', 'evidence', 'recipient'].includes(n.id)).map((n) => (
                  <td key={n.id}>{n.value}{n.state === 'deleted' ? ' (removed)' : ''}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted section-gap">
          Matches on a list are not the same as complete evidence, and neither is the same as every requirement being covered:{' '}
          <strong>{analysis.listMatches}</strong> matching lists · <strong>{analysis.evidenceComplete ? 'complete' : 'incomplete'}</strong> evidence · <strong>{analysis.obligationsCovered}</strong> requirements covered.
        </p>
      </section>

      {/* 5. Action */}
      <section className="card" aria-labelledby="act-h" data-testid="next-action">
        <h2 id="act-h" className="card__title">Next step</h2>
        {q ? (
          <div className="stack" style={{ gap: 8 }}>
            <div className="callout callout--info">
              <strong>Highest-value question.</strong> {q.prompt}
              <div className="muted">{q.explanation}</div>
            </div>
            {iOwnQ && q.kind === 'SOURCE_ORIGIN' ? (
              <div className="btn-group" role="group" aria-label="Answer the question">
                <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => confirmOrigin(q.targetId, 'INDEPENDENT')}>Independent</button>
                <button type="button" className="btn btn--sm" disabled={busy} onClick={() => confirmOrigin(q.targetId, 'REQUIRES_STEP')}>Only during this task</button>
                <button type="button" className="btn btn--sm" disabled={busy} onClick={() => confirmOrigin(q.targetId, 'UNKNOWN')}>Unsure</button>
              </div>
            ) : (
              <div className="callout">
                <strong>Ask {view.config.participants.find((p) => p.actorId === q.ownerActorId)?.displayName ?? 'the owner'}.</strong>
                <div className="muted">Only they can answer; a coordinator can propose but not confirm for them. Copy this: “{q.prompt}”</div>
              </div>
            )}
          </div>
        ) : (
          <p className="muted">No unresolved question changes the plan.</p>
        )}
        <div className="row section-gap">
          <button type="button" className="btn btn--primary" disabled={!smallest || !view.actorRoles.includes('COORDINATOR')} onClick={() => go('trials')} data-testid="preview-parallel-btn">Preview parallel check</button>
          <button type="button" className="btn" disabled={inForceCount === 0 || !view.actorRoles.some((r) => r === 'COORDINATOR' || r === 'BACKUP')} onClick={() => go('trials')}>Restore affected work</button>
          <button type="button" className="btn" onClick={() => setStillUseOpen(true)} data-testid="still-use-btn">I still use this</button>
        </div>
        {!view.canApprove ? (
          <p className="muted" data-testid="why-disabled">
            Preview is unavailable until: {view.approvalBlockReasons.length ? view.approvalBlockReasons.map((r) => r.replace(/\.+$/, '')).join('. ') : 'a supported plan exists'}
            {!view.actorRoles.includes('COORDINATOR') ? ' Only a coordinator can start a preview.' : ''}
          </p>
        ) : null}
      </section>
      {stillUseOpen ? <StillUseDialog onClose={() => setStillUseOpen(false)} /> : null}
    </div>
  );
}

function StillUseDialog({ onClose }: { onClose: () => void }) {
  const { view, run, busy } = useActions();
  const [scope, setScope] = useState('');
  const [decision, setDecision] = useState('');
  const [work, setWork] = useState('');
  const [deadline, setDeadline] = useState('');
  const [message, setMessage] = useState('');
  const [err, setErr] = useState<string | null>(null);
  if (!view) return null;
  return (
    <Modal open title="I still use this" onClose={onClose}>
      <div className="stack" style={{ gap: 8 }}>
        <p className="muted">This pauses affected reductions and tells the coordinator and owners until it is resolved.</p>
        <div className="field"><label htmlFor="su-scope">Which group’s work?</label>
          <select id="su-scope" className="select" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">Not specific to one group</option>
            {view.config.scopes.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select></div>
        <div className="field"><label htmlFor="su-dec">What decision depends on it?</label><input id="su-dec" className="input" value={decision} onChange={(e) => setDecision(e.target.value)} /></div>
        <div className="field"><label htmlFor="su-work">Which work or report?</label><input id="su-work" className="input" value={work} onChange={(e) => setWork(e.target.value)} /></div>
        <div className="field"><label htmlFor="su-dl">By when?</label><input id="su-dl" className="input" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></div>
        <div className="field"><label htmlFor="su-msg">What do you use it for?</label><textarea id="su-msg" className="textarea" value={message} onChange={(e) => setMessage(e.target.value)} /></div>
        {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
        <div className="row">
          <button type="button" className="btn btn--primary" disabled={busy || message.trim().length === 0} onClick={async () => {
            const r = await run('reportStillUse', { scope: scope || undefined, decision, affectedWork: work, deadline, message }, 'Your report was sent and affected reductions are paused.');
            if (r.ok) onClose(); else if (!r.stale) setErr(r.error.message);
          }}>Send report</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}

interface CaseLine {
  id: string;
  label: string;
  group: string;
  obligation: string;
  status: 'kept' | 'dropped' | 'recovered';
  detail: string;
}
interface PathNode {
  id: string;
  title: string;
  value: string;
  detail: string;
  state: 'kept' | 'deleted' | 'neutral';
}
interface Analysis {
  periodKey: string | null;
  cases: CaseLine[];
  headline: string | null;
  paths: Array<{ groupId: string; groupLabel: string; nodes: PathNode[] }>;
  listMatches: string;
  evidenceComplete: boolean;
  obligationsCovered: string;
}

/** Plain-language reason a case disappears: what the fact really is versus what Jira shows without the removed work. */
function droppedDetail(cfg: ReviewViewPayload['config'], id: string, base: PeriodPrediction | undefined, sel: PeriodPrediction | undefined, _obligation: string, owner?: string): string | null {
  const field = cfg.fieldMap.trackedDateFieldId;
  const real = base?.finalState[id]?.fields[field];
  const seen = sel?.finalState[id]?.fields[field];
  if (!real?.known || !seen || real.value === seen.value || !seen.wasMasked) return null;
  return `The date really moved, from ${seen.value ?? 'unset'} to ${real.value}. Without the removed preparation Jira still shows ${seen.value ?? 'no date'}, because ${owner ?? 'the owner'} records the change only while preparing the report.`;
}

/** Derives every label, case and number on the decision screen from the routine's own data. */
function analyze(view: ReviewViewPayload, selected: PlanKey, date:string): Analysis {
  const cfg = view.config;
  const periodKey = view.periods.some(p=>p.key===date)?date:focusPeriod(view);
  const plan = selected === 'current' ? view.planResult.baselinePlan : selected === 'cheapest' ? (view.planResult.bestRejectedShortcut ?? view.planResult.baselinePlan) : (view.planResult.chosenPlan ?? view.planResult.baselinePlan);
  const replayFor = selected === 'current' ? view.baselineReplay : selected === 'cheapest' ? view.naiveReplay : (view.chosenReplay ?? view.baselineReplay);
  const pick = (r: { periods: PeriodPrediction[] } | null) => r?.periods.find((p) => p.periodKey === periodKey);
  const base = pick(view.baselineReplay);
  const selP = pick(replayFor);
  const naiveP = pick(view.naiveReplay);
  const subj = (id: string) => cfg.subjects.find((s) => s.id === id);
  const groupLabel = (id: string) => cfg.scopes.find((s) => s.id === id)?.label ?? id;
  const groupOwner = (scopeId: string) => cfg.participants.find((p) => p.actorId === cfg.scopes.find((x) => x.id === scopeId)?.ownerId)?.displayName;
  const cases: CaseLine[] = [];
  const lostMoved: string[] = [];
  for (const ob of cfg.obligations) {
    const baseIds = new Set(base?.predictedByObligation[ob.id] ?? []);
    const selIds = new Set(selP?.predictedByObligation[ob.id] ?? []);
    const naiveIds = new Set(naiveP?.predictedByObligation[ob.id] ?? []);
    for (const id of new Set([...baseIds, ...selIds])) {
      const s = subj(id);
      const inBase = baseIds.has(id);
      const inSel = selIds.has(id);
      const status: CaseLine['status'] = inBase && !inSel ? 'dropped' : inSel && !naiveIds.has(id) && selected === 'smallest' ? 'recovered' : 'kept';
      const gaps = view.explanation?.items.find((i) => i.subjectId === id && i.status === 'MISSING');
      const trace = selP?.traces.find((t) => t.subjectId === id && t.obligationId === ob.id);
      cases.push({
        id,
        label: s ? `${s.label} (${s.key})` : id,
        group: s ? groupLabel(s.scope) : '—',
        obligation: ob.label,
        status,
        detail:
          status === 'dropped'
            ? droppedDetail(cfg, id, base, selP, ob.label, s?.scope ? groupOwner(s.scope) : undefined) ?? gaps?.summary ?? 'No surviving evidence in this plan reports it.'
            : status === 'recovered'
              ? `${s?.scope ? groupOwner(s.scope) ?? 'The owner' : 'The owner'} reports it in the ${s?.scope ? groupLabel(s.scope) : ''} check, which restores what the removed preparation used to provide. The reply does not update the date in Jira.`
              : trace?.summary ?? 'Reported by evidence that survives.',
      });
      if (status === 'dropped') lostMoved.push(s?.label ?? id);
    }
  }
  cases.sort((a, b) => (a.status === b.status ? a.label.localeCompare(b.label) : a.status === 'dropped' ? -1 : 1));
  const headline = lostMoved.length > 0 ? `This plan drops ${lostMoved.join(', ')} from the lists today’s work would produce.` : null;

  // Evidence paths for groups that depend on preparation in this routine.
  const dateField = cfg.fieldMap.trackedDateFieldId;
  const groups = cfg.scopes.filter((s) => cfg.sourceRules.some((r) => r.scope === s.id && r.field === dateField && r.origin !== 'INDEPENDENT')).slice(0, 4);
  const paths = (groups.length > 0 ? groups : cfg.scopes.slice(0, 1)).map((g) => {
    const rule = cfg.sourceRules.find((r) => r.scope === g.id && r.field === dateField);
    const mode = plan.modeByScope[g.id] ?? 'FULL';
    const prepSteps = (rule?.requiredStepIds ?? []).map((id) => cfg.steps.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => Boolean(s));
    const prepRemoved = mode !== 'FULL' && prepSteps.length > 0;
    const req = cfg.requirements.find((r) => r.active && r.scope === g.id && r.predicate === (cfg.obligations.find((o) => o.kind === 'CHANGED_IN_WINDOW')?.predicate ?? 'moved'));
    const witness = req ? plan.coverage.witnessByRequirement[req.id] : undefined;
    const recipients = [...new Set(cfg.requirements.filter((r) => r.active && r.scope === g.id && r.predicate === req?.predicate).map((r) => cfg.participants.find((p) => p.actorId === r.recipientActorId)?.displayName ?? r.audience))];
    const owner = cfg.participants.find((p) => p.actorId === g.ownerId)?.displayName ?? 'the owner';
    return {
      groupId: g.id,
      groupLabel: g.label,
      nodes: [
        { id: 'source', title: 'Source', value: rule ? `${rule.field} — ${rule.origin === 'INDEPENDENT' ? 'recorded independently' : rule.origin === 'REQUIRES_STEP' ? `recorded by ${owner} only during preparation` : 'origin not confirmed'}` : 'Jira', detail: rule?.sourceReference || 'No source note.', state: 'neutral' as const },
        { id: 'prep', title: 'Preparation', value: prepSteps.map((s) => s.label).join(', ') || 'None needed', detail: prepRemoved ? `Removed in this plan (${mode.toLowerCase()}). The edit it produced no longer happens.` : 'Kept in this plan.', state: prepRemoved ? ('deleted' as const) : ('kept' as const) },
        { id: 'evidence', title: 'Evidence left', value: witness?.routeLabel ?? 'Nothing', detail: witness ? `Route: ${witness.routeLabel}.` : 'No route supports this requirement in this plan.', state: witness ? ('kept' as const) : ('deleted' as const) },
        { id: 'recipient', title: 'Recipient', value: recipients.join(', ') || '—', detail: 'People who read this fact to make a decision.', state: 'neutral' as const },
        { id: 'action', title: 'Action', value: cfg.obligations.find((o) => o.kind === 'CHANGED_IN_WINDOW')?.label ?? 'Follow-up', detail: 'The follow-up that starts when the fact is found.', state: 'neutral' as const },
      ],
    };
  });
  const cmpFor = selected === 'current' ? null : selected === 'cheapest' ? view.naiveComparison : view.chosenComparison;
  const pc = cmpFor?.periods.find((p) => p.periodKey === periodKey);
  return {
    periodKey,
    cases,
    headline,
    paths,
    listMatches: cmpFor ? `${cmpFor.matchingListPeriods}/${cmpFor.totalPeriods}` : '—',
    evidenceComplete: plan.coverage.coverageSatisfied && Boolean(selP?.evidenceComplete) && (pc ? pc.evidenceComplete : true),
    obligationsCovered: `${plan.coverage.coveredRequirementIds.length}/${plan.coverage.coveredRequirementIds.length + plan.coverage.uncoveredRequirements.length}`,
  };
}

interface EvidenceBatch {
  rows: {id:string;label:string;plans:{state?:{fields:Record<string,unknown>};traces?:unknown[]}[]}[];
  next:number|null;
}

function EvidencePages({periodKey}:{periodKey:string}) {
  const {view,read}=useActions();
  const [batch,setBatch]=useState<EvidenceBatch>();
  const [offset,setOffset]=useState(0);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  if(!view) return null;
  const load=async(start:number)=>{
    setLoading(true);
    setError('');
    try {
      const result=await read<EvidenceBatch>('evidencePage',{revision:view.revision,digest:view.baselineReplay.predictionDigest,periodKey,offset:start});
      if(result.ok){ setBatch(result.data); setOffset(start); }
      else setError(result.error.message);
    } catch { setError('Could not load this page. Try again.'); }
    finally {setLoading(false);}
  };
  return <div aria-busy={loading}>
    {!batch && <button className="btn" disabled={loading} onClick={()=>void load(0)}>Inspect cases for {periodKey}</button>}
    {error && <p role="alert">{error}</p>}
    {batch && <>
      <p role="status">Cases {offset+1}–{offset+batch.rows.length} of {view.config.subjects.length}</p>
      <button className="btn" disabled={!offset || loading} onClick={()=>void load(offset-100)}>Previous cases</button>
      <button className="btn" disabled={batch.next===null || loading} onClick={()=>void load(batch.next ?? 0)}>Next cases</button>
      {batch.rows.map(row=><details key={row.id}><summary>{row.label}</summary>
        {row.plans.map((plan,index)=><div key={index}><strong>{['Today','Shortcut','Recommended'][index]}</strong>
          {plan.state ? <ul>{Object.entries(plan.state.fields).map(([name,value])=><li key={name}>{name} — {String(value ?? 'Unknown')}</li>)}</ul> : <p>No state available</p>}
          {!!plan.traces?.length && <details><summary>Decision trace</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(plan.traces,null,2)}</pre></details>}
        </div>)}
      </details>)}
    </>}
  </div>;
}
