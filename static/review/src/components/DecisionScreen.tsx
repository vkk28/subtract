import { useMemo, useRef, useState } from 'react';
import type { CandidatePlan, PeriodPrediction } from '@subtract/engine';
import type { SourceOrigin } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { formatDelta, formatIsoShort, formatMinutes, stateLabel } from '../utils/format.js';
import { useActions } from './actions.js';
import { DecisionRecordModal } from './DecisionRecordView.js';
import { Modal } from './Modal.js';

type PlanKey = 'current' | 'cheapest' | 'smallest';
type EpistemicBadge = 'OBSERVED_EVENT' | 'OWNER_ASSERTION' | 'ASSUMPTION' | 'MISSING_FACT' | 'INDEPENDENTLY_SCORED';

const EPISTEMIC_META: Record<EpistemicBadge, { label: string; cls: string }> = {
  OBSERVED_EVENT: { label: 'Observed event', cls: 'badge-epistemic badge-epistemic--observed' },
  OWNER_ASSERTION: { label: 'Owner assertion', cls: 'badge-epistemic badge-epistemic--assertion' },
  ASSUMPTION: { label: 'Assumption', cls: 'badge-epistemic badge-epistemic--assumption' },
  MISSING_FACT: { label: 'Missing fact', cls: 'badge-epistemic badge-epistemic--missing' },
  INDEPENDENTLY_SCORED: { label: 'Independently scored', cls: 'badge-epistemic badge-epistemic--scored' },
};

function summarizeModes(view: ReviewViewPayload, modeByScope: Record<string, 'FULL' | 'CHECK' | 'SKIP'>, deliveryOptionId?: string): string {
  const cfg = view.config;
  const delivery = cfg.choiceGroups.find((g) => g.kind === 'DELIVERY');
  const del = deliveryOptionId ? delivery?.options.find((o) => o.id === deliveryOptionId) : delivery?.options[0];
  const label = (id: string) => cfg.scopes.find((s) => s.id === id)?.label ?? id;
  const entries = Object.entries(modeByScope);
  const checks = entries.filter(([, m]) => m === 'CHECK').map(([s]) => label(s));
  const fulls = entries.filter(([, m]) => m === 'FULL').map(([s]) => label(s));
  const total = entries.length;
  const parts: string[] = [];
  if (fulls.length === total && total > 0 && (!del || del.isOriginalOutput)) return `All ${total} packs`;
  if (del && !del.isOriginalOutput) parts.push(del.label.replace(/^Shared /, '').replace(/ \(\d+ min\)/, ''));
  if (fulls.length > 0) parts.push(fulls.length === total ? 'all packs' : `${fulls.join(', ')} full`);
  if (checks.length === total && total > 0) parts.push('a check from every group');
  else if (checks.length > 0) parts.push(`${checks.join(', ')} check`);
  return parts.join(' + ') || 'Original routine';
}

function planSummary(view: ReviewViewPayload, plan: CandidatePlan): string {
  return summarizeModes(view, plan.modeByScope, plan.deliveryOptionId);
}

