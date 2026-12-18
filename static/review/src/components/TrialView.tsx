import { useState } from 'react';
import type { ActionPreviewItem, Role } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { Modal } from './Modal.js';
import {
  actorShortName,
  formatIsoShort,
  formatMinutes,
  formatTimeOnly,
  scopeLabel,
  stateLabel,
  stateTone,
  subjectLabel,
} from '../utils/format.js';

interface TrialViewProps {
  view: ReviewViewPayload;
  onProposeTrial: (cycleKey: string, startInParallel: boolean) => Promise<void>;
  onSignTrial: (role: Role, scope?: string) => Promise<void>;
  onPreviewStage: () => Promise<ActionPreviewItem[] | null>;
  onStageTrial: (effectKeys: string[]) => Promise<void>;
  onActivateTrial: () => Promise<void>;
  onAckInstruction: (scope: string, isResume?: boolean) => Promise<void>;
  onSubmitCheck: (input: { periodKey: string; scope: string; kind: 'ITEMS' | 'NONE' | 'CANNOT_VERIFY'; subjectIds: string[]; evidencePointer: string }) => Promise<void>;
  onEvaluateNow: () => Promise<void>;
  onPreviewFollowUps: (obligationId: string, subjectIds: string[]) => Promise<ActionPreviewItem[] | null>;
  onCommitFollowUps: (effectKeys: string[]) => Promise<void>;
  onAckAction: (actionId: string, markContacted?: boolean) => Promise<void>;
  onWithdraw: (role: Role, scope: string | undefined, reason: string) => Promise<void>;
  onRestore: (scopes: string[] | undefined, reason: string) => Promise<void>;
  onReconcile: (actionId: string) => Promise<void>;
  onCloseTrial: (disposition: 'COMPLETED' | 'RESTORED' | 'EXPIRED' | 'REJECTED') => Promise<void>;
  onSwitchSampleActor: (actorId: string) => void;
  busy: boolean;
}

const STEPPER_STATES = [
  'DRAFT',
  'PARALLEL',
  'AWAITING_APPROVAL',
  'STAGING',
  'ACTIVE',
  'EVALUATING',
  'REVIEWING_OUTCOME',
  'CLOSED',
] as const;

