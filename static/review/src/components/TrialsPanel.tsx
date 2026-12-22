import { useEffect, useMemo, useState } from 'react';
import type { ActionPreviewItem, Role } from '@subtract/contracts';
import { actorShortName, formatIsoShort, formatMinutes, formatTimeOnly, stateLabel, stateTone } from '../utils/format.js';
import { useActions } from './actions.js';
import { CheckForm } from './CheckForm.js';
import { Modal } from './Modal.js';

const STEPS = ['DRAFT', 'PARALLEL', 'AWAITING_APPROVAL', 'STAGING', 'ACTIVE', 'EVALUATING', 'REVIEWING_OUTCOME', 'CLOSED'] as const;
const STEP_LABEL: Record<string, string> = { DRAFT: 'Proposed', PARALLEL: 'Validating', AWAITING_APPROVAL: 'Approvals', STAGING: 'Staging', ACTIVE: 'In force', EVALUATING: 'Evaluating', REVIEWING_OUTCOME: 'Outcome', CLOSED: 'Closed' };

/** In-force instructions by group, remaining time, approvals, staging with preview, follow-ups and restoration. */
export function TrialsPanel() {
  const { view, run, read, busy, go } = useActions();
  const [cycleDate, setCycleDate] = useState('');
  const [parallel, setParallel] = useState(true);
  const [preview, setPreview] = useState<ActionPreviewItem[] | null>(null);
  const [previewKind, setPreviewKind] = useState<'stage' | 'followup' | null>(null);
  const [previewId, setPreviewId] = useState<string | undefined>();
  const [previewRev, setPreviewRev] = useState<number | undefined>();
  const [fuObligation, setFuObligation] = useState('');
  const [fuSubjects, setFuSubjects] = useState<Set<string>>(new Set());
  const [restoreScopes, setRestoreScopes] = useState<Set<string>>(new Set());
  const [restoreReason, setRestoreReason] = useState('');
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const trial = view?.trial ?? null;
  useEffect(() => {
    if (view && !cycleDate) setCycleDate(view.nextOccurrence);
  }, [view, cycleDate]);
  useEffect(() => {
    setPreview(null);
    setPreviewKind(null);
  }, [view?.revision, view?.reviewId]);
  const me = view?.actorId ?? '';
  const mine = useMemo(() => (trial ? trial.signatures.filter((s) => s.requiredActorId === me) : []), [trial, me]);
  if (!view) return null;
  const cfg = view.config;
  const isCoord = view.actorRoles.includes('COORDINATOR');
  const isBackup = view.actorRoles.includes('BACKUP');
  const state = view.state;
  const terminal = ['CLOSED', 'RESTORED', 'EXPIRED'].includes(state);
  const canStart = ['DRAFT', 'NEEDS_REVIEW', 'CLOSED', 'RESTORED', 'EXPIRED'].includes(state);
  const hasFollowUps = cfg.obligations.length > 0;
  const fail = (r: { ok: boolean; error?: { message: string }; stale?: boolean }) => { if (!r.ok && !r.stale && r.error) setErr(r.error.message); };

  const doPreviewStage = async () => {
    if (!trial) return;
    setErr(null);
    const res = await read<{ preview: ActionPreviewItem[];previewId:string }>('stageTrial', { commandId: `prev-${Date.now()}`, expectedRevision: view.revision, planHash: trial.planHash, previewOnly: true }, { withReview: true });
    if (res.ok) { setPreviewId(res.data.previewId);setPreview(res.data.preview); setPreviewKind('stage'); } else setErr(res.error.message);
  };
  const doPreviewFollowUp = async () => {
    if (!trial || !fuObligation || fuSubjects.size === 0) return;
    setErr(null);
    const res = await read<{ previews: ActionPreviewItem[]; previewId: string; revision: number }>('previewActions', { cycleKey: trial.cycleKey, obligationId: fuObligation, subjectIds: [...fuSubjects] });
    if (res.ok) { setPreview(res.data.previews); setPreviewKind('followup'); setPreviewId(res.data.previewId); setPreviewRev(res.data.revision); } else setErr(res.error.message);
  };

  return (
    <div className="stack" style={{ gap: 16 }} data-testid="trials-panel">
      <section className="card" aria-labelledby="tr-h">
        <div className="row row--between">
          <div>
            <h2 id="tr-h" className="card__title">Trials</h2>
            <p className="card__subtitle">One reversible cycle at a time. Authority ends on its own; there is no silent renewal.</p>
          </div>
          <span className={`lozenge lozenge--${stateTone(state)}`}>{stateLabel(state)}</span>
        </div>
        <ol className="stepper section-gap" aria-label="Trial progress">
          {STEPS.map((s) => {
            const idx = STEPS.indexOf(s);
            const cur = STEPS.indexOf((state === 'RECOVERING' ? 'ACTIVE' : ['NEEDS_REVIEW', 'RESTORED', 'EXPIRED'].includes(state) ? 'CLOSED' : state) as (typeof STEPS)[number]);
            return <li key={s} className={`stepper__item ${idx === cur ? 'stepper__item--current' : idx < cur ? 'stepper__item--done' : ''}`} aria-current={idx === cur ? 'step' : undefined}>{STEP_LABEL[s]}</li>;
          })}
        </ol>
        {err ? <div className="callout callout--danger section-gap" role="alert">{err}</div> : null}
        {trial ? (
          <div className="status-line section-gap">
            <span>Cycle <strong>{trial.cycleKey}</strong></span>
            <span>{formatMinutes(trial.planMinutes)} vs {formatMinutes(trial.baselineMinutes)} today</span>
            <span>Staffed check <strong>{formatTimeOnly(trial.checkGateAt)}</strong></span>
            <span>Latest fallback <strong>{formatTimeOnly(trial.latestFallbackStart)}</strong></span>
            <span>Delivery <strong>{formatTimeOnly(trial.periodWindow.deliveryDeadline)}</strong></span>
            <span>Authority ends <strong>{formatIsoShort(trial.expiresAt)}</strong></span>
            <span>Recovery owner {actorShortName(cfg.participants, trial.recoveryOwnerId).split(' (')[0]}</span>
          </div>
        ) : null}
        {trial?.blockReasons.length ? <div className="callout callout--warn">{trial.blockReasons.at(-1)}</div> : null}
        {trial?.escalated ? <div className="callout callout--danger" role="alert"><strong>Escalated.</strong> {trial.escalationReason}</div> : null}
      </section>

      <section className="card" aria-labelledby="in-h" data-testid="instructions">
        <h3 id="in-h" className="card__title">What each group does now</h3>
        <table className="data-table" style={{ width: '100%' }}>
          <caption className="sr-only">In-force instruction per group</caption>
          <thead><tr><th scope="col">Group</th><th scope="col">Instruction</th><th scope="col">Why</th><th scope="col">Ends</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{cfg.scopes.filter((s) => view.instructions[s.id]).map((s) => {
            const ins = view.instructions[s.id]!;
            const ack = trial?.instructionAcks.find((a) => a.scope === s.id);
            const owner = s.ownerId === me;
            return (
              <tr key={s.id}>
                <th scope="row">{s.label}</th>
                <td><span className={`lozenge ${ins.verified && ins.mode !== 'FULL' ? 'lozenge--success' : ''}`}>{ins.mode === 'SKIP' ? 'Skip the approved work' : ins.mode === 'CHECK' ? 'Do the check' : 'Do the original work'}</span>{!ins.verified ? <span className="muted"> · unverified</span> : null}</td>
                <td>{ins.reason}</td>
                <td className="num">{ins.expiresAt ? formatTimeOnly(ins.expiresAt) : '—'}</td>
                <td>
                  {owner && ack && !ack.acknowledgedAt && (state === 'ACTIVE' || state === 'STAGING') ? <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void run('acknowledgeInstruction', { scope: s.id, isResume: false }, 'Instruction acknowledged.')}>Acknowledge</button> : null}
                  {owner && ack?.revokedAt && !ack.resumeAcknowledgedAt ? <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void run('acknowledgeInstruction', { scope: s.id, isResume: true }, 'Marked as resumed.')}>I have resumed</button> : null}
                </td>
              </tr>
            );
          })}</tbody>
        </table>
        {trial?.recoveryLog.length ? (
          <details className="disclosure section-gap"><summary>Recovery record ({trial.recoveryLog.length})</summary>
            <ul>{trial.recoveryLog.map((r, i) => <li key={i}>{cfg.scopes.find((s) => s.id === r.scope)?.label ?? r.scope}: {r.fact.toLowerCase().replace(/_/g, ' ')} · {formatIsoShort(r.at)}</li>)}</ul></details>
        ) : null}
        {!terminal && trial && (isCoord || isBackup) ? (
          <div className="row section-gap">
            <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => { setRestoreScopes(new Set()); setRestoreOpen(true); }} data-testid="restore-open-btn">Restore original work…</button>
          </div>
        ) : null}
      </section>

      {canStart && isCoord ? (
        <section className="card" aria-labelledby="pr-h">
          <h3 id="pr-h" className="card__title">Propose a cycle</h3>
          <div className="grid-2">
            <div className="field"><label htmlFor="tr-date">Occurrence date</label><input id="tr-date" type="date" className="input" value={cycleDate} onChange={(e) => setCycleDate(e.target.value)} /><div className="muted">Costs, people, approvals and the fallback are recomputed for this date.</div></div>
            <label className="row" style={{ gap: 6, alignSelf: 'end' }}><input type="checkbox" checked={parallel} onChange={(e) => setParallel(e.target.checked)} /> Validate in parallel first (original work continues)</label>
          </div>
          <button type="button" className="btn btn--primary section-gap" disabled={busy || !cycleDate || (!parallel && !view.canApprove)} onClick={async () => fail(await run('proposeTrial', { cycleKey: cycleDate, startInParallel: parallel }, `Cycle ${cycleDate} proposed.`))} data-testid="propose-btn">Propose</button>
          {!view.canApprove ? <p className="muted" data-testid="propose-why">Original work continues until these checks pass. {view.approvalBlockReasons.join(' · ') || 'no supported plan'}.</p> : null}
        </section>
      ) : null}

      {state === 'AWAITING_APPROVAL' && trial ? (
        <section className="card" aria-labelledby="ap-h">
          <h3 id="ap-h" className="card__title">Approvals</h3>
          <p className="muted">Each person approves this exact plan for this cycle only. Any change to the plan clears the approvals.</p>
          <ul style={{ listStyle: 'none', padding: 0 }}>
            {trial.signatures.map((s) => (
              <li key={`${s.role}-${s.scope ?? '*'}`} className="work-item">
                <div><strong>{s.role.charAt(0) + s.role.slice(1).toLowerCase()}{s.scope ? ` · ${cfg.scopes.find((x) => x.id === s.scope)?.label ?? s.scope}` : ''}</strong><div className="muted">{actorShortName(cfg.participants, s.requiredActorId).split(' (')[0]} · {s.withdrawnAt ? 'withdrawn' : s.signedAt ? `approved ${formatIsoShort(s.signedAt)}` : 'waiting'}</div></div>
                <div className="row">
                  {s.requiredActorId === me && !s.signedAt ? <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={async () => fail(await run('signTrial', { role: s.role as Role, scope: s.scope, planHash: trial.planHash, cycleKey: trial.cycleKey }, 'Approved.'))}>Approve</button> : null}
                  {s.requiredActorId === me && s.signedAt && !s.withdrawnAt ? <button type="button" className="btn btn--sm" disabled={busy} onClick={async () => fail(await run('withdraw', { role: s.role as Role, scope: s.scope, reason: 'Withdrawn by approver' }, 'Approval withdrawn; affected work resumes.'))}>Withdraw</button> : null}
                </div>
              </li>))}
          </ul>
          {mine.length === 0 && !isCoord ? <p className="muted">You have no approval to give on this cycle.</p> : null}
        </section>
      ) : null}

      {(state === 'AWAITING_APPROVAL' || state === 'STAGING') && trial && isCoord ? (
        <section className="card" aria-labelledby="st-h">
          <h3 id="st-h" className="card__title">Stage the replacement tasks</h3>
          <p className="muted">Preview exactly what will be created in Jira, then confirm. Nothing is written until you do, and each task is created once.</p>
          <div className="row">
            <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void doPreviewStage()} data-testid="preview-stage-btn">Preview tasks</button>
            {state === 'STAGING' && trial.actionIntents.some((a) => a.status !== 'VERIFIED') ? null : null}
            {state === 'STAGING' ? <button type="button" className="btn btn--primary btn--sm" disabled={busy || trial.actionIntents.filter((a) => a.kind === 'STAGE_REVIEW_TASK' || a.kind === 'STAGE_CHECK_TASK').some((a) => a.status !== 'VERIFIED')} onClick={async () => fail(await run('activateTrial', { planHash: trial.planHash }, 'The cycle is now in force.'))} data-testid="activate-btn">Activate</button> : null}
          </div>
          {state === 'STAGING' ? (
            <ul className="section-gap">{trial.actionIntents.filter((a) => a.kind === 'STAGE_REVIEW_TASK' || a.kind === 'STAGE_CHECK_TASK').map((a) => (
              <li key={a.actionId}>{a.summary} — <strong>{a.status === 'VERIFIED' ? `verified (${a.externalIssueKey})` : a.status.toLowerCase()}</strong>{a.errorMessage ? ` · ${a.errorMessage}` : ''}
                {(a.status === 'UNCERTAIN' || a.status === 'FAILED') ? <button type="button" className="btn btn--sm" style={{ marginLeft: 8 }} disabled={busy} onClick={async () => fail(await run('reconcileAction', { actionId: a.actionId }, 'Checked Jira again.'))}>Check Jira</button> : null}</li>))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {(state === 'ACTIVE' || state === 'EVALUATING' || state === 'RECOVERING') && trial ? (
        <section className="card" aria-labelledby="ck-h">
          <h3 id="ck-h" className="card__title">Answer for your group</h3>
          {cfg.scopes.filter((s) => s.ownerId === me && trial.modeByScope[s.id] === 'CHECK').map((s) => (
            <div key={s.id} className="section-gap"><strong>{s.label}</strong><CheckForm scope={s.id} periodKey={trial.cycleKey} /></div>
          ))}
          {!cfg.scopes.some((s) => s.ownerId === me && trial.modeByScope[s.id] === 'CHECK') ? <p className="muted">You have no check to answer in this cycle.</p> : null}
          {state === 'ACTIVE' && (isCoord || isBackup) ? <div className="row section-gap"><button type="button" className="btn btn--sm" disabled={busy} onClick={async () => fail(await run('evaluateNow', {}, 'Moved to evaluation.'))}>Start evaluating this cycle</button></div> : null}
        </section>
      ) : null}

      {(state === 'EVALUATING' || state === 'REVIEWING_OUTCOME' || state === 'ACTIVE' || state === 'EXPIRED' || state === 'RECOVERING') && trial && hasFollowUps && (isCoord || view.actorRoles.includes('RECIPIENT')) ? (
        <section className="card" aria-labelledby="fu-h">
          <h3 id="fu-h" className="card__title">Customer follow-ups</h3>
          <p className="muted">Create follow-up work for cases that needed action. Subtract never contacts customers: the assignee confirms contact themselves.</p>
          <div className="grid-2">
            <div className="field"><label htmlFor="fu-ob">Action</label>
              <select id="fu-ob" className="select" value={fuObligation} onChange={(e) => {setFuSubjects(new Set());setFuObligation(e.target.value);}}>
                <option value="">Choose…</option>
                {cfg.obligations.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select></div>
            <fieldset style={{ border: 0, padding: 0 }}><legend>Cases</legend>
              {(view.chosenReplay?.periods.find((p) => p.periodKey === trial.cycleKey)?.predictedByObligation[fuObligation] ?? []).map((id) => {
                const s = cfg.subjects.find((x) => x.id === id);
                return <label key={id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={fuSubjects.has(id)} onChange={(e) => setFuSubjects((cur) => { const n = new Set(cur); if (e.target.checked) n.add(id); else n.delete(id); return n; })} />{s ? `${s.label} (${s.key})` : id}</label>;
              })}
              {fuObligation && (view.chosenReplay?.periods.find((p) => p.periodKey === trial.cycleKey)?.predictedByObligation[fuObligation] ?? []).length === 0 ? <span className="muted">No cases found for this action in this cycle.</span> : null}
            </fieldset>
          </div>
          <button type="button" className="btn btn--sm section-gap" disabled={busy || !fuObligation || fuSubjects.size === 0} onClick={() => void doPreviewFollowUp()}>Preview follow-ups</button>
          <ul className="section-gap">{trial.actionIntents.filter((a) => a.kind === 'CREATE_FOLLOW_UP').map((a) => (
            <li key={a.actionId}>{a.summary} — {a.status === 'VERIFIED' ? `created (${a.externalIssueKey})${a.link?.required && !a.link.linked ? ', link missing' : ''}` : a.status.toLowerCase()}{a.errorMessage ? ` · ${a.errorMessage}` : ''}
              {a.status === 'VERIFIED' && a.assigneeId === me ? (
                <span style={{ marginLeft: 8 }}>
                  {!a.acknowledgedAt ? <button type="button" className="btn btn--sm" disabled={busy} onClick={async () => fail(await run('acknowledge', { actionId: a.actionId, markContacted: false }, 'Acknowledged.'))}>Acknowledge</button> : null}
                  {a.acknowledgedAt && !a.contactedAt ? <button type="button" className="btn btn--sm" disabled={busy} onClick={async () => fail(await run('acknowledge', { actionId: a.actionId, markContacted: true }, 'Contact confirmed.'))}>I contacted the customer</button> : null}
                </span>) : null}
              {a.status === 'UNCERTAIN' ? <button type="button" className="btn btn--sm" style={{ marginLeft: 8 }} disabled={busy} onClick={async () => fail(await run('reconcileAction', { actionId: a.actionId }, 'Checked Jira again.'))}>Check Jira</button> : null}</li>))}
          </ul>
        </section>
      ) : null}

      {trial && !terminal && (isCoord || isBackup) && (state === 'EVALUATING' || state === 'REVIEWING_OUTCOME' || state === 'RECOVERING') ? (
        <section className="card"><div className="row">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={async () => { fail(await run('closeTrial', { disposition: 'COMPLETED' }, 'Cycle closed. Authority ended; the next cycle needs a new approval.')); }}>Close the cycle</button>
          <button type="button" className="btn" onClick={() => go('trials')}>Record effort in Results</button>
        </div></section>
      ) : null}

      {preview ? (
        <Modal open title={previewKind === 'stage' ? 'Tasks that will be created in Jira' : 'Follow-ups that will be created in Jira'} onClose={() => setPreview(null)} testId="preview-modal"
          footer={<><button type="button" className="btn" onClick={() => setPreview(null)}>Cancel</button><button type="button" className="btn btn--primary" disabled={busy || preview.every((p) => p.alreadyExists)} data-testid="confirm-create-btn" onClick={async () => {
            if (!trial) return;
            const keys = preview.map((p) => p.effectKey);
            const r = previewKind === 'stage' ? await run('stageTrial', { planHash: trial.planHash, previewId, reviewedEffectKeys: keys }, 'Tasks created and checked in Jira.') : await run('commitActions', { planHash: trial.planHash, cycleKey: trial.cycleKey, effectKeys: keys, previewId, previewRevision: previewRev }, 'Follow-ups created.');
            if (r.ok) setPreview(null); else fail(r);
          }}>Create exactly these</button></>}>
          <ul>{preview.map((p) => (
            <li key={p.effectKey} style={{ marginBottom: 8 }}>
              <strong>{p.summary}</strong>{p.alreadyExists ? <span className="lozenge lozenge--warn" style={{ marginLeft: 6 }}>Already created: {p.existingIssueKey}</span> : null}
              <div className="muted">Project {p.projectKey} · assigned to {p.assigneeName ?? 'nobody'} · due {p.dueDate ?? '—'} · visible to {p.audience.join(', ')}</div>
              <div>{p.description}</div>
              {p.warnings.map((w) => <div key={w} className="muted">• {w}</div>)}
            </li>))}</ul>
        </Modal>
      ) : null}

      {restoreOpen ? (
        <Modal open title="Restore original work" subtitle="Choose which groups go back to their original work. Others keep their approved instruction." onClose={() => setRestoreOpen(false)} testId="restore-modal"
          footer={<><button type="button" className="btn" onClick={() => setRestoreOpen(false)}>Cancel</button><button type="button" className="btn btn--danger" disabled={busy || restoreReason.trim().length === 0} data-testid="restore-confirm-btn" onClick={async () => {
            const r = await run('restore', { scopes: restoreScopes.size === cfg.scopes.length ? undefined : [...restoreScopes], reason: restoreReason }, 'Original work restored for the selected groups.');
            if (r.ok) { setRestoreOpen(false); setRestoreReason(''); } else fail(r);
          }}>Restore {restoreScopes.size === 0 ? 'everything' : `${restoreScopes.size} group(s)`}</button></>}>
          <fieldset style={{ border: 0, padding: 0 }}><legend className="sr-only">Groups</legend>
            {cfg.scopes.map((s) => <label key={s.id} className="row" style={{ gap: 6 }}><input type="checkbox" checked={restoreScopes.has(s.id)} onChange={(e) => setRestoreScopes((cur) => { const n = new Set(cur); if (e.target.checked) n.add(s.id); else n.delete(s.id); return n; })} />{s.label} <span className="muted">({view.instructions[s.id]?.mode ?? 'FULL'} now)</span></label>)}
          </fieldset>
          <p className="muted">Leave all unticked to restore every group. A shared input that fails restores every group that relied on it.</p>
          <div className="field"><label htmlFor="rs-why">Why?</label><input id="rs-why" className="input" value={restoreReason} onChange={(e) => setRestoreReason(e.target.value)} /></div>
        </Modal>
      ) : null}
    </div>
  );
}