function focusPeriod(view: ReviewViewPayload): string | null {
  const chosen = view.policyReplay ?? view.chosenReplay;
  const naive = view.naiveReplay;
  const differs = (a: PeriodPrediction, b: PeriodPrediction) =>
    Object.keys({ ...a.predictedByObligation, ...b.predictedByObligation }).some(
      (ob) => (a.predictedByObligation[ob] ?? []).join() !== (b.predictedByObligation[ob] ?? []).join(),
    );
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
  const { view, run, read, busy, go, isSample } = useActions();
  const [selected, setSelected] = useState<PlanKey>('cheapest');
  const [activeCase, setActiveCase] = useState<string | null>(null);
  const [stillUseOpen, setStillUseOpen] = useState(false);
  const [openNode, setOpenNode] = useState<string | null>(null);
  const [period, setPeriod] = useState('');
  const [showAllGroups, setShowAllGroups] = useState(false);
  const [recordNote, setRecordNote] = useState('');
  const [savingRecord, setSavingRecord] = useState(false);
  const [recordErr, setRecordErr] = useState<string | null>(null);
  const [recordId, setRecordId] = useState<string | null>(null);

  const analysis = useMemo(
    () => (view ? analyze(view, selected, period, showAllGroups) : null),
    [view, selected, period, showAllGroups],
  );
  if (!view || !analysis) return null;

  const { planResult } = view;
  const activePeriodKey = analysis.periodKey ?? '';
  const policyPlan = activePeriodKey ? view.policyPlanByPeriod?.[activePeriodKey] : undefined;
  const smallest = planResult.chosenPlan;
  const smallestMinutes = policyPlan ? policyPlan.recurringMinutes : smallest?.recurringMinutes ?? null;
  const smallestModes = policyPlan ? policyPlan.modeByScope : smallest?.modeByScope ?? null;
  const smallestSummary = policyPlan
    ? summarizeModes(view, policyPlan.modeByScope, policyPlan.deliveryOptionId)
    : smallest
      ? planSummary(view, smallest)
      : 'No supported plan exists yet.';
  const cheapest = planResult.bestRejectedShortcut;
  const current = planResult.baselinePlan;

  const plans: Array<{
    key: PlanKey;
    kicker: string;
    minutes: number | null;
    summary: string;
    note: string;
    disabled: boolean;
    feasible: boolean;
    uncoveredCount: number;
  }> = [
    {
      key: 'current',
      kicker: 'Current work',
      minutes: current.recurringMinutes,
      summary: planSummary(view, current),
      note: 'What the team does today.',
      disabled: false,
      feasible: true,
      uncoveredCount: 0,
    },
    {
      key: 'cheapest',
      kicker: 'Cheapest rejected',
      minutes: cheapest?.recurringMinutes ?? null,
      summary: cheapest ? planSummary(view, cheapest) : 'No cheaper option was rejected.',
      note: cheapest ? 'Lower cost, but it does not cover every need.' : 'No cheaper option was rejected.',
      disabled: !cheapest,
      feasible: cheapest?.feasible ?? false,
      uncoveredCount: cheapest?.coverage.uncoveredRequirements.length ?? 0,
    },
    {
      key: 'smallest',
      kicker: policyPlan?.isClose ? 'Smallest supported (close date)' : 'Smallest supported',
      minutes: smallestMinutes,
      summary: smallestSummary,
      note:
        policyPlan?.isClose
          ? 'Close controls apply on this date, so full packs are required.'
          : smallest
            ? 'The least work that still covers every requirement on this date.'
            : 'No supported plan exists yet.',
      disabled: !smallest && !policyPlan,
      feasible: policyPlan ? policyPlan.feasible : Boolean(smallest?.feasible),
      uncoveredCount: smallest?.coverage.uncoveredRequirements.length ?? 0,
    },
  ];

  const calendar = view.calendarPricing;
  const original = calendar.strategies.find((x) => x.strategyId === 'original');
  const manual = calendar.strategies.find((x) => x.strategyId === 'checks-everywhere');
  const checks = view.config.scopes.filter((s) => smallestModes?.[s.id] === 'CHECK');
  const skips = view.config.scopes.filter((s) => smallestModes?.[s.id] === 'SKIP');
  const fulls = view.config.scopes.filter((s) => (smallestModes?.[s.id] ?? 'FULL') === 'FULL');
  const cap = view.captureStatus.inUse;
  const q = view.questions[0];
  const me = view.actorId;
  const iOwnQ = q ? q.ownerActorId === me : false;
  const inForce = Object.values(view.instructions);
  const inForceCount = inForce.filter((i) => i.verified && i.code === 'IN_FORCE').length;
  const closeDates = view.config.requirements.some((r) => r.active && (r.closeOnly || r.schedule?.kind === 'CLOSE_ONLY'));
  const resilience = activePeriodKey ? view.resilienceByPeriod?.[activePeriodKey] : undefined;
  const altDiags = activePeriodKey ? view.alternativeDiagnosticsByPeriod?.[activePeriodKey] ?? [] : [];
  const vd = view.validationDiagnostics;
  const confirmOrigin = (ruleId: string, origin: SourceOrigin) =>
    void run('confirmOrigin', { sourceRuleId: ruleId, origin }, 'Origin recorded.');

  const saveRecord = async () => {
    if (!activePeriodKey) return;
    setSavingRecord(true);
    setRecordErr(null);
    try {
      const r = await read<{ record: { recordId: string } }>('createDecisionRecord', {
        commandId: `dec-${Date.now().toString(36)}`,
        periodKey: activePeriodKey,
        selectedPlanKind: selected,
        summaryNote: recordNote.trim(),
      });
      if (r.ok) {
        setRecordId(r.data.record.recordId);
        setRecordNote('');
      } else {
        setRecordErr(r.error.message);
      }
    } finally {
      setSavingRecord(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 16 }} data-testid="decision-screen">
      {/* 1. Header */}
      <section className="card" aria-labelledby="decision-h">
        <div className="row row--between" style={{ alignItems: 'flex-start' }}>
          <div>
            <h1 id="decision-h" className="card__title">{view.config.title}</h1>
            {checks.length === 1 && skips.length > 0 ? (
              <p className="decision-lead">
                {skips.length} groups could skip preparation if {checks[0]?.label} confirms the changes.
              </p>
            ) : policyPlan?.isClose ? (
              <p className="decision-lead">Month-end close date: full detail is kept for every group required by close controls.</p>
            ) : null}
            <div className="status-line">
              <span>
                <label>
                  Replay{' '}
                  <select aria-label="Replay occurrence" value={activePeriodKey} onChange={(e) => setPeriod(e.target.value)}>
                    {view.periods.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.localDate}
                        {p.isClose ? ' · close' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </span>
              <span>{view.config.zone}</span>
              {closeDates ? <span className="lozenge lozenge--warn">Month-end needs full detail</span> : null}
              <span className={`lozenge ${isSample ? 'lozenge--discovery' : 'lozenge--success'}`}>
                {isSample ? 'Sample (synthetic)' : 'Live'}
              </span>
            </div>
            <div className="occurrence-strip" role="group" aria-label="Quick occurrence selector">
              {view.periods.map((p) => {
                const pp = view.policyPlanByPeriod?.[p.key];
                return (
                  <button
                    key={p.key}
                    type="button"
                    className={`occurrence-chip ${p.isClose ? 'occurrence-chip--close' : ''}`}
                    aria-pressed={p.key === activePeriodKey}
                    onClick={() => setPeriod(p.key)}
                  >
                    <span className="num">{p.localDate}</span>
                    {pp ? <span className="muted">{formatMinutes(pp.recurringMinutes)}</span> : null}
                    {p.isClose ? <span className="badge-epistemic badge-epistemic--assumption">close</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <span className="lozenge lozenge--brand" data-testid="proposed-indicator">
              {policyPlan?.isClose ? 'Close proposal' : 'Occurrence proposal'} · {formatMinutes(smallestMinutes)}
            </span>
            <span className={`lozenge ${inForceCount > 0 ? 'lozenge--success' : ''}`} data-testid="inforce-indicator">
              In force: {inForceCount > 0 ? `${inForceCount} group(s) · ${stateLabel(view.state)}` : 'nothing (original work)'}
            </span>
          </div>
        </div>
        <details className="disclosure" style={{ marginTop: 8 }}>
          <summary>
            {cap
              ? `Data: ${cap.completeness === 'COMPLETE' ? 'complete' : cap.completeness.toLowerCase().replace('_', ' ')} · captured ${formatIsoShort(cap.capturedAt)}${cap.stale ? ' (stale)' : ''}`
              : isSample
                ? 'Data: synthetic sample'
                : 'Data: nothing captured yet'}
          </summary>
          <div className="stack" style={{ gap: 4, marginTop: 4 }}>
            {cap ? (
              <span>
                {cap.population} cases and {cap.eventCount} recorded changes are in use.
              </span>
            ) : (
              <span className="muted">Capture history from Jira in Setup to see real cases.</span>
            )}
            {view.captureStatus.latestAttempt ? (
              <span className="callout callout--warn">
                The latest refresh is {view.captureStatus.latestAttempt.completeness.toLowerCase().replace('_', ' ')} and was not used.{' '}
                {view.captureStatus.latestAttempt.reasons[0] ?? ''}
              </span>
            ) : null}
            {view.approvalBlockReasons.length > 0 ? (
              <ul className="muted">
                {view.approvalBlockReasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </details>
      </section>

      {/* 2. Plan selector + signature split */}
      <section className="card" aria-labelledby="plans-h">
        <div className="row row--between">
          <h2 id="plans-h" className="card__title">Compare plans</h2>
          <span className="badge-mint">
            Per-date policy{vd?.perDatePolicy ? `: ${vd.perDatePolicy.matchingListPeriods}/${vd.perDatePolicy.totalPeriods}` : ''}
          </span>
        </div>

        <div className="plan-grid section-gap" role="radiogroup" aria-label="Plans">
          {plans.map((p) => (
            <button
              key={p.key}
              type="button"
              role="radio"
              aria-checked={selected === p.key}
              disabled={p.disabled}
              className="plan-card"
              onClick={() => setSelected(p.key)}
              data-testid={`plan-${p.key}`}
            >
              <span className="plan-card__kicker">{p.kicker}</span>
              <span className="plan-card__minutes">{formatMinutes(p.minutes)}</span>
              <span>{p.summary}</span>
              <span className="muted">{p.note}</span>
              {p.minutes !== null && p.key !== 'current' ? (
                <span className={p.feasible ? 'diff-same' : 'diff-add'}>
                  {p.feasible
                    ? `${formatDelta(current.recurringMinutes - p.minutes)} saved · covers every requirement`
                    : `${formatDelta(current.recurringMinutes - p.minutes)} saved · uncovered requirements · ${p.uncoveredCount}`}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        {/* Signature Subtract split visual: what stops vs what stays */}
        <div className="subtract-split section-gap" data-testid="subtract-split">
          <div className="subtract-cut--removed">
            <strong>Subtracted on {analysis.selectedDate} ({skips.length} skipped)</strong>
            <div className="muted">
              {skips.length > 0 ? skips.map((s) => s.label).join(', ') : 'Nothing skipped on this date.'}
            </div>
          </div>
          <div className="subtract-cut__seam" aria-hidden="true" />
          <div className="subtract-cut--retained">
            <strong>Retained to preserve commitments ({checks.length} check, {fulls.length} full)</strong>
            <div className="muted">
              {[
                checks.length > 0 ? `${checks.map((s) => s.label).join(', ')} (check)` : '',
                fulls.length > 0 ? `${fulls.map((s) => s.label).join(', ')} (full pack)` : '',
              ]
                .filter(Boolean)
                .join(' · ') || 'No work retained'}
            </div>
          </div>
        </div>

        {vd && (vd.ordinaryRules || vd.closeRulesEnforced || vd.perDatePolicy) ? (
          <div className="callout callout--info section-gap" data-testid="validation-diagnostics">
            <strong>Fixed-method diagnostics kept separate from the per-date policy:</strong>{' '}
            {vd.ordinaryRules ? `Fixed ordinary (${formatMinutes(vd.fixedMethodMinutes)}) under ordinary rules: ${vd.ordinaryRules.passingOverallPeriods}/${vd.ordinaryRules.totalPeriods}. ` : ''}
            {vd.closeRulesEnforced ? `Fixed ordinary with close rules enforced: ${vd.closeRulesEnforced.passingOverallPeriods}/${vd.closeRulesEnforced.totalPeriods}. ` : ''}
            {vd.perDatePolicy ? `Per-date policy (switches at close): ${vd.perDatePolicy.passingOverallPeriods}/${vd.perDatePolicy.totalPeriods}.` : ''}
          </div>
        ) : null}

        <div className="horizon" data-testid="horizon">
          <span>{calendar.periods.map((p) => p.localDate).join(' · ')}</span>
          {original ? (
            <span>
              Today <strong>{formatMinutes(original.totalMinutes)}</strong>
            </span>
          ) : null}
          {manual ? (
            <span>
              Manual <strong>{formatMinutes(manual.totalMinutes)}</strong>
            </span>
          ) : null}
          <span>
            Targeted <strong>{formatMinutes(calendar.proposedTotalMinutes)}</strong>
          </span>
          {view.scenario.kind === 'DRAFT' ? (
            <span>Unsaved draft vs saved {formatMinutes(view.savedCalendarPricing.proposedTotalMinutes)}</span>
          ) : null}
        </div>
      </section>

      {/* 3. Consequence & Epistemic Provenance */}
      <section className="card" aria-labelledby="cons-h" data-testid="consequence">
        <h2 id="cons-h" className="card__title">Who needs a follow-up on {activePeriodKey || 'this occurrence'}?</h2>
        {analysis.headline ? (
          <p className="callout callout--warn" role="status">{analysis.headline}</p>
        ) : (
          <p className="callout callout--success" role="status">Every case on today’s lists is still on the lists under this plan.</p>
        )}
        {selected === 'cheapest' && checks.length === 1 && analysis.cases.some((c) => c.status === 'dropped') ? (
          <button className="btn btn--primary btn--sm" onClick={() => setSelected('smallest')}>
            Add {checks[0]?.label} check · {formatMinutes((smallestMinutes ?? 0) - (cheapest?.recurringMinutes ?? 0))}
          </button>
        ) : null}
        <div role="list" aria-label="Cases">
          {analysis.cases
            .slice()
            .sort((a, b) => Number(a.status === 'kept') - Number(b.status === 'kept'))
            .map((c) => {
              const expanded = activeCase === `${c.obligationId}:${c.id}`;
              return (
                <div
                  key={`${c.obligationId}:${c.id}`}
                  role="listitem"
                  className={`case-row case-row--${c.status === 'dropped' ? 'lost' : 'kept'} ${c.status === 'recovered' ? 'case-row--retained-accent' : ''}`}
                  aria-current={expanded ? 'true' : undefined}
                >
                  <div>
                    <button
                      type="button"
                      className="btn btn--subtle btn--sm"
                      onClick={() => setActiveCase(expanded ? null : `${c.obligationId}:${c.id}`)}
                      aria-pressed={expanded}
                    >
                      {c.label}
                    </button>
                    <div className="muted">
                      {c.group} · {c.obligation}
                    </div>
                  </div>
                  <div className="stack" style={{ gap: 4 }}>
                    <div>{c.detail}</div>
                    <div className="row" style={{ gap: 4 }}>
                      {c.badges.map((b) => (
                        <span key={b} className={EPISTEMIC_META[b].cls}>
                          {EPISTEMIC_META[b].label}
                        </span>
                      ))}
                    </div>
                    {expanded ? (
                      <div className="callout callout--info" style={{ marginTop: 4 }} data-testid="case-provenance">
                        <div><strong>Minimal difference:</strong> {c.minimalDiff}</div>
                        <div><strong>Observed vs modeled:</strong> Today shows {c.observedValue} · This plan sees {c.modeledValue}</div>
                        <div><strong>Accountable owner:</strong> {c.ownerName} · <strong>Surviving routes:</strong> {c.survivingRoutes.join(', ') || 'None'}</div>
                        {c.uncertainty ? <div><strong>Uncertainty:</strong> {c.uncertainty}</div> : null}
                        <div className="muted">Timing alone does not prove causality; confirm record origin with its accountable owner.</div>
                      </div>
                    ) : null}
                  </div>
                  <span className={`lozenge ${c.status === 'dropped' ? 'lozenge--danger' : c.status === 'recovered' ? 'lozenge--success' : 'lozenge--brand'}`}>
                    {c.status === 'dropped' ? 'Dropped' : c.status === 'recovered' ? 'Recovered by a check' : 'Stays on the list'}
                  </span>
                </div>
              );
            })}
          {analysis.cases.length === 0 ? <p className="muted">No cases moved or were blocked in this occurrence.</p> : null}
        </div>
      </section>

      {/* 4. Pre-approval Resilience & Rejected Alternatives */}
      {resilience ? (
        <section className="card" aria-labelledby="res-pre-h" data-testid="resilience-panel">
          <div className="row row--between">
            <h2 id="res-pre-h" className="card__title">Fragility &amp; fallback check before approval</h2>
            <span className={`lozenge ${resilience.fallbackTooLate ? 'lozenge--danger' : resilience.fragile ? 'lozenge--warn' : 'lozenge--success'}`}>
              {resilience.fallbackTooLate ? 'Fallback window closed' : resilience.fragile ? 'Fragile to single fault' : 'No single-reply break'}
            </span>
          </div>
          <p className={resilience.fallbackTooLate ? 'callout callout--danger section-gap' : 'callout callout--info section-gap'} role="status">
            <strong>{resilience.resilienceNote}</strong>{' '}
            <span>
              Check gate {formatIsoShort(resilience.recoveryTiming.checkGateAt)} · Latest fallback start {formatIsoShort(resilience.recoveryTiming.latestFallbackStart)} · Margin {resilience.recoveryTiming.marginMinutes} min · Backup {resilience.recoveryTiming.backupOwnerName}
              {resilience.recoveryTiming.backupAvailable ? '' : ' (unavailable)'}.
            </span>
          </p>
          {resilience.findings.length > 0 ? (
            <ul>
              {resilience.findings.map((f) => (
                <li key={`${f.faultKind}:${f.targetId}`}>
                  <strong>{f.targetLabel}:</strong> {f.explanation}
                </li>
              ))}
            </ul>
          ) : null}
          {altDiags.length > 0 ? (
            <details className="disclosure section-gap">
              <summary>Why cheaper rejected plans fail ({altDiags.length})</summary>
              <ul>
                {altDiags.map((a) => (
                  <li key={a.planKey}>
                    <strong>{formatMinutes(a.recurringMinutes)} — {a.summary}:</strong>{' '}
                    {a.uncoveredRequirements.map((u) => `${u.scopeLabel} (${u.label}) — ${u.whatMakesItWork}`).join('; ')}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      ) : null}

      {/* 5. Evidence */}
      <section className="card" aria-labelledby="evid-h" data-testid="evidence">
        {view.evidencePaged && activePeriodKey ? (
          <EvidencePages
            key={[view.reviewId, view.revision, view.baselineReplay.predictionDigest, activePeriodKey].join('/')}
            periodKey={activePeriodKey}
          />
        ) : null}
        <div className="row row--between">
          <div>
            <h2 id="evid-h" className="card__title">Why the evidence disappears</h2>
            <p className="card__subtitle">From the source, through the preparation, to the evidence left and who still needs it.</p>
          </div>
          {view.config.scopes.length > 0 ? (
            <button
              type="button"
              className="btn btn--sm"
              aria-pressed={showAllGroups}
              onClick={() => setShowAllGroups((x) => !x)}
              data-testid="toggle-all-groups-btn"
            >
              {showAllGroups ? `Showing all ${view.config.scopes.length} groups` : `Show all ${view.config.scopes.length} groups`}
            </button>
          ) : null}
        </div>
        {analysis.paths.map((p) => (
          <div key={p.groupId} className="section-gap">
            <strong>{p.groupLabel}</strong>
            <div className="path" role="group" aria-label={`Evidence path for ${p.groupLabel}`}>
              {p.nodes.map((n, i) => (
                <span key={n.id} style={{ display: 'contents' }}>
                  {i > 0 ? <span className="path__arrow" aria-hidden="true">→</span> : null}
                  <button
                    type="button"
                    className={`path__node path__node--${n.state}`}
                    aria-expanded={openNode === `${p.groupId}:${n.id}`}
                    onClick={() => setOpenNode(openNode === `${p.groupId}:${n.id}` ? null : `${p.groupId}:${n.id}`)}
                  >
                    <strong>{n.title}</strong>
                    <div>{n.value}</div>
                    {n.state === 'deleted' ? <div className="sr-only">removed in this plan</div> : null}
                  </button>
                </span>
              ))}
            </div>
            {p.nodes.map((n) =>
              openNode === `${p.groupId}:${n.id}` ? (
                <div key={n.id} className="callout callout--info" style={{ marginTop: 6 }}>{n.detail}</div>
              ) : null,
            )}
          </div>
        ))}
        <details className="disclosure section-gap">
          <summary>Why can’t Jira tell?</summary>
          {view.counterfactual ? (
            <div className="grid-2 section-gap">
              <div className="callout">
                <strong>What actually happened</strong>
                <div>
                  Jira shows {view.counterfactual.worldA.visibleDate ?? '—'} · follow-up needed: {view.counterfactual.worldA.requiredFollowUp ? 'yes' : 'no'}
                </div>
              </div>
              <div className="callout">
                <strong>If the date had not moved (constructed)</strong>
                <div>
                  Jira shows {view.counterfactual.worldB.visibleDate ?? '—'} · follow-up needed: {view.counterfactual.worldB.requiredFollowUp ? 'yes' : 'no'}
                </div>
              </div>
              <p className="muted" style={{ gridColumn: '1 / -1' }}>{view.counterfactual.summary}</p>
            </div>
          ) : (
            <p className="muted">No recorded change depends on a removed step in this plan, so Jira alone tells the two situations apart.</p>
          )}
        </details>
        <table className="data-table" style={{ width: '100%', marginTop: 12 }}>
          <caption className="sr-only">Equivalent table of evidence paths</caption>
          <thead>
            <tr>
              <th scope="col">Group</th>
              <th scope="col">Work in this plan</th>
              <th scope="col">Date source</th>
              <th scope="col">Evidence left</th>
              <th scope="col">Still needed by</th>
            </tr>
          </thead>
          <tbody>
            {analysis.paths.map((p) => (
              <tr key={p.groupId}>
                <th scope="row">{p.groupLabel}</th>
                {p.nodes
                  .filter((n) => ['prep', 'source', 'evidence', 'recipient'].includes(n.id))
                  .map((n) => (
                    <td key={n.id}>
                      {n.value}
                      {n.state === 'deleted' ? ' (removed)' : ''}
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted section-gap">
          Matches on a list are not the same as complete evidence, and neither is the same as every requirement being covered:{' '}
          <strong>{analysis.listMatches}</strong> matching lists · <strong>{analysis.evidenceComplete ? 'complete' : 'incomplete'}</strong> evidence ·{' '}
          <strong>{analysis.obligationsCovered}</strong> requirements covered.
        </p>
      </section>

      {/* 6. Action + Decision Record */}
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
          <button type="button" className="btn btn--primary" disabled={!smallest || !view.actorRoles.includes('COORDINATOR')} onClick={() => go('trials')} data-testid="preview-parallel-btn">
            Preview parallel check
          </button>
          <button type="button" className="btn" disabled={inForceCount === 0 || !view.actorRoles.some((r) => r === 'COORDINATOR' || r === 'BACKUP')} onClick={() => go('trials')}>
            Restore affected work
          </button>
          <button type="button" className="btn" onClick={() => setStillUseOpen(true)} data-testid="still-use-btn">
            I still use this
          </button>
        </div>
        <div className="row section-gap" style={{ alignItems: 'center', gap: 8 }}>
          <input
            type="text"
            className="input"
            style={{ maxWidth: 320 }}
            aria-label="Decision record note"
            placeholder="Optional note for decision record"
            value={recordNote}
            onChange={(e) => setRecordNote(e.target.value)}
          />
          <button type="button" className="btn btn--indigo btn--sm" disabled={savingRecord || !activePeriodKey} onClick={() => void saveRecord()} data-testid="save-decision-record-btn">
            {savingRecord ? 'Saving…' : 'Open decision record'}
          </button>
        </div>
        {recordErr ? <p className="callout callout--danger" role="alert">{recordErr}</p> : null}
        {!view.canApprove ? (
          <p className="muted" data-testid="why-disabled">
            Preview is unavailable until: {view.approvalBlockReasons.length ? view.approvalBlockReasons.map((r) => r.replace(/\.+$/, '')).join('. ') : 'a supported plan exists'}
            {!view.actorRoles.includes('COORDINATOR') ? ' Only a coordinator can start a preview.' : ''}
          </p>
        ) : null}
      </section>
      {stillUseOpen ? <StillUseDialog onClose={() => setStillUseOpen(false)} /> : null}
      {recordId ? <DecisionRecordModal recordId={recordId} onClose={() => setRecordId(null)} /> : null}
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
        <div className="field">
          <label htmlFor="su-scope">Which group’s work?</label>
          <select id="su-scope" className="select" value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">Not specific to one group</option>
            {view.config.scopes.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
        <div className="field"><label htmlFor="su-dec">What decision depends on it?</label><input id="su-dec" className="input" value={decision} onChange={(e) => setDecision(e.target.value)} /></div>
        <div className="field"><label htmlFor="su-work">Which work or report?</label><input id="su-work" className="input" value={work} onChange={(e) => setWork(e.target.value)} /></div>
        <div className="field"><label htmlFor="su-dl">By when?</label><input id="su-dl" className="input" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></div>
        <div className="field"><label htmlFor="su-msg">What do you use it for?</label><textarea id="su-msg" className="textarea" value={message} onChange={(e) => setMessage(e.target.value)} /></div>
        {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
        <div className="row">
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy || message.trim().length === 0}
            onClick={async () => {
              const r = await run('reportStillUse', { scope: scope || undefined, decision, affectedWork: work, deadline, message }, 'Your report was sent and affected reductions are paused.');
              if (r.ok) onClose();
              else if (!r.stale) setErr(r.error.message);
            }}
          >
            Send report
          </button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}

interface CaseLine {
  id: string;
  obligationId: string;
  label: string;
  group: string;
  obligation: string;
  status: 'kept' | 'dropped' | 'recovered';
  detail: string;
  minimalDiff: string;
  observedValue: string;
  modeledValue: string;
  ownerName: string;
  survivingRoutes: string[];
  uncertainty: string | null;
  badges: EpistemicBadge[];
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
  selectedDate: string;
  cases: CaseLine[];
  headline: string | null;
  paths: Array<{ groupId: string; groupLabel: string; nodes: PathNode[] }>;
  listMatches: string;
  evidenceComplete: boolean;
  obligationsCovered: string;
}

/** Derives every label, case, epistemic badge, and path on the decision screen generically from the routine's own data. */
function analyze(view: ReviewViewPayload, selected: PlanKey, date: string, showAllGroups: boolean): Analysis {
  const cfg = view.config;
  const periodKey = view.periods.some((p) => p.key === date) ? date : focusPeriod(view);
  const selectedPeriod = view.periods.find((p) => p.key === periodKey);
  const policyPlan = periodKey ? view.policyPlanByPeriod?.[periodKey] : undefined;
  const plan =
    selected === 'current'
      ? view.planResult.baselinePlan
      : selected === 'cheapest'
        ? (view.planResult.bestRejectedShortcut ?? view.planResult.baselinePlan)
        : (view.planResult.chosenPlan ?? view.planResult.baselinePlan);
  const activeModes = selected === 'smallest' && policyPlan ? policyPlan.modeByScope : plan.modeByScope;
  const replayFor =
    selected === 'current'
      ? view.baselineReplay
      : selected === 'cheapest'
        ? view.naiveReplay
        : (view.policyReplay ?? view.chosenReplay ?? view.baselineReplay);
  const pick = (r: { periods: PeriodPrediction[] } | null | undefined) => r?.periods.find((p) => p.periodKey === periodKey);
  const base = pick(view.baselineReplay);
  const selP = pick(replayFor);
  const naiveP = pick(view.naiveReplay);
  const subj = (id: string) => cfg.subjects.find((s) => s.id === id);
  const groupLabel = (id: string) => cfg.scopes.find((s) => s.id === id)?.label ?? id;
  const groupOwner = (scopeId: string) =>
    cfg.participants.find((p) => p.actorId === cfg.scopes.find((x) => x.id === scopeId)?.ownerId)?.displayName ?? 'the owner';
  const cases: CaseLine[] = [];
  const lostMoved: string[] = [];

  for (const ob of cfg.obligations) {
    const baseIds = new Set(base?.predictedByObligation[ob.id] ?? []);
    const selIds = new Set(selP?.predictedByObligation[ob.id] ?? []);
    const naiveIds = new Set(naiveP?.predictedByObligation[ob.id] ?? []);
    for (const id of new Set([...baseIds, ...selIds])) {
      const s = subj(id);
      const scopeId = s?.scope ?? '';
      const inBase = baseIds.has(id);
      const inSel = selIds.has(id);
      const status: CaseLine['status'] = inBase && !inSel ? 'dropped' : inSel && !naiveIds.has(id) && selected === 'smallest' ? 'recovered' : 'kept';
      const gaps = view.explanation?.items.find((i) => i.subjectId === id && i.status === 'MISSING');
      const trace = selP?.traces.find((t) => t.subjectId === id && t.obligationId === ob.id);
      const realCell = base?.finalState[id]?.fields[ob.field];
      const seenCell = selP?.finalState[id]?.fields[ob.field];
      const observedValue = realCell?.known ? String(realCell.value ?? 'unset') : 'unknown';
      const modeledValue = seenCell?.known ? String(seenCell.value ?? 'unset') : 'unknown';
      const rule = cfg.sourceRules.find((r) => r.scope === scopeId && r.field === ob.field);
      const ownerName = scopeId ? groupOwner(scopeId) : 'the owner';
      const badges: EpistemicBadge[] = [];
      if (realCell?.known && !seenCell?.wasMasked) badges.push('OBSERVED_EVENT');
      if (rule?.confirmed && rule.origin !== 'UNKNOWN') badges.push('OWNER_ASSERTION');
      else if (rule?.origin === 'UNKNOWN') badges.push('MISSING_FACT');
      else if (rule) badges.push('ASSUMPTION');
      if (seenCell?.wasMasked || status === 'dropped') badges.push('MISSING_FACT');
      const compPeriod = view.chosenComparison?.periods.find((p) => p.periodKey === periodKey);
      if (compPeriod?.byObligation[ob.id]) badges.push('INDEPENDENTLY_SCORED');

      const fieldTitle = ob.field === cfg.fieldMap.trackedDateFieldId ? 'The promised date' : ob.field;
      const genericDropped =
        realCell?.known && seenCell && realCell.value !== seenCell.value && seenCell.wasMasked
          ? `${fieldTitle} really changed from ${seenCell.value ?? 'unset'} to ${realCell.value}. Without the removed preparation Jira still shows ${seenCell.value ?? 'unset'}, because ${ownerName} records it only during preparation.`
          : gaps?.summary ?? `No surviving evidence supports "${ob.label}" in this plan.`;

      const friendlyField = ob.field === cfg.fieldMap.trackedDateFieldId ? 'the date' : ob.field;
      const detail =
        status === 'dropped'
          ? genericDropped
          : status === 'recovered'
            ? `${ownerName} reports it in the ${scopeId ? groupLabel(scopeId) : ''} check, restoring what the removed preparation used to provide. The reply does not update ${friendlyField} in Jira.`
            : trace?.summary ?? 'Reported by evidence that survives.';

      const survivingRoutes = cfg.routes
        .filter((rt) => rt.scope === scopeId && rt.outputFactKey === `${ob.factKeyPrefix}:${scopeId}` && rt.confirmed)
        .map((rt) => rt.label);

      const uncertainty =
        rule?.origin === 'UNKNOWN'
          ? `Origin of "${ob.field}" is not confirmed yet.`
          : (selP?.ambiguousOrdering ?? []).some((a) => a.subjectId === id && a.field === ob.field)
            ? 'Multiple events share the same timestamp with indeterminate order.'
            : null;

      cases.push({
        id,
        obligationId: ob.id,
        label: s ? `${s.label} (${s.key})` : id,
        group: s ? groupLabel(s.scope) : '—',
        obligation: ob.label,
        status,
        detail,
        minimalDiff:
          status === 'dropped'
            ? genericDropped
            : status === 'recovered'
              ? `Smallest repair: keep the ${scopeId ? groupLabel(scopeId) : ''} check so ${s?.label ?? id} stays visible.`
              : `Unchanged: ${ob.field} (${modeledValue}) remains visible.`,
        observedValue,
        modeledValue,
        ownerName,
        survivingRoutes,
        uncertainty,
        badges: [...new Set(badges)],
      });
      if (status === 'dropped') lostMoved.push(s?.label ?? id);
    }
  }
  cases.sort((a, b) => (a.status === b.status ? a.label.localeCompare(b.label) : a.status === 'dropped' ? -1 : 1));
  const headline = lostMoved.length > 0 ? `This plan drops ${lostMoved.join(', ')} from the lists today’s work would produce.` : null;

  const dateField = cfg.fieldMap.trackedDateFieldId;
  const affectedGroups = cfg.scopes.filter((s) =>
    cfg.sourceRules.some((r) => r.scope === s.id && r.origin !== 'INDEPENDENT'),
  );
  const chosenGroups = showAllGroups ? cfg.scopes : affectedGroups.length > 0 ? affectedGroups : cfg.scopes;
  const paths = chosenGroups.map((g) => {
    const rule = cfg.sourceRules.find((r) => r.scope === g.id && r.field === dateField) ?? cfg.sourceRules.find((r) => r.scope === g.id);
    const mode = activeModes[g.id] ?? 'FULL';
    const prepSteps = (rule?.requiredStepIds ?? [])
      .map((id) => cfg.steps.find((s) => s.id === id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    const prepRemoved = mode !== 'FULL' && prepSteps.length > 0;
    const req = cfg.requirements.find(
      (r) => r.active && r.scope === g.id && r.predicate === (cfg.obligations.find((o) => o.kind === 'CHANGED_IN_WINDOW')?.predicate ?? 'moved'),
    ) ?? cfg.requirements.find((r) => r.active && r.scope === g.id);
    const witness = req ? plan.coverage.witnessByRequirement[req.id] : undefined;
    const recipients = [
      ...new Set(
        cfg.requirements
          .filter((r) => r.active && r.scope === g.id && (!req || r.predicate === req.predicate))
          .map((r) => cfg.participants.find((p) => p.actorId === r.recipientActorId)?.displayName ?? r.audience),
      ),
    ];
    const owner = cfg.participants.find((p) => p.actorId === g.ownerId)?.displayName ?? 'the owner';
    return {
      groupId: g.id,
      groupLabel: g.label,
      nodes: [
        {
          id: 'source',
          title: 'Source',
          value: rule
            ? `${rule.field} — ${rule.origin === 'INDEPENDENT' ? 'recorded independently' : rule.origin === 'REQUIRES_STEP' ? `recorded by ${owner} only during preparation` : 'origin not confirmed'}`
            : 'Jira',
          detail: rule?.sourceReference || 'No source note.',
          state: 'neutral' as const,
        },
        {
          id: 'prep',
          title: 'Preparation',
          value: prepSteps.map((s) => s.label).join(', ') || 'None needed',
          detail: prepRemoved ? `Removed in this plan (${mode.toLowerCase()}). The edit it produced no longer happens.` : 'Kept in this plan.',
          state: prepRemoved ? ('deleted' as const) : ('kept' as const),
        },
        {
          id: 'evidence',
          title: 'Evidence left',
          value: witness?.routeLabel ?? (mode === 'FULL' ? 'Full pack' : mode === 'CHECK' ? 'Scoped check' : 'Nothing'),
          detail: witness ? `Route: ${witness.routeLabel}.` : mode === 'FULL' ? 'Full pack runs on this date.' : 'No route supports this requirement in this plan.',
          state: witness || mode !== 'SKIP' ? ('kept' as const) : ('deleted' as const),
        },
        { id: 'recipient', title: 'Recipient', value: recipients.join(', ') || '—', detail: 'People who read this fact to make a decision.', state: 'neutral' as const },
        { id: 'action', title: 'Action', value: cfg.obligations.find((o) => o.kind === 'CHANGED_IN_WINDOW')?.label ?? cfg.obligations[0]?.label ?? 'Follow-up', detail: 'The follow-up that starts when the fact is found.', state: 'neutral' as const },
      ],
    };
  });

  const cmpFor = selected === 'current' ? null : selected === 'cheapest' ? view.naiveComparison : view.chosenComparison;
  const pc = cmpFor?.periods.find((p) => p.periodKey === periodKey);
  return {
    periodKey,
    selectedDate: selectedPeriod?.localDate ?? periodKey ?? 'this date',
    cases,
    headline,
    paths,
    listMatches: cmpFor ? `${cmpFor.matchingListPeriods}/${cmpFor.totalPeriods}` : '—',
    evidenceComplete:
      (selected === 'smallest' && policyPlan ? policyPlan.feasible : plan.coverage.coverageSatisfied) &&
      Boolean(selP?.evidenceComplete) &&
      (pc ? pc.evidenceComplete : true),
    obligationsCovered: `${plan.coverage.coveredRequirementIds.length}/${plan.coverage.coveredRequirementIds.length + plan.coverage.uncoveredRequirements.length}`,
  };
}

interface EvidenceBatch {
  rows: Array<{
    id: string;
    key?: string;
    label: string;
    scopeLabel?: string;
    plans: Array<{
      formattedFields?: Array<{ field: string; value: string; wasMasked: boolean }>;
      traces?: Array<{ obligationId: string; source: string; summary: string; eventCount: number }>;
    }>;
  }>;
  total?: number;
  next: number | null;
}

function EvidencePages({ periodKey }: { periodKey: string }) {
  const { view, read } = useActions();
  const [batch, setBatch] = useState<EvidenceBatch>();
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);
  if (!view) return null;

  const load = async (start: number) => {
    const mine = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const result = await read<EvidenceBatch>('evidencePage', {
        revision: view.revision,
        digest: view.baselineReplay.predictionDigest,
        periodKey,
        offset: start,
      });
      if (mine !== seq.current) return;
      if (result.ok) {
        setBatch(result.data);
        setOffset(start);
      } else {
        setError(result.error.message);
      }
    } catch {
      if (mine === seq.current) setError('Could not load this page. Try again.');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  };

  return (
    <div aria-busy={loading} style={{ marginBottom: 12 }} data-testid="evidence-pages">
      {!batch ? (
        <button type="button" className="btn btn--sm" disabled={loading} onClick={() => void load(0)}>
          Inspect cases for {periodKey}
        </button>
      ) : null}
      {error ? <p className="callout callout--danger" role="alert">{error}</p> : null}
      {batch ? (
        <div className="stack" style={{ gap: 6 }}>
          <div className="row row--between">
            <p role="status" style={{ margin: 0 }}>
              Cases {offset + 1}–{offset + batch.rows.length} of {batch.total ?? view.config.subjects.length}
            </p>
            <div className="row" style={{ gap: 6 }}>
              <button type="button" className="btn btn--sm" disabled={!offset || loading} onClick={() => void load(Math.max(0, offset - 100))}>Previous cases</button>
              <button type="button" className="btn btn--sm" disabled={batch.next === null || loading} onClick={() => void load(batch.next ?? 0)}>Next cases</button>
            </div>
          </div>
          {batch.rows.map((row) => (
            <details key={row.id} className="disclosure">
              <summary>
                {row.label}
                {row.key ? ` (${row.key})` : ''}
                {row.scopeLabel ? ` · ${row.scopeLabel}` : ''}
              </summary>
              <div className="grid-3 section-gap">
                {row.plans.map((plan, index) => (
                  <div key={index} className="callout">
                    <strong>{['Today', 'Shortcut', 'Recommended'][index]}</strong>
                    {plan.formattedFields && plan.formattedFields.length > 0 ? (
                      <ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>
                        {plan.formattedFields.map((f) => (
                          <li key={f.field}>
                            {f.field}: <strong>{f.value}</strong>
                            {f.wasMasked ? ' (masked without preparation)' : ''}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted" style={{ margin: '4px 0 0' }}>No state available</p>
                    )}
                    {plan.traces && plan.traces.length > 0 ? (
                      <ul style={{ margin: '6px 0 0', paddingLeft: 16 }}>
                        {plan.traces.map((t, ti) => (
                          <li key={`${t.obligationId}:${ti}`} className="muted">
                            <strong>{t.source}:</strong> {t.summary} ({t.eventCount} event{t.eventCount === 1 ? '' : 's'})
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}
              </div>
            </details>
          ))}
        </div>
      ) : null}
    </div>
  );
}