export function TrialView({
  view,
  onProposeTrial,
  onSignTrial,
  onPreviewStage,
  onStageTrial,
  onActivateTrial,
  onAckInstruction,
  onSubmitCheck,
  onEvaluateNow,
  onPreviewFollowUps,
  onCommitFollowUps,
  onAckAction,
  onWithdraw,
  onRestore,
  onReconcile,
  onCloseTrial,
  onSwitchSampleActor,
  busy,
}: TrialViewProps) {
  const { config, trial, state } = view;
  const defaultCycle = view.periods[view.periods.length - 1]?.localDate ?? view.now.slice(0, 10);
  const [cycleKey, setCycleKey] = useState(defaultCycle);
  const [startInParallel, setStartInParallel] = useState(false);

  const [previewItems, setPreviewItems] = useState<ActionPreviewItem[] | null>(null);
  const [previewKind, setPreviewKind] = useState<'stage' | 'followup'>('stage');

  // Targeted check response state
  const [checkScope, setCheckScope] = useState(
    trial
      ? Object.entries(trial.modeByScope).find(([, m]) => m === 'CHECK')?.[0] ?? config.scopes[0]?.id ?? ''
      : config.scopes.find((s) => s.id === 'west')?.id ?? config.scopes[0]?.id ?? '',
  );
  const [checkKind, setCheckKind] = useState<'ITEMS' | 'NONE' | 'CANNOT_VERIFY' | ''>('');
  const [checkSubjects, setCheckSubjects] = useState<string[]>([]);
  const [checkPointer, setCheckPointer] = useState('');

  // Follow-up selection derived from latest predicted moved/flagged cases (no hardcoded IDs)
  const [selectedFollowUps, setSelectedFollowUps] = useState<string[]>(() => {
    const periods = view.chosenReplay?.periods ?? view.naiveReplay.periods;
    const latest = periods[periods.length - 1];
    if (!latest) return [];
    const obId = config.obligations.find((o) => o.kind === 'CHANGED_IN_WINDOW')?.id ?? config.obligations[0]?.id;
    return obId ? [...(latest.predictedByObligation[obId] ?? [])] : [];
  });

  const isCoordinator = view.actorRoles.includes('COORDINATOR');
  const isBackup = view.actorRoles.includes('BACKUP');
  const isSample = view.environment === 'SAMPLE';
  const canStartNew = ['DRAFT', 'NEEDS_REVIEW', 'CLOSED', 'RESTORED', 'EXPIRED'].includes(state);

  const currentIdx = STEPPER_STATES.indexOf(state as (typeof STEPPER_STATES)[number]);

  const handleOpenStagePreview = async () => {
    const items = await onPreviewStage();
    if (items) {
      setPreviewKind('stage');
      setPreviewItems(items);
    }
  };

  const handleOpenFollowUpPreview = async () => {
    if (!trial) return;
    const obId = config.obligations.find((o) => o.kind === 'CHANGED_IN_WINDOW')?.id ?? config.obligations[0]?.id ?? 'moved';
    const items = await onPreviewFollowUps(obId, selectedFollowUps);
    if (items) {
      setPreviewKind('followup');
      setPreviewItems(items);
    }
  };

  const handleConfirmPreview = async () => {
    if (!previewItems) return;
    const keys = previewItems.map((i) => i.effectKey);
    if (previewKind === 'stage') await onStageTrial(keys);
    else await onCommitFollowUps(keys);
    setPreviewItems(null);
  };

  const allSigned = Boolean(trial && trial.signatures.length > 0 && trial.signatures.every((s) => s.signedAt && !s.withdrawnAt));
  const stagedActions = trial?.actionIntents.filter((a) => a.kind === 'STAGE_REVIEW_TASK' || a.kind === 'STAGE_CHECK_TASK') ?? [];
  const followUpActions = trial?.actionIntents.filter((a) => a.kind === 'CREATE_FOLLOW_UP') ?? [];
  const allStagedVerified = stagedActions.length > 0 && stagedActions.every((a) => a.status === 'VERIFIED');
  const scopeSubjects = config.subjects.filter((s) => s.scope === checkScope);
  const scopeOwnerId = config.scopes.find((s) => s.id === checkScope)?.ownerId;
  const isCheckRespondent = scopeOwnerId === view.actorId;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="card__header">
          <div>
            <h1 className="card__title">One-cycle trial</h1>
            <p className="card__subtitle">
              Authority applies to one cycle only and never silently renews. Every write shows a full preview before dispatch and is verified by read-back.
            </p>
          </div>
          <span className={`lozenge lozenge--${stateTone(state)}`} data-testid="trial-state-badge">
            {stateLabel(state)}
          </span>
        </div>

        <ol className="stepper" aria-label="Trial lifecycle states">
          {STEPPER_STATES.map((st, idx) => (
            <li
              key={st}
              className={`stepper__item ${st === state ? 'stepper__item--current' : currentIdx > idx ? 'stepper__item--done' : ''}`}
              aria-current={st === state ? 'step' : undefined}
            >
              {stateLabel(st)}
            </li>
          ))}
        </ol>

        {state === 'RECOVERING' || state === 'RESTORED' || state === 'EXPIRED' ? (
          <div className="callout callout--danger section-gap">
            <strong>{stateLabel(state)}:</strong> {trial?.recoveryReason ?? (state === 'EXPIRED' ? 'Cycle authority expired; original instructions apply immediately.' : 'Original work restored.')}
            {trial?.escalated && trial.escalationReason ? <div style={{ marginTop: 4 }}><strong>Escalation:</strong> {trial.escalationReason}</div> : null}
          </div>
        ) : null}

        {canStartNew ? (
          <div className="stack section-gap" style={{ padding: 14, background: 'var(--sub-bg-sunken)', borderRadius: 5, border: '1px solid var(--sub-border)' }}>
            <h2 className="card__title" style={{ fontSize: 14 }}>Propose a new one-cycle trial</h2>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="trial-cycle-key">Cycle date (YYYY-MM-DD)</label>
                <input id="trial-cycle-key" className="input num" value={cycleKey} onChange={(e) => setCycleKey(e.target.value)} disabled={busy} />
              </div>
              <div className="row" style={{ alignSelf: 'end', paddingBottom: 6 }}>
                <input
                  id="trial-parallel-chk"
                  type="checkbox"
                  checked={startInParallel}
                  onChange={(e) => setStartInParallel(e.target.checked)}
                />
                <label htmlFor="trial-parallel-chk">Start in parallel validation (nobody skips yet)</label>
              </div>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn btn--primary"
                disabled={!isCoordinator || busy || !view.planResult.chosenPlan || (!view.canApprove && !startInParallel)}
                onClick={() => onProposeTrial(cycleKey, startInParallel)}
                data-testid="propose-trial-btn"
              >
                Propose trial ({formatMinutes(view.planResult.chosenPlan?.recurringMinutes ?? null)})
              </button>
              {!view.canApprove && !startInParallel ? (
                <span className="muted">Resolve approval blocks in Repair first, or start in parallel validation to collect evidence.</span>
              ) : null}
              {!isCoordinator ? <span className="muted">Only the coordinator can propose a trial.</span> : null}
            </div>
          </div>
        ) : null}
      </section>

      {trial ? (
        <>
          <section className="card">
            <div className="card__header">
              <div>
                <h2 className="card__title">Versioned approvals • cycle {trial.cycleKey}</h2>
                <p className="card__subtitle">
                  Each role signs for exact plan hash <code className="mono">{trial.planHash.slice(0, 14)}…</code>. Changing the plan invalidates signatures.
                </p>
              </div>
              <div className="row">
                <span className="lozenge">
                  {trial.instructionsValid ? 'Skip authority active' : 'Skip authority withheld (original rules active)'}
                </span>
              </div>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Scope</th>
                    <th>Assigned person</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {trial.signatures.map((sig, i) => {
                    const isMe = sig.requiredActorId === view.actorId;
                    return (
                      <tr key={i}>
                        <td><strong>{sig.role}</strong></td>
                        <td>{sig.scope ? scopeLabel(config.scopes, sig.scope) : 'All'}</td>
                        <td>{actorShortName(config.participants, sig.requiredActorId)}</td>
                        <td>
                          {sig.withdrawnAt ? (
                            <span className="lozenge lozenge--danger">Withdrawn</span>
                          ) : sig.signedAt ? (
                            <span className="lozenge lozenge--success">Signed</span>
                          ) : (
                            <span className="lozenge lozenge--warn">Pending</span>
                          )}
                        </td>
                        <td>
                          {state === 'AWAITING_APPROVAL' && !sig.signedAt ? (
                            isMe ? (
                              <button
                                type="button"
                                className="btn btn--sm btn--primary"
                                onClick={() => onSignTrial(sig.role, sig.scope)}
                                disabled={busy}
                                data-testid={`sign-btn-${sig.role}-${sig.scope ?? 'all'}`}
                              >
                                Sign
                              </button>
                            ) : isSample ? (
                              <button
                                type="button"
                                className="btn btn--sm"
                                onClick={() => onSwitchSampleActor(sig.requiredActorId)}
                                data-testid={`switch-to-${sig.requiredActorId}`}
                              >
                                Switch to sign
                              </button>
                            ) : (
                              <span className="muted">Waiting for assignee</span>
                            )
                          ) : sig.signedAt && !sig.withdrawnAt && isMe && ['AWAITING_APPROVAL', 'ACTIVE', 'STAGING'].includes(state) ? (
                            <button
                              type="button"
                              className="btn btn--sm btn--danger"
                              onClick={() => onWithdraw(sig.role, sig.scope, 'Withdrawn from trial view')}
                              disabled={busy}
                            >
                              Withdraw
                            </button>
                          ) : (
                            <span className="muted">{sig.signedAt ? formatIsoShort(sig.signedAt) : '—'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="row section-gap">
              {(state === 'AWAITING_APPROVAL' || state === 'STAGING') && (
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!isCoordinator || !allSigned || busy}
                  onClick={handleOpenStagePreview}
                  data-testid="preview-stage-btn"
                >
                  Preview &amp; stage replacement tasks
                </button>
              )}
              {state === 'STAGING' && (
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={!isCoordinator || !allStagedVerified || busy}
                  onClick={onActivateTrial}
                  data-testid="activate-trial-btn"
                >
                  Activate trial (grant skip authority)
                </button>
              )}
              {state === 'ACTIVE' && (isCoordinator || isBackup) && (
                <button type="button" className="btn btn--primary" onClick={onEvaluateNow} disabled={busy} data-testid="evaluate-now-btn">
                  Move to evaluation
                </button>
              )}
              {!['CLOSED', 'RESTORED', 'EXPIRED'].includes(state) && (isCoordinator || isBackup) && (
                <>
                  {config.scopes.some((s) => s.id === 'west') ? (
                    <button
                      type="button"
                      className="btn btn--danger"
                      onClick={() => onRestore(['west'], 'Restored West pack only while keeping other scopes intact')}
                      disabled={busy}
                      data-testid="restore-west-btn"
                    >
                      Restore West only
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn--danger"
                    onClick={() => onRestore(undefined, 'Coordinator restored full original routine')}
                    disabled={busy}
                    data-testid="restore-all-btn"
                  >
                    Restore original work
                  </button>
                </>
              )}
              {['REVIEWING_OUTCOME', 'EVALUATING', 'RECOVERING'].includes(state) && isCoordinator && (
                <button type="button" className="btn" onClick={() => onCloseTrial('COMPLETED')} disabled={busy} data-testid="close-trial-btn">
                  Close cycle (no renewal)
                </button>
              )}
            </div>
          </section>

          {stagedActions.length > 0 ? (
            <section className="card">
              <h2 className="card__title">Staged replacement tasks</h2>
              <p className="card__subtitle">
                Created with deterministic opaque correlation markers and verified by read-back before skip authority opens.
              </p>
              <div className="table-wrap section-gap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Task</th>
                      <th>Key</th>
                      <th>Assignee</th>
                      <th>Marker</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stagedActions.map((a) => (
                      <tr key={a.actionId}>
                        <td><strong>{a.summary}</strong></td>
                        <td className="mono">{a.externalIssueKey ?? 'Pending'}</td>
                        <td>{actorShortName(config.participants, a.assigneeId)}</td>
                        <td className="mono">{a.correlationMarker}</td>
                        <td>
                          <span className={`lozenge ${a.status === 'VERIFIED' ? 'lozenge--success' : a.status === 'UNCERTAIN' ? 'lozenge--danger' : 'lozenge--warn'}`}>
                            {a.status}
                          </span>
                        </td>
                        <td>
                          {a.status === 'UNCERTAIN' ? (
                            <button type="button" className="btn btn--sm" onClick={() => onReconcile(a.actionId)} disabled={busy}>
                              Reconcile
                            </button>
                          ) : (
                            <span className="muted">Verified</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className="card" data-testid="targeted-check-card">
            <h2 className="card__title">Targeted check response form</h2>
            <p className="card__subtitle">
              Scoped to one cycle, scope, and authorized respondent. Private account notes stay private — submit only permitted case references.
            </p>

            <div className="grid-2 section-gap">
              <div className="field">
                <label htmlFor="chk-scope">Scope</label>
                <select id="chk-scope" className="select" value={checkScope} onChange={(e) => { setCheckScope(e.target.value); setCheckSubjects([]); }}>
                  {config.scopes.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="chk-pointer">Evidence pointer (optional, no private notes)</label>
                <input id="chk-pointer" className="input" placeholder="e.g. Account log checked 12:30 UTC" value={checkPointer} onChange={(e) => setCheckPointer(e.target.value)} />
              </div>
            </div>

            {!isCheckRespondent && isSample && scopeOwnerId ? (
              <div className="callout callout--info section-gap">
                Only {actorShortName(config.participants, scopeOwnerId)} may submit this scoped reply.{' '}
                <button type="button" className="btn btn--sm" style={{ marginLeft: 8 }} onClick={() => onSwitchSampleActor(scopeOwnerId)} data-testid="switch-to-respondent-btn">
                  Switch to {actorShortName(config.participants, scopeOwnerId).split(' (')[0]}
                </button>
              </div>
            ) : null}

            <div className="btn-group section-gap" role="radiogroup" aria-label="Explicit check response">
              {(
                [
                  ['ITEMS', 'List changes'],
                  ['NONE', 'Confirm none'],
                  ['CANNOT_VERIFY', 'I can’t verify'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={checkKind === k}
                  className={`btn btn--sm ${checkKind === k ? 'btn--active' : ''}`}
                  onClick={() => setCheckKind(k)}
                  data-testid={`check-kind-${k}`}
                >
                  {label}
                </button>
              ))}
            </div>

            {checkKind === 'ITEMS' ? (
              <fieldset style={{ border: '1px solid var(--sub-border)', borderRadius: 4, padding: 10, marginTop: 10 }}>
                <legend className="muted">Permitted references in {scopeLabel(config.scopes, checkScope)}</legend>
                {scopeSubjects.map((s) => (
                  <label key={s.id} className="row" style={{ gap: 6, marginTop: 4 }}>
                    <input
                      type="checkbox"
                      checked={checkSubjects.includes(s.id)}
                      onChange={(e) =>
                        setCheckSubjects((prev) =>
                          e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id),
                        )
                      }
                    />
                    <span>{s.label} ({s.permittedReference})</span>
                  </label>
                ))}
              </fieldset>
            ) : null}

            <div className="row section-gap">
              <button
                type="button"
                className="btn btn--primary"
                disabled={!checkKind || (checkKind === 'ITEMS' && checkSubjects.length === 0) || !isCheckRespondent || busy}
                onClick={() => {
                  if (!checkKind) return;
                  void onSubmitCheck({
                    periodKey: trial.cycleKey,
                    scope: checkScope,
                    kind: checkKind,
                    subjectIds: checkSubjects,
                    evidencePointer: checkPointer,
                  });
                }}
                data-testid="submit-check-btn"
              >
                Submit scoped reply
              </button>
              {trial.instructionAcks.some((a) => a.actorId === view.actorId) ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const myAck = trial.instructionAcks.find((a) => a.actorId === view.actorId);
                    if (myAck?.scope) void onAckInstruction(myAck.scope, state === 'RECOVERING');
                  }}
                  disabled={busy}
                >
                  {state === 'RECOVERING' ? 'Acknowledge resuming original pack' : 'Acknowledge cycle instruction'}
                </button>
              ) : null}
            </div>
          </section>

          {['EVALUATING', 'REVIEWING_OUTCOME', 'ACTIVE'].includes(state) ? (
            <section className="card">
              <h2 className="card__title">Customer follow-ups &amp; acknowledgments</h2>
              <p className="card__subtitle">
                The final business action is an assigned, acknowledged follow-up. Actual customer contact always requires separate human confirmation.
              </p>

              <fieldset style={{ border: '1px solid var(--sub-border)', borderRadius: 4, padding: 10, marginTop: 10 }}>
                <legend className="muted">Select verified cases for follow-up</legend>
                {config.subjects.map((s) => (
                  <label key={s.id} className="row" style={{ gap: 6, marginTop: 4 }}>
                    <input
                      type="checkbox"
                      checked={selectedFollowUps.includes(s.id)}
                      onChange={(e) =>
                        setSelectedFollowUps((prev) =>
                          e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id),
                        )
                      }
                    />
                    <span>{s.label} ({s.key}) — {scopeLabel(config.scopes, s.scope)}</span>
                  </label>
                ))}
              </fieldset>

              <div className="row section-gap">
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={selectedFollowUps.length === 0 || busy}
                  onClick={handleOpenFollowUpPreview}
                  data-testid="preview-followup-btn"
                >
                  Preview &amp; create follow-up work
                </button>
              </div>

              {followUpActions.length > 0 ? (
                <div className="table-wrap section-gap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Case</th>
                        <th>Task key</th>
                        <th>Assignee</th>
                        <th>Acknowledged</th>
                        <th>Human contact</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {followUpActions.map((a) => (
                        <tr key={a.actionId}>
                          <td><strong>{a.subjectId ? subjectLabel(config.subjects, a.subjectId) : a.summary}</strong></td>
                          <td className="mono">{a.externalIssueKey ?? '—'}</td>
                          <td>{actorShortName(config.participants, a.assigneeId)}</td>
                          <td>{a.acknowledgedAt ? <span className="lozenge lozenge--success">Yes</span> : <span className="lozenge lozenge--warn">Pending</span>}</td>
                          <td>{a.contactedAt ? <span className="lozenge lozenge--success">Confirmed</span> : <span className="muted">Not confirmed</span>}</td>
                          <td>
                            <div className="btn-group">
                              {!a.acknowledgedAt ? (
                                <button type="button" className="btn btn--sm" onClick={() => onAckAction(a.actionId, false)} disabled={busy}>
                                  Acknowledge
                                </button>
                              ) : null}
                              {!a.contactedAt ? (
                                <button type="button" className="btn btn--sm" onClick={() => onAckAction(a.actionId, true)} disabled={busy}>
                                  Confirm contact
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}

      <Modal
        open={previewItems !== null}
        title={previewKind === 'stage' ? 'Preview staged replacement tasks' : 'Preview follow-up tasks'}
        subtitle={
          view.environment === 'SAMPLE'
            ? 'Sample simulation: these tasks are stored in your isolated browser workspace and cannot reach Jira.'
            : 'Authorized live Jira write: review every task, assignee, project, audience, and due date before confirming.'
        }
        onClose={() => setPreviewItems(null)}
        testId="write-preview-modal"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setPreviewItems(null)}>Cancel</button>
            <button type="button" className="btn btn--primary" onClick={handleConfirmPreview} disabled={busy} data-testid="confirm-write-btn">
              Confirm &amp; create ({previewItems?.length ?? 0})
            </button>
          </>
        }
      >
        <div className="stack">
          {previewItems?.map((it) => (
            <div key={it.effectKey} className="card" style={{ background: 'var(--sub-bg-sunken)' }}>
              <div className="row row--between">
                <strong>{it.summary}</strong>
                {it.alreadyExists ? <span className="lozenge lozenge--success">Already exists ({it.existingIssueKey})</span> : <span className="lozenge lozenge--brand">{it.kind}</span>}
              </div>
              <div className="muted" style={{ marginTop: 4 }}>
                Project: <strong>{it.projectKey}</strong> • Assignee: <strong>{it.assigneeName ?? 'Unassigned'}</strong> • Due: <strong>{it.dueDate ?? '—'}</strong> • Disclosure: <strong>{it.disclosureLevel}</strong>
              </div>
              <div className="mono muted" style={{ marginTop: 2 }}>Marker: {it.correlationMarker}</div>
              <p style={{ margin: '6px 0 0', fontSize: 12 }}>{it.description}</p>
              {it.warnings.map((w, i) => (
                <div key={i} className="muted" style={{ marginTop: 4 }}>Note: {w}</div>
              ))}
            </div>
          ))}
        </div>
      </Modal>

      {trial ? (
        <p className="muted">
          Cycle expiry: <strong className="num">{formatIsoShort(trial.expiresAt)}</strong> • Latest fallback start:{' '}
          <strong className="num">{formatTimeOnly(trial.latestFallbackStart)}</strong>. At expiry, authority defaults immediately to the original work.
        </p>
      ) : null}
    </div>
  );
}
