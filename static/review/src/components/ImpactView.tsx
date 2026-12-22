import { useEffect, useMemo, useRef, useState } from 'react';
import type { Role } from '@subtract/contracts';
import {
  computeBuyerEconomics,
  computeScenarioRobustness,
  type BreakEvenResult,
  type RoleEffortShift,
} from '@subtract/engine';
import { actorShortName, formatDelta, formatIsoShort, formatMinutes } from '../utils/format.js';
import { useActions } from './actions.js';

type Phase = 'BASELINE_ESTIMATE' | 'SETUP' | 'PARALLEL' | 'RECURRING' | 'RECOVERY' | 'CORRECTION' | 'COORDINATION' | 'MAINTENANCE';

interface BreakEvenResponse {
  breakEven: BreakEvenResult;
  manualAlternativeSource: string;
  perOccurrence?: { labels: string[]; original: number[]; manual: number[]; targeted: number[] };
}

function BreakEvenChart({ be }: { be: BreakEvenResult }) {
  const w = 640;
  const h = 230;
  const padL = 48;
  const padR = 112;
  const padT = 26;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const max = Math.max(1, ...be.points.flatMap((p) => [p.targetedCumulative, p.alternativeCumulative, p.originalCumulative]));
  const x = (i: number) => padL + (be.points.length <= 1 ? 0 : (i * plotW) / (be.points.length - 1));
  const y = (v: number) => padT + plotH - (v / max) * plotH;
  const line = (key: 'targetedCumulative' | 'alternativeCumulative' | 'originalCumulative') =>
    be.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
  const last = be.points.at(-1);
  const lastX = x(Math.max(0, be.points.length - 1));
  const endLabels = last
    ? (() => {
        const items = [
          { key: 'orig', y: y(last.originalCumulative), text: `Today (${last.originalCumulative})`, fill: 'var(--sub-text-subtle)', weight: 600 },
          { key: 'alt', y: y(last.alternativeCumulative), text: `Manual (${last.alternativeCumulative})`, fill: 'var(--sub-warn-text)', weight: 600 },
          { key: 'tgt', y: y(last.targetedCumulative), text: `Targeted (${last.targetedCumulative})`, fill: 'var(--sub-indigo)', weight: 700 },
        ].sort((a, b) => a.y - b.y);
        for (let i = 1; i < items.length; i++) {
          if (items[i]!.y - items[i - 1]!.y < 15) items[i]!.y = items[i - 1]!.y + 15;
        }
        return items;
      })()
    : [];

  return (
    <svg
      className="chart-svg"
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label="Cumulative staff-minutes by occurrence for the original work, manual alternative, and targeted plan. Exact numbers appear in the table below."
      style={{ width: '100%', maxWidth: w, display: 'block', overflow: 'visible' }}
    >
      {[0, 0.5, 1].map((tick) => {
        const yy = y(tick * max);
        return (
          <g key={tick}>
            <line x1={padL} y1={yy} x2={padL + plotW} y2={yy} stroke="var(--sub-border)" strokeDasharray={tick === 0 ? undefined : '3 3'} />
            <text x={padL - 8} y={yy + 4} textAnchor="end" fontSize="11" fill="var(--sub-text-subtle)">
              {Math.round(tick * max)}
            </text>
          </g>
        );
      })}
      <path d={line('originalCumulative')} fill="none" stroke="var(--sub-border-bold)" strokeWidth="2" strokeDasharray="5 4" />
      <path d={line('alternativeCumulative')} fill="none" stroke="var(--sub-warn-border)" strokeWidth="2.5" />
      <path d={line('targetedCumulative')} fill="none" stroke="var(--sub-indigo)" strokeWidth="3" />
      {be.points.map((p, i) => (
        <circle key={p.occurrence} cx={x(i)} cy={y(p.targetedCumulative)} r="3.5" fill="var(--sub-indigo)" />
      ))}
      {endLabels.map((lbl) => (
        <text key={lbl.key} x={lastX + 8} y={lbl.y + 4} fontSize="11" fontWeight={lbl.weight} fill={lbl.fill}>
          {lbl.text}
        </text>
      ))}
      <text x={padL} y={14} fontSize="11" fontWeight="600" fill="var(--sub-text-subtle)">
        Cumulative staff-minutes (modeled forecast)
      </text>
      <text x={padL} y={h - 10} fontSize="11" fill="var(--sub-text-subtle)">
        {be.points[0]?.label}
      </text>
      <text x={padL + plotW} y={h - 10} textAnchor="end" fontSize="11" fill="var(--sub-text-subtle)">
        {be.points.at(-1)?.label}
      </text>
    </svg>
  );
}

