import { useState } from 'react';
import type { WhatIfOverride } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import type { RovoExplainGapOutput, RovoPriceRequestOutput } from '../../../../src/application/rovo.js';
import { callCommand, openRovoAssistant } from '../bridge.js';
import { actorShortName, formatDelta, formatMinutes, formatTimeOnly, scopeLabel } from '../utils/format.js';

interface RepairViewProps {
  view: ReviewViewPayload;
  overrides: WhatIfOverride;
  onChangeOverrides: (next: WhatIfOverride) => void;
  onResetOverrides: () => void;
  onSaveOverrides: () => Promise<void>;
  onConfirmUse: (input: { routeId: string; decision: 'APPROVE_ROUTE' | 'REJECT_ROUTE' }) => Promise<void>;
  onGoToTrial: () => void;
  busy: boolean;
}

export function RepairView({
  view,
  overrides,
  onChangeOverrides,
  onResetOverrides,
  onSaveOverrides,
  onConfirmUse,
  onGoToTrial,
  busy,
}: RepairViewProps) {
  const { config, planResult, recoveryDecision, questions } = view;
  const chosen = planResult.chosenPlan;
  const baseline = planResult.baselinePlan;
  const isCommercial = config.domain === 'COMMERCIAL';
  const [rovoPrice, setRovoPrice] = useState<RovoPriceRequestOutput | null>(null);
  const [rovoGap, setRovoGap] = useState<RovoExplainGapOutput | null>(null);
  const [rovoStatus, setRovoStatus] = useState<string | null>(null);
  const [rovoBusy, setRovoBusy] = useState(false);

  const historyStep = config.steps.find((s) => s.id === 'step-delivery-history');
  const westCheckStep = config.steps.find((s) => s.id === 'step-check-west');
  const westJiraReq = config.requirements.find((r) => r.id === 'req-jira-date-deliverable-west');
  const financeReqs = config.requirements.filter((r) => r.recipientRole === 'FINANCE');
  const hrDeliveryRoute = config.routes.find((r) => r.id === 'hr-route-delivery-confirmation-b');

  const hasUnsavedWhatIf =
    Object.keys(overrides.sourceOrigins).length > 0 ||
    Object.keys(overrides.stepMinutes).length > 0 ||
    Object.keys(overrides.stepAvailable).length > 0 ||
    Object.keys(overrides.requirementActive).length > 0 ||
    Object.keys(overrides.requirementCadence).length > 0 ||
    overrides.forceClose === true ||
    Object.keys(overrides.routeConfirmed).length > 0;

  const isFinanceEveryFriday = financeReqs.some(
    (r) => (overrides.requirementCadence[r.id] ?? r.cadence) === 'WEEKLY',
  );

  const handleToggleFinanceEveryFriday = () => {
    const nextCad = isFinanceEveryFriday ? 'MONTHLY_CLOSE' : 'WEEKLY';
    const nextMap = { ...overrides.requirementCadence };
    for (const r of financeReqs) nextMap[r.id] = nextCad;
    onChangeOverrides({ ...overrides, requirementCadence: nextMap });
  };

  const handleRovoPrice = async () => {
    setRovoBusy(true);
    setRovoStatus(null);
    const res = await callCommand<RovoPriceRequestOutput>('rovoPriceRequest', {
      reviewId: view.reviewId,
      cadence: 'WEEKLY',
      startDate:
        isCommercial && view.environment === 'SAMPLE'
          ? '2026-11-06'
          : view.periods[view.periods.length - 1]?.localDate ?? view.now.slice(0, 10),
      sampleActorId: view.actorId,
    });
    if (res.ok) setRovoPrice(res.data);
    else setRovoStatus(res.error.message);
    setRovoBusy(false);
  };

  const handleRovoOpen = async () => {
    const firstQ = questions[0]?.prompt ?? `Review ${config.title} and explain the highest-value assumption.`;
    const res = await openRovoAssistant(firstQ);
    if (!res.opened) setRovoStatus(res.reason ?? 'Rovo unavailable.');
    else setRovoStatus('Opened SUBTRACT Reviewer in the Rovo sidebar.');
  };

  const handleRovoExplainFirstGap = async () => {
    setRovoBusy(true);
    const firstGap =
      planResult.bestRejectedShortcut?.coverage.uncoveredRequirements[0] ??
      planResult.chosenPlan?.coverage.uncoveredRequirements[0];
    if (!firstGap) {
      setRovoStatus('No coverage gap to explain in the current plan.');
      setRovoBusy(false);
      return;
    }
    const freezeRes = await callCommand<{ frozenRunId?: string }>('rehearse', {
      reviewId: view.reviewId,
      mode: view.environment,
      freezeRun: true,
      sampleActorId: view.actorId,
    });
    const runId = freezeRes.ok ? freezeRes.data.frozenRunId : undefined;
    if (!runId) {
      setRovoStatus('Could not freeze a run for explanation.');
      setRovoBusy(false);
      return;
    }
    const res = await callCommand<RovoExplainGapOutput>('rovoExplainGap', {
      reviewId: view.reviewId,
      runId,
      gapId: firstGap.gapId,
      sampleActorId: view.actorId,
    });
    if (res.ok) setRovoGap(res.data);
    else setRovoStatus(res.error.message);
    setRovoBusy(false);
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="card__header">
          <div>
            <span className={`lozenge ${chosen && !planResult.hypothetical ? 'lozenge--success' : 'lozenge--danger'}`}>
              {planResult.proofStatus} • {planResult.methodUsed} ({planResult.totalCombinations} combinations)
            </span>
            <h1 className="hero-metric" data-testid="repair-hero-minutes">
              {chosen ? formatMinutes(chosen.recurringMinutes) : 'No feasible plan'}
              {chosen ? (
                <span style={{ fontSize: 16, fontWeight: 500, color: 'var(--sub-success-text)', marginLeft: 10 }}>
                  ({formatDelta(chosen.recurringMinutes - baseline.recurringMinutes)} vs {formatMinutes(baseline.recurringMinutes)})
                </span>
              ) : null}
            </h1>
            <p className="card__subtitle">
              {chosen
                ? `${chosen.contributorsInterrupted} distinct contributor(s) interrupted • ${chosen.changesFromBaseline} change(s) from baseline • plan key: ${chosen.planKey}`
                : 'Existing process remains in force because no valid replacement satisfies all active obligations.'}
            </p>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn--primary"
              onClick={onGoToTrial}
              disabled={!view.canApprove || busy}
              data-testid="repair-approve-btn"
            >
              Proceed to trial approval
            </button>
          </div>
        </div>

        {!view.canApprove ? (
          <div className="callout callout--warn section-gap" role="status" data-testid="approval-blocked-banner">
            <strong>Approval disabled — existing process remains in force:</strong>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {view.approvalBlockReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {chosen ? (
          <div className="stack section-gap">
            <h2 className="card__title" style={{ fontSize: 14 }}>Plain-language instructions by role</h2>
            {config.scopes.map((s) => {
              const mode = chosen.modeByScope[s.id] ?? 'FULL';
              const ownerName = actorShortName(config.participants, s.ownerId);
              const checkStep = config.steps.find((st) => st.scope === s.id && st.kind === 'CHECK');
              const fullStep = config.steps.find((st) => st.scope === s.id && st.kind === 'PREP');
              return (
                <div key={s.id} className="toggle-row" style={{ flexDirection: 'column', alignItems: 'stretch' }} data-testid={`role-instr-${s.id}`}>
                  <div className="row row--between">
                    <strong>{ownerName} • {s.label}</strong>
                    <span className={`lozenge ${mode === 'SKIP' ? 'lozenge--success' : mode === 'CHECK' ? 'lozenge--brand' : 'lozenge--warn'}`}>
                      {mode === 'SKIP' ? 'Skip pack (0 min)' : mode === 'CHECK' ? `Focused check (${checkStep?.minutes ?? 15} min)` : `Full pack (${fullStep?.minutes ?? 60} min)`}
                    </span>
                  </div>
                  {mode === 'SKIP' ? (
                    <span className="muted">Skip the full {s.label} pack this cycle once the trial is active. Your Jira updates are independent and covered by the shared review.</span>
                  ) : mode === 'CHECK' && checkStep?.instructionTemplate ? (
                    <blockquote className="quote-box" style={{ margin: '4px 0 0' }}>
                      {checkStep.instructionTemplate}
                    </blockquote>
                  ) : (
                    <span className="muted">{fullStep?.instructionTemplate ?? `Prepare the full ${s.label} pack before cutoff.`}</span>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
      </section>

      <section className="card">
        <div className="card__header">
          <div>
            <h2 className="card__title">What-if assumptions & pricing explorer</h2>
            <p className="card__subtitle">
              Test extra dependencies, effort estimates, availability, close detail, or wording changes. What-if edits stay a preview until saved.
            </p>
          </div>
          {hasUnsavedWhatIf ? (
            <div className="row">
              <button type="button" className="btn btn--sm" onClick={onResetOverrides} disabled={busy}>
                Reset what-if
              </button>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                onClick={onSaveOverrides}
                disabled={!view.actorRoles.includes('COORDINATOR') || busy}
                data-testid="save-whatif-btn"
              >
                Save as version {config.version + 1}
              </button>
            </div>
          ) : null}
        </div>

        <div className="grid-2">
          {isCommercial ? (
            <>
              <div className="toggle-row">
                <div>
                  <strong>Calendar mode: Monthly close</strong>
                  <div className="muted">Require all 5 full packs for Finance (G05: 310 min)</div>
                </div>
                <button
                  type="button"
                  className={`btn btn--sm ${overrides.forceClose ? 'btn--active' : ''}`}
                  aria-pressed={Boolean(overrides.forceClose)}
                  onClick={() => onChangeOverrides({ ...overrides, forceClose: !overrides.forceClose })}
                  data-testid="whatif-close"
                >
                  {overrides.forceClose ? 'Close Friday' : 'Ordinary Friday'}
                </button>
              </div>

              <div className="toggle-row">
                <div>
                  <strong>North &amp; East also dependent</strong>
                  <div className="muted">Tests G08: 5 checks + snapshot (85 min) beats history + 3 checks (90 min)</div>
                </div>
                <button
                  type="button"
                  className={`btn btn--sm ${overrides.sourceOrigins['rule-promised-north'] === 'REQUIRES_STEP' && overrides.sourceOrigins['rule-promised-east'] === 'REQUIRES_STEP' ? 'btn--active' : ''}`}
                  onClick={() => {
                    const active =
                      overrides.sourceOrigins['rule-promised-north'] === 'REQUIRES_STEP' &&
                      overrides.sourceOrigins['rule-promised-east'] === 'REQUIRES_STEP';
                    const next = { ...overrides.sourceOrigins };
                    if (active) {
                      delete next['rule-promised-north'];
                      delete next['rule-promised-east'];
                    } else {
                      next['rule-promised-north'] = 'REQUIRES_STEP';
                      next['rule-promised-east'] = 'REQUIRES_STEP';
                    }
                    onChangeOverrides({ ...overrides, sourceOrigins: next });
                  }}
                  data-testid="whatif-g08"
                >
                  {overrides.sourceOrigins['rule-promised-north'] === 'REQUIRES_STEP' ? 'On (3 dep)' : 'Off (1 dep)'}
                </button>
              </div>

              <div className="toggle-row">
                <div>
                  <strong>West short check available</strong>
                  <div className="muted">Tests G06: unavailable → 105 min (full West + history)</div>
                </div>
                <button
                  type="button"
                  className={`btn btn--sm ${overrides.stepAvailable['step-check-west'] === false ? 'btn--danger' : 'btn--active'}`}
                  onClick={() => {
                    const next = { ...overrides.stepAvailable };
                    const cur = next['step-check-west'] ?? (westCheckStep?.available ?? true);
                    next['step-check-west'] = !cur;
                    onChangeOverrides({ ...overrides, stepAvailable: next });
                  }}
                  data-testid="whatif-west-avail"
                >
                  {(overrides.stepAvailable['step-check-west'] ?? westCheckStep?.available ?? true) ? 'Available' : 'Unavailable'}
                </button>
              </div>

              <div className="toggle-row">
                <div>
                  <strong>West Jira date is a required deliverable</strong>
                  <div className="muted">Tests G15: downstream scheduling needs the Jira field itself (105 min)</div>
                </div>
                <button
                  type="button"
                  className={`btn btn--sm ${(overrides.requirementActive['req-jira-date-deliverable-west'] ?? westJiraReq?.active) ? 'btn--active' : ''}`}
                  onClick={() => {
                    const cur = overrides.requirementActive['req-jira-date-deliverable-west'] ?? westJiraReq?.active ?? false;
                    onChangeOverrides({
                      ...overrides,
                      requirementActive: { ...overrides.requirementActive, 'req-jira-date-deliverable-west': !cur },
                    });
                  }}
                  data-testid="whatif-g15"
                >
                  {(overrides.requirementActive['req-jira-date-deliverable-west'] ?? westJiraReq?.active) ? 'Required' : 'Report only'}
                </button>
              </div>

              <div className="toggle-row">
                <div>
                  <strong>Finance cadence wording: “every Friday”</strong>
                  <div className="muted">Adds 750 min (12 h 30 min) across 4 Fridays vs close-only</div>
                </div>
                <button
                  type="button"
                  className={`btn btn--sm ${isFinanceEveryFriday ? 'btn--active' : ''}`}
                  onClick={handleToggleFinanceEveryFriday}
                  data-testid="whatif-every-friday"
                >
                  {isFinanceEveryFriday ? 'Every Friday' : 'Monthly close'}
                </button>
              </div>

              <div className="field">
                <label htmlFor="whatif-history-min">
                  Shared history review effort (min) — default {historyStep?.minutes ?? 45} (try 10 for G09)
                </label>
                <input
                  id="whatif-history-min"
                  type="number"
                  min={0}
                  max={600}
                  className="input num"
                  value={overrides.stepMinutes['step-delivery-history'] ?? historyStep?.minutes ?? 45}
                  onChange={(e) => {
                    const val = Math.max(0, Number(e.target.value) || 0);
                    onChangeOverrides({
                      ...overrides,
                      stepMinutes: { ...overrides.stepMinutes, 'step-delivery-history': val },
                    });
                  }}
                  data-testid="whatif-history-input"
                />
              </div>
            </>
          ) : hrDeliveryRoute ? (
            <div className="toggle-row">
              <div>
                <strong>Owner-approved independent delivery confirmation</strong>
                <div className="muted">
                  Only Hire B’s direct acknowledgment request disappears. The mandatory equipment sign-off remains binding.
                </div>
              </div>
              <div className="row">
                <button
                  type="button"
                  className={`btn btn--sm ${hrDeliveryRoute.confirmed ? 'btn--active' : ''}`}
                  onClick={() =>
                    onConfirmUse({
                      routeId: hrDeliveryRoute.id,
                      decision: hrDeliveryRoute.confirmed ? 'REJECT_ROUTE' : 'APPROVE_ROUTE',
                    })
                  }
                  disabled={busy}
                  data-testid="hr-approve-delivery-btn"
                >
                  {hrDeliveryRoute.confirmed ? 'Approved (click to revoke)' : 'Approve alternative'}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <p className="muted section-gap">
          4-period calendar total under current preview:{' '}
          <strong className="num">{formatMinutes(view.calendarPricing.proposedTotalMinutes)}</strong>
          {' '}(vs original {formatMinutes(view.calendarPricing.strategies.find((s) => s.strategyId === 'original')?.totalMinutes)}).
        </p>
      </section>

      {recoveryDecision ? (
        <section className="card">
          <div className="card__header">
            <div>
              <h2 className="card__title">Recovery &amp; fallback schedule (elapsed time)</h2>
              <p className="card__subtitle">
                Computed backward from delivery deadline {formatTimeOnly(recoveryDecision.deliveryDeadline)}, including dependencies and {config.recoveryPolicy.bufferMinutes}-min buffer.
              </p>
            </div>
            <span className={`lozenge ${recoveryDecision.canRecover ? 'lozenge--success' : 'lozenge--danger'}`}>
              {recoveryDecision.status}
            </span>
          </div>
          <div className="grid-4">
            <div className="kpi">
              <div className="kpi__label">Staffed check gate</div>
              <div className="kpi__value num">{formatTimeOnly(recoveryDecision.checkGateAt)}</div>
            </div>
            <div className="kpi">
              <div className="kpi__label">Latest fallback start</div>
              <div className="kpi__value num" data-testid="latest-fallback-start">{formatTimeOnly(recoveryDecision.latestFallbackStart)}</div>
            </div>
            <div className="kpi">
              <div className="kpi__label">Critical path</div>
              <div className="kpi__value num">{formatMinutes(recoveryDecision.totalCriticalPathMinutes)}</div>
            </div>
            <div className="kpi">
              <div className="kpi__label">Backup owner</div>
              <div className="kpi__value" style={{ fontSize: 15 }}>
                {actorShortName(config.participants, config.recoveryPolicy.backupOwnerId ?? config.coordinatorId).split(' (')[0]}
              </div>
            </div>
          </div>
          <p className="muted section-gap">{recoveryDecision.manualFallbackInstruction}</p>
        </section>
      ) : null}

      {questions.length > 0 ? (
        <section className="card">
          <h2 className="card__title">Highest-value unresolved questions</h2>
          <p className="card__subtitle">
            Ordered by whether the answer changes required actions, then by effort difference. Mandatory confirmations are never suppressed on ties.
          </p>
          <div className="stack section-gap">
            {questions.map((q) => (
              <div key={q.questionId} className="callout callout--warn">
                <div className="row row--between">
                  <strong>{scopeLabel(config.scopes, q.scope)} • {q.kind}</strong>
                  <span className="lozenge lozenge--warn">
                    {q.changesRequiredAction ? 'Changes actions' : 'Cost tie'} • Δ {formatMinutes(q.effortDeltaMinutes)}
                  </span>
                </div>
                <p style={{ margin: '6px 0 0' }}>{q.prompt}</p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="card" data-testid="rovo-panel">
        <div className="card__header">
          <div>
            <h2 className="card__title">SUBTRACT Reviewer (Rovo &amp; MCP read-only tools)</h2>
            <p className="card__subtitle">
              Uses the exact same authorized application services as the UI. Read-only: confirmations must always be recorded explicitly by owners.
            </p>
          </div>
          <div className="row">
            <button type="button" className="btn btn--sm" onClick={handleRovoOpen} disabled={!view.capabilities.rovoEnabled || rovoBusy}>
              Open Rovo sidebar
            </button>
            <button type="button" className="btn btn--sm" onClick={handleRovoPrice} disabled={rovoBusy} data-testid="rovo-price-btn">
              Run price_request
            </button>
            <button type="button" className="btn btn--sm" onClick={handleRovoExplainFirstGap} disabled={rovoBusy}>
              Run explain_gap
            </button>
          </div>
        </div>
        {!view.capabilities.rovoEnabled ? (
          <div className="callout callout--info" data-testid="rovo-disabled-banner">
            Rovo is disabled in this environment. Manual review and deterministic clarification templates remain fully usable.
          </div>
        ) : null}
        {rovoStatus ? <div className="muted" style={{ marginTop: 6 }}>{rovoStatus}</div> : null}
        {rovoPrice ? (
          <div className="callout callout--info section-gap" data-testid="rovo-price-output">
            <strong>price_request ({rovoPrice.cadence}, 4 cycles from {rovoPrice.startDate}):</strong>{' '}
            Base {formatMinutes(rovoPrice.baseTotalMinutes)} → Proposed {formatMinutes(rovoPrice.proposedTotalMinutes)} (
            {formatDelta(rovoPrice.deltaTotalMinutes)}). {rovoPrice.notice}
          </div>
        ) : null}
        {rovoGap ? (
          <div className="callout callout--warn section-gap">
            <strong>explain_gap ({rovoGap.requirementLabel}):</strong> {rovoGap.clarificationText ?? rovoGap.clarification_text}
            <div className="muted" style={{ marginTop: 4 }}>{rovoGap.notice}</div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