export function ImpactView() {
  const { view, run, read, busy, isSample } = useActions();
  const [issue, setIssue] = useState('');
  const [digest, setDigest] = useState('');
  const [selectedDate, setDate] = useState('');
  const [preview, setPreview] = useState('');
  const [phase, setPhase] = useState<Phase>('RECURRING');
  const [category, setCategory] = useState<'OBSERVED' | 'ESTIMATED' | 'MODELED'>('OBSERVED');
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [forecastError, setForecastError] = useState('');
  const [be, setBe] = useState<BreakEvenResponse | null>(null);
  const [setup, setSetup] = useState(0);
  const [validation, setValidation] = useState(0);
  const [overhead, setOverhead] = useState(0);
  const [missPct, setMissPct] = useState(0);
  const [manualInput, setManualInput] = useState('');
  const [manualApplied, setManualApplied] = useState<number[] | null>(null);
  const [manualMsg, setManualMsg] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const seq = useRef(0);
  const reviewId = view?.reviewId;
  const startDate = view?.nextOccurrence;

  useEffect(() => {
    if (!view || !startDate) return;
    setBe(null);
    setForecastError('');
    const mine = ++seq.current;
    void (async () => {
      const res = await read<BreakEvenResponse>('getBreakEven', {
        startDate: isSample ? '2026-11-06' : startDate,
        count: 4,
        oneTimeSetupMinutes: setup,
        oneTimeValidationMinutes: validation,
        recurringOverheadMinutes: overhead,
        missedCheckProbabilityPercent: missPct,
        ...(manualApplied && manualApplied.length === 4 ? { manualPerOccurrence: manualApplied } : {}),
      });
      if (mine !== seq.current) return;
      if (res.ok) setBe(res.data);
      else setForecastError(res.error.message);
    })();
  }, [reviewId, startDate, view?.actorId, view?.revision, setup, validation, overhead, missPct, manualApplied]); // eslint-disable-line react-hooks/exhaustive-deps

  const roleShifts = useMemo<RoleEffortShift[]>(() => {
    if (!view) return [];
    const chosen = view.planResult.chosenPlan ?? view.planResult.baselinePlan;
    const baseSet = new Set(view.planResult.baselinePlan.retainedStepIds);
    const propSet = new Set(chosen.retainedStepIds);
    const byActor = new Map<string, { base: number; prop: number }>();
    for (const s of view.config.steps) {
      const cur = byActor.get(s.owner) ?? { base: 0, prop: 0 };
      if (baseSet.has(s.id)) cur.base += s.minutes;
      if (propSet.has(s.id)) cur.prop += s.minutes;
      byActor.set(s.owner, cur);
    }
    return [...byActor.entries()].map(([actorId, vals]) => {
      const p = view.config.participants.find((x) => x.actorId === actorId);
      const delta = vals.prop - vals.base;
      const classification: RoleEffortShift['classification'] =
        vals.base > 0 && vals.prop === 0
          ? 'VANISHES'
          : vals.base === 0 && vals.prop > 0
            ? 'RETURNS'
            : delta !== 0
              ? 'MOVES'
              : 'UNCHANGED';
      return {
        actorId,
        displayName: p?.displayName.split(' (')[0] ?? actorId,
        role: p?.roles[0] ?? 'PARTICIPANT',
        baselineMinutes: vals.base,
        proposedMinutes: vals.prop,
        deltaMinutes: delta,
        classification,
      };
    });
  }, [view]);

  const economics = useMemo(() => {
    if (!be?.perOccurrence || !view) return null;
    return computeBuyerEconomics({
      originalPerOccurrence: be.perOccurrence.original,
      manualPerOccurrence: be.perOccurrence.manual,
      targetedPerOccurrence: be.perOccurrence.targeted,
      oneTimeSetupMinutes: setup,
      oneTimeValidationMinutes: validation,
      recurringOverheadMinutes: overhead,
      missedCheckProbability: missPct / 100,
      recoveryMinutesPerMiss: 105,
      hasMissedHardObligation: view.impact.hasReleaseBlocker,
      roleShifts,
    });
  }, [be, view, setup, validation, overhead, missPct, roleShifts]);

  const robustness = useMemo(() => {
    if (!economics || !be?.perOccurrence) return null;
    return computeScenarioRobustness({
      manualTotalMinutes: economics.manualTotalMinutes,
      targetedRecurringTotalMinutes: economics.targetedRecurringTotalMinutes,
      horizonOccurrences: economics.horizonOccurrences,
      oneTimeBaseMinutes: setup + validation,
      overheadBasePerOcc: overhead,
      recoveryMinutesPerMiss: 105,
      seed: 20261204,
      iterations: 400,
    });
  }, [economics, be, setup, validation, overhead]);

  if (!view) return null;
  const { impact, effortEntries, cycleHistory, auditEvents, config } = view;
  const cycleKey = (selectedDate || undefined) ?? view.trial?.cycleKey ?? view.periods[view.periods.length - 1]?.localDate ?? view.now.slice(0, 10);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    if (minutes.trim() === '' || !Number.isFinite(Number(minutes)) || Number(minutes) < 0) {
      setFormErr('Enter the minutes, including 0 if nothing was spent.');
      return;
    }
    const r = await run(
      'recordEffort',
      {
        cycleKey,
        sourceKey: `ui:${view.actorId}:${Date.now()}`,
        role: (view.actorRoles[0] as Role | undefined) ?? 'COORDINATOR',
        phase,
        category,
        minutes: Math.round(Number(minutes)),
        evidenceQuality: 'SELF_REPORTED',
        note,
      },
      'Effort recorded.',
    );
    if (r.ok) {
      setMinutes('');
      setNote('');
    } else if (!r.stale) setFormErr(r.error.message);
  };

  const applyManualComparator = () => {
    const nums = manualInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number);
    if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n) || n < 0)) {
      setManualMsg('Enter 4 non-negative minute values separated by commas (one per occurrence).');
      return;
    }
    setManualMsg(null);
    setManualApplied(nums.map((n) => Math.round(n)));
  };

  const lockManualComparator = async () => {
    if (!manualApplied || isSample) return;
    const obs = config.obligations.filter((o) => o.includeInListComparison).map((o) => o.id);
    const r = await run(
      'saveValidationPlan',
      {
        plan: {
          expectedPeriodKeys: config.validationPlan?.expectedPeriodKeys ?? [],
          heldOutPeriodKeys: config.validationPlan?.heldOutPeriodKeys ?? [],
          actionTypes: config.validationPlan?.actionTypes ?? obs,
          recipients: config.validationPlan?.recipients ?? [],
          evidenceRequirements: config.validationPlan?.evidenceRequirements ?? '',
          manualAlternative: {
            label: 'Locked buyer manual comparator',
            minutesPerOccurrence: manualApplied,
            recordedBy: view.actorId,
            recordedAt: view.now,
          },
        },
      },
      'Manual comparator locked prospectively.',
    );
    if (r.ok) setManualMsg('Locked prospectively in the validation plan.');
    else if (!r.stale) setManualMsg(r.error.message);
  };

  const exportRedactedSummary = async () => {
    if (!economics || !be) return;
    const lines = [
      `Subtract Redacted Economics Summary — ${config.title}`,
      `Basis: Modeled forecast (${isSample ? 'synthetic sample' : 'live routine'}). Zero private notes or case IDs included.`,
      `Horizon: ${economics.horizonOccurrences} occurrences (${be.breakEven.points.map((p) => p.label).join(', ')})`,
      `Today: ${economics.originalTotalMinutes} min · Manual comparator: ${economics.manualTotalMinutes} min · Targeted all-in: ${economics.targetedAllInTotalMinutes} min`,
      `Winner: ${economics.winner} — ${economics.recommendationText}`,
      `One-time costs: ${economics.oneTimeTotalMinutes} min · Recurring extra: ${economics.recurringExtraTotalMinutes} min`,
      `Exact thresholds: max extra one-time ${economics.exactThresholds.maxAdditionalOneTimeMinutes} min · max extra overhead ${economics.exactThresholds.maxAdditionalOverheadPerOccurrence} min/occ`,
      ...(robustness ? [`Robustness sweep (seed ${robustness.seed}, ${robustness.iterations} generated scenarios): Targeted wins ${robustness.targetedWinShare}%, P10/P50/P90 net vs manual ${robustness.netVsManualP10}/${robustness.netVsManualP50}/${robustness.netVsManualP90} min.`] : []),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedSummary(true);
    } catch {
      const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'subtract-redacted-summary.txt';
      a.click();
      URL.revokeObjectURL(url);
      setCopiedSummary(true);
    }
  };

  const basis = impact.valueBasis === 'OBSERVED' ? 'Observed' : 'Modeled';

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card" aria-labelledby="res-h">
        <h2 id="res-h" className="card__title">Results</h2>
        <p className="card__subtitle">Modeled forecasts and observed outcomes are kept apart. Savings are shown as verified only when every check below passes.</p>
        {!isSample ? (
          <p>
            Outcomes for{' '}
            {cycleHistory.filter((c) => c.disposition === 'COMPLETED').sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0]?.cycleKey ??
              'the current occurrence'}
            . Score the frozen outcome in Validation after closing a cycle.
          </p>
        ) : null}
        <div className="grid-4 section-gap">
          <div className="kpi"><div className="kpi__label">Today’s work (modeled)</div><div className="kpi__value num">{formatMinutes(impact.originalCostMinutes)}</div></div>
          <div className="kpi"><div className="kpi__label">Observed trial effort</div><div className="kpi__value num" data-testid="observed-trial">{impact.observedTrialCostMinutes === null ? 'Not recorded' : formatMinutes(impact.observedTrialCostMinutes)}</div><div className="kpi__meta">{basis} basis</div></div>
          <div className="kpi"><div className="kpi__label">Verified time returned</div><div className="kpi__value num" data-testid="verified-net">{impact.verifiedNetTimeReturnedMinutes === null ? 'Withheld' : formatDelta(impact.verifiedNetTimeReturnedMinutes)}</div></div>
          <div className="kpi"><div className="kpi__label">Required actions found</div><div className="kpi__value num">{impact.requiredActionsFoundDisplay}</div><div className="kpi__meta">Missed: {impact.missedRequiredCases === null ? 'unknown' : impact.missedRequiredCases.length} · unnecessary: {impact.unnecessaryEscalations === null ? 'unknown' : impact.unnecessaryEscalations.length}</div></div>
        </div>
        <div className="grid-3 section-gap">
          <div className="kpi"><div className="kpi__label">Follow-ups assigned</div><div className="kpi__value num">{impact.assignedCount}/{impact.expectedCount ?? '?'}</div></div>
          <div className="kpi"><div className="kpi__label">Acknowledged on time</div><div className="kpi__value num">{impact.onTimeAcknowledgmentDisplay}</div></div>
          <div className="kpi"><div className="kpi__label">Customer contact confirmed by a person</div><div className="kpi__value num">{impact.contactedCount}/{impact.expectedCount ?? '?'}</div></div>
        </div>
        {impact.verifiedSavingsWithheld ? (
          <div className="callout callout--warn section-gap" data-testid="withheld">
            <strong>Verified savings are withheld because:</strong>
            <ul>{impact.withheldReasons.map((r, i) => <li key={r}>{r}<span className="muted"> — {impact.resolutionSteps[i]}</span></li>)}</ul>
          </div>
        ) : (
          <div className="callout callout--success section-gap">All checks pass: matched baseline and trial costs, an independently scored complete reference and confirmed entries.</div>
        )}
        {impact.hasReleaseBlocker ? (
          <div className="callout callout--danger" role="alert">A required case was missed. The affected plan is blocked until it is repaired and freshly validated.</div>
        ) : null}
      </section>

      <section className="card" aria-labelledby="be-h" data-testid="break-even">
        <div className="row row--between">
          <div>
            <h2 id="be-h" className="card__title">Is it worth it? Buyer economics &amp; break-even</h2>
            <p className="card__subtitle">A forecast, not observed payback. {be?.manualAlternativeSource ?? ''}</p>
          </div>
          <button type="button" className="btn btn--sm" disabled={!economics} onClick={() => void exportRedactedSummary()} data-testid="export-redacted-btn">
            {copiedSummary ? 'Redacted summary copied' : 'Copy redacted summary'}
          </button>
        </div>

        <div className="grid-4 section-gap">
          <div className="field"><label htmlFor="be-s">One-time setup (min)</label><input id="be-s" type="number" min={0} className="input num" value={setup} onChange={(e) => setSetup(Math.max(0, Number(e.target.value) || 0))} /></div>
          <div className="field"><label htmlFor="be-v">One-time validation (min)</label><input id="be-v" type="number" min={0} className="input num" value={validation} onChange={(e) => setValidation(Math.max(0, Number(e.target.value) || 0))} /></div>
          <div className="field"><label htmlFor="be-o">Overhead each occurrence (min)</label><input id="be-o" type="number" min={0} className="input num" value={overhead} onChange={(e) => setOverhead(Math.max(0, Number(e.target.value) || 0))} /></div>
          <div className="field"><label htmlFor="be-m">Chance a check is missed (%)</label><input id="be-m" type="range" min={0} max={100} value={missPct} onChange={(e) => setMissPct(Number(e.target.value))} aria-valuetext={`${missPct} percent`} /><span className="num">{missPct}%</span></div>
        </div>

        <div className="row section-gap" style={{ gap: 8, alignItems: 'end' }}>
          <div className="field" style={{ maxWidth: 280 }}>
            <label htmlFor="be-manual">Manual comparator (4 comma-separated min)</label>
            <input
              id="be-manual"
              className="input num"
              placeholder={be?.perOccurrence?.manual.join(', ') ?? '85, 85, 85, 310'}
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
            />
          </div>
          <button type="button" className="btn btn--sm" onClick={applyManualComparator}>Compare manual</button>
          {manualApplied ? (
            <button type="button" className="btn btn--subtle btn--sm" onClick={() => { setManualApplied(null); setManualInput(''); setManualMsg(null); }}>
              Use default comparator
            </button>
          ) : null}
          {!isSample && manualApplied && view.actorRoles.includes('COORDINATOR') ? (
            <button type="button" className="btn btn--indigo btn--sm" disabled={busy} onClick={() => void lockManualComparator()}>
              Lock prospectively
            </button>
          ) : null}
        </div>
        {manualMsg ? <p className="muted" role="status">{manualMsg}</p> : null}

        {be && economics ? (
          <>
            <p
              className={`callout section-gap ${economics.winner === 'TARGETED' ? 'callout--success' : economics.winner === 'MANUAL' ? 'callout--warn' : 'callout--danger'}`}
              role="status"
              data-testid="break-even-note"
            >
              <strong>
                {be.breakEven.netVsAlternative >= 0
                  ? `Saves ${formatMinutes(be.breakEven.netVsAlternative)} over the strongest manual alternative`
                  : `Costs ${formatMinutes(-be.breakEven.netVsAlternative)} more than the strongest manual alternative`}
              </strong>{' '}
              over {be.breakEven.points.length} occurrences. Against today’s work it{' '}
              {be.breakEven.netVsOriginal >= 0
                ? `saves ${formatMinutes(be.breakEven.netVsOriginal)}`
                : `costs ${formatMinutes(-be.breakEven.netVsOriginal)} more`}
              . {economics.recommendationText} {be.breakEven.note}
            </p>
            <BreakEvenChart be={be.breakEven} />
            <table className="data-table section-gap" style={{ width: '100%' }}>
              <caption className="sr-only">Cumulative staff-minutes</caption>
              <thead><tr><th scope="col">Occurrence</th><th scope="col" className="num">Targeted plan</th><th scope="col" className="num">Manual alternative</th><th scope="col" className="num">Today’s work</th></tr></thead>
              <tbody>{be.breakEven.points.map((p) => <tr key={p.occurrence}><th scope="row">{p.label}</th><td className="num">{p.targetedCumulative}</td><td className="num">{p.alternativeCumulative}</td><td className="num">{p.originalCumulative}</td></tr>)}</tbody>
            </table>

            {economics.reversalTriggers.length > 0 ? (
              <div className="section-gap">
                <strong>Break-even thresholds &amp; reversal triggers</strong>
                <ul>
                  {economics.reversalTriggers.map((t) => (
                    <li key={t.driver}>
                      <strong>{t.driver}:</strong> crosses at {t.threshold} (current {t.currentValue}, margin {t.margin}) — {t.outcomeIfCrossed}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {economics.roleShifts.length > 0 ? (
              <details className="disclosure section-gap">
                <summary>Role-level effort shifts ({economics.roleShifts.length} people)</summary>
                <table className="data-table" style={{ width: '100%', marginTop: 6 }}>
                  <thead><tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col" className="num">Today</th><th scope="col" className="num">Proposed</th><th scope="col" className="num">Change</th><th scope="col">Shift</th></tr></thead>
                  <tbody>
                    {economics.roleShifts.map((rs) => (
                      <tr key={rs.actorId}>
                        <th scope="row">{rs.displayName}</th>
                        <td>{rs.role.toLowerCase()}</td>
                        <td className="num">{rs.baselineMinutes}</td>
                        <td className="num">{rs.proposedMinutes}</td>
                        <td className="num">{formatDelta(rs.deltaMinutes)}</td>
                        <td>{rs.classification.toLowerCase()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            ) : null}

            {robustness ? (
              <details className="disclosure section-gap" data-testid="robustness-sweep">
                <summary>Sensitivity stress test (seed {robustness.seed}, {robustness.iterations} generated scenarios)</summary>
                <div className="grid-3 section-gap">
                  <div className="kpi"><div className="kpi__label">Targeted wins / ties</div><div className="kpi__value num" style={{ fontSize: 18 }}>{robustness.targetedWinShare}%</div></div>
                  <div className="kpi"><div className="kpi__label">Manual wins</div><div className="kpi__value num" style={{ fontSize: 18 }}>{robustness.manualWinShare}%</div></div>
                  <div className="kpi"><div className="kpi__label">Net vs manual (P10 / P50 / P90)</div><div className="kpi__value num" style={{ fontSize: 16 }}>{robustness.netVsManualP10} / {robustness.netVsManualP50} / {robustness.netVsManualP90} min</div></div>
                </div>
                <p className="muted" style={{ marginTop: 6 }}>{robustness.distribution} {robustness.limits}</p>
              </details>
            ) : null}
          </>
        ) : (
          <p className="muted">{forecastError || 'Calculating…'}</p>
        )}
      </section>

      <section className="card" aria-labelledby="eff-h">
        <h2 id="eff-h" className="card__title">Record effort</h2>
        <p className="card__subtitle">Include setup, parallel validation, recurring work, coordination, corrections and recovery. A person’s entry is a self-report; only an import from Jira can be marked as a verified worklog.</p>
        {!isSample ? <label>Occurrence<input className="input" type="date" value={cycleKey} onChange={(e) => { setDate(e.target.value); setPreview(''); }} /></label> : null}
        <form onSubmit={(e) => void add(e)} className="grid-4 section-gap" style={{ alignItems: 'end' }}>
          <div className="field"><label htmlFor="eff-phase">Phase</label>
            <select id="eff-phase" className="select" value={phase} onChange={(e) => setPhase(e.target.value as Phase)}>
              {(['BASELINE_ESTIMATE', 'SETUP', 'PARALLEL', 'RECURRING', 'RECOVERY', 'CORRECTION', 'COORDINATION', 'MAINTENANCE'] as Phase[]).map((p) => <option key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase().replace('_', ' ')}</option>)}
            </select></div>
          <div className="field"><label htmlFor="eff-cat">Kind</label>
            <select id="eff-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
              <option value="OBSERVED">Observed</option><option value="ESTIMATED">Estimated</option><option value="MODELED">Modeled</option>
            </select></div>
          <div className="field"><label htmlFor="eff-min">Minutes</label><input id="eff-min" type="number" min={0} max={10000} className="input num" value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-describedby="eff-help" /><div id="eff-help" className="muted">0 means nothing was spent, which is different from not recorded.</div></div>
          <div className="field"><label htmlFor="eff-note">Note (optional)</label><input id="eff-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <button type="submit" className="btn btn--primary" disabled={busy} data-testid="add-effort-btn">Add entry</button>
        </form>
        {!isSample && view.actorRoles.includes('COORDINATOR') ? (
          <details className="disclosure section-gap"><summary>Import Jira worklogs for {cycleKey}</summary>
            <label>Issue for {phase.toLowerCase()}<select className="select" value={issue} onChange={(e) => { setIssue(e.target.value); setPreview(''); }}>
              <option value="">Choose an issue</option>
              {config.subjects.map((s) => <option key={s.id} value={s.id}>{s.key}</option>)}
              {view.trial?.actionIntents.filter((a) => a.externalIssueId && a.status === 'VERIFIED').map((a) => <option key={a.actionId} value={a.externalIssueId}>{a.externalIssueKey}</option>)}
            </select></label>
            <button className="btn" disabled={!issue || busy} onClick={async () => {
              const r = await read<{ from: string; to: string; minutes: number; restricted: number; corrected: number; missing: number; previewDigest: string }>('importWorklogs', { cycleKey, commandId: 'preview-' + Date.now(), previewOnly: true, mappings: [{ issueId: issue, phase }] });
              if (r.ok) { setDigest(r.data.previewDigest); setPreview([issue, phase, cycleKey].join('|') + ' · ' + r.data.from + ' through ' + r.data.to + ' · ' + r.data.minutes + ' min · restricted entries skipped ' + r.data.restricted + ' · corrections ' + r.data.corrected + ' · no longer visible (withhold) ' + r.data.missing); }
              else setFormErr(r.error.message);
            }}>Preview import</button>
            {preview.startsWith([issue, phase, cycleKey].join('|') + ' · ') ? (
              <p>{preview.substring(preview.indexOf(' · ') + 3)} <button className="btn" onClick={async () => {
                const r = await run('importWorklogs', { cycleKey, previewDigest: digest, mappings: [{ issueId: issue, phase }] }, 'Worklogs checked and imported.');
                if (r.ok) setPreview(''); else if (!r.stale) setFormErr(r.error.message);
              }}>Import visible entries</button></p>
            ) : null}
          </details>
        ) : null}
        {formErr ? <div className="callout callout--danger" role="alert">{formErr}</div> : null}
        {effortEntries.length > 0 ? (
          <table className="data-table section-gap" style={{ width: '100%' }}>
            <caption className="sr-only">Effort entries</caption>
            <thead><tr><th scope="col">Cycle</th><th scope="col">Person</th><th scope="col">Phase</th><th scope="col">Kind</th><th scope="col">Minutes</th><th scope="col">Source</th></tr></thead>
            <tbody>{effortEntries.map((e) => <tr key={e.id}><td className="num">{e.cycleKey}</td><td>{actorShortName(config.participants, e.actorId).split(' (')[0]}</td><td>{e.phase.toLowerCase()}</td><td>{e.category.toLowerCase()}</td><td className="num">{e.minutes}</td><td className="muted">{e.evidenceQuality === 'VERIFIED_WORKLOG' ? 'Jira worklog' : e.evidenceQuality.toLowerCase().replace('_', ' ')}</td></tr>)}</tbody>
          </table>
        ) : <p className="muted section-gap">Nothing recorded yet.</p>}
      </section>

      {cycleHistory.length > 0 ? (
        <section className="card" aria-labelledby="ch-h">
          <h2 id="ch-h" className="card__title">Prior cycles</h2>
          <p className="muted">Completed, expired and restored cycles all stay visible, including failed ones.</p>
          <table className="data-table" style={{ width: '100%' }}>
            <caption className="sr-only">Cycle history</caption>
            <thead><tr><th scope="col">Cycle</th><th scope="col">Outcome</th><th scope="col">Assigned / acknowledged / on time / contacted</th><th scope="col">Recorded</th></tr></thead>
            <tbody>{cycleHistory.map((c) => <tr key={`${c.cycleKey}-${c.revision}`}><th scope="row" className="num">{c.cycleKey}</th><td>{c.disposition.toLowerCase()}</td><td>{c.assigned} / {c.acknowledged} / {c.onTime} / {c.contacted}</td><td className="num">{formatIsoShort(c.recordedAt)}</td></tr>)}</tbody>
          </table>
        </section>
      ) : null}

      <details className="card disclosure">
        <summary>Diagnostics and audit trail ({auditEvents.length})</summary>
        <table className="data-table" style={{ width: '100%' }}>
          <thead><tr><th scope="col">Rev</th><th scope="col">Operation</th><th scope="col">Person</th><th scope="col">Result</th><th scope="col">Summary</th><th scope="col">Time</th></tr></thead>
          <tbody>{auditEvents.slice(0, 40).map((a) => <tr key={a.id}><td className="num">{a.revision}.{a.ordinal}</td><td className="mono">{a.operation}</td><td>{actorShortName(config.participants, a.actorId).split(' (')[0]}</td><td>{a.result}</td><td>{a.summary}</td><td className="num">{formatIsoShort(a.occurredAt)}</td></tr>)}</tbody>
        </table>
        {view.trial ? <p className="mono muted">Plan {view.trial.planHash.slice(0, 16)} · engine {view.planResult.engineVersion}</p> : null}
      </details>
    </div>
  );
}
