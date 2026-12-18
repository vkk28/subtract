import { useState } from 'react';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { formatMinutes, formatMinutesBoth } from '../utils/format.js';

interface CostViewProps {
  view: ReviewViewPayload;
  onNext: () => void;
}

export function CostView({ view, onNext }: CostViewProps) {
  const { config, planResult, calendarPricing } = view;
  const isCommercial = config.domain === 'COMMERCIAL';
  const [keepSlide, setKeepSlide] = useState(true);
  const [keepDigest, setKeepDigest] = useState(true);

  const slideStep = config.steps.find((s) => s.id === 'step-orig-slide');
  const digestStep = config.steps.find((s) => s.id === 'step-orig-digest');
  const fullSteps = config.steps.filter((s) => s.kind === 'PREP');
  const fullTotal = fullSteps.reduce((acc, s) => acc + s.minutes, 0);

  const baselineTotal = planResult.baselinePlan.recurringMinutes;
  const currentTotal = isCommercial
    ? (keepSlide ? (slideStep?.minutes ?? 15) : 0) +
      (keepDigest ? (digestStep?.minutes ?? 15) : 0) +
      (keepSlide || keepDigest ? fullTotal : 0)
    : baselineTotal;
  const incrementalSaving = baselineTotal - currentTotal;
  const inputsStillRequired = isCommercial ? keepSlide || keepDigest : true;
  const needingAudience = keepSlide && !keepDigest ? 'Leadership still needs them.' : !keepSlide && keepDigest ? 'Operations still needs them.' : 'Both Leadership and Operations need them.';

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="card__header">
          <div>
            <span className="lozenge lozenge--brand">Shared cost inspection</span>
            <h1 className="hero-metric" data-testid="baseline-hero-cost">
              {isCommercial ? `${formatMinutes(currentTotal)} each Friday` : `${formatMinutes(baselineTotal)} per cycle`}
            </h1>
            <p className="card__subtitle">
              {incrementalSaving > 0
                ? `Saving ${formatMinutes(incrementalSaving)} vs ${formatMinutes(baselineTotal)} baseline (${baselineTotal} → ${currentTotal} min).`
                : 'Total recurring person-minutes across all kept steps (counted once per shared prerequisite).'}
            </p>
          </div>
          <button type="button" className="btn btn--primary" onClick={onNext} data-testid="cost-next-btn">
            Next: Rehearse removal
          </button>
        </div>

        {isCommercial ? (
          <div className="grid-2 section-gap">
            <div className="stack">
              <h2 className="card__title" style={{ fontSize: 14 }}>Original weekly outputs</h2>
              <p className="muted">Toggle an output off to see why dropping one report barely moves total effort.</p>

              <div className={`toggle-row ${keepSlide ? 'toggle-row--active' : ''}`}>
                <div>
                  <strong>Leadership slide</strong>
                  <div className="muted">Compiled by Sam • {slideStep?.minutes ?? 15} min</div>
                </div>
                <button
                  type="button"
                  className={`btn btn--sm ${keepSlide ? 'btn--active' : ''}`}
                  aria-pressed={keepSlide}
                  onClick={() => setKeepSlide((v) => !v)}
                  data-testid="toggle-slide-btn"
                >
                  {keepSlide ? 'Keep' : 'Drop'}
                </button>
              </div>

              <div className={`toggle-row ${keepDigest ? 'toggle-row--active' : ''}`}>
                <div>
                  <strong>Operations digest</strong>
                  <div className="muted">Compiled by Jordan • {digestStep?.minutes ?? 15} min</div>
                </div>
                <button
                  type="button"
                  className={`btn btn--sm ${keepDigest ? 'btn--active' : ''}`}
                  aria-pressed={keepDigest}
                  onClick={() => setKeepDigest((v) => !v)}
                  data-testid="toggle-digest-btn"
                >
                  {keepDigest ? 'Keep' : 'Drop'}
                </button>
              </div>

              <div className="kpi">
                <div className="kpi__label">Incremental saving vs total</div>
                <div className="kpi__value" data-testid="incremental-saving">
                  {formatMinutes(incrementalSaving)} saved
                </div>
                <div className="kpi__meta">
                  {currentTotal} min remaining of {baselineTotal} min ({Math.round((incrementalSaving / baselineTotal) * 100)}%)
                </div>
              </div>
            </div>

            <div className="stack">
              <h2 className="card__title" style={{ fontSize: 14 }}>
                Shared regional inputs ({fullSteps.length})
              </h2>
              {inputsStillRequired ? (
                <div className="callout callout--warn" data-testid="shared-inputs-reason">
                  <strong>All {fullSteps.length} regional inputs stay active.</strong> {needingAudience}
                </div>
              ) : (
                <div className="callout callout--danger">
                  <strong>Both original outputs are off.</strong> Replace them with a shared reviewed list in the next step so neither audience loses coverage.
                </div>
              )}
              {fullSteps.map((s) => (
                <div key={s.id} className={`toggle-row ${inputsStillRequired ? 'toggle-row--active' : ''}`} data-testid={`input-row-${s.scope}`}>
                  <div>
                    <strong>{s.label}</strong>
                    <div className="muted">{s.minutes} min • effort counted once (shared)</div>
                  </div>
                  <span className={`lozenge ${inputsStillRequired ? 'lozenge--warn' : ''}`}>
                    {inputsStillRequired ? 'Active' : 'Unrequired'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="table-wrap section-gap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Kind</th>
                  <th>Recurring effort</th>
                  <th>In baseline</th>
                </tr>
              </thead>
              <tbody>
                {config.steps.map((s) => (
                  <tr key={s.id}>
                    <td><strong>{s.label}</strong><div className="muted">{s.description}</div></td>
                    <td><span className="lozenge">{s.kind}</span></td>
                    <td className="num">{formatMinutes(s.minutes)}</td>
                    <td>{s.isCurrent ? 'Yes' : 'Proposed option'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card__header">
          <div>
            <h2 className="card__title">
              {calendarPricing.count}-period calendar pricing ({calendarPricing.periods[0]?.localDate} to{' '}
              {calendarPricing.periods[calendarPricing.periods.length - 1]?.localDate})
            </h2>
            <p className="card__subtitle">
              Includes monthly close obligations (last Friday of the month requires all five detailed packs for Finance).
              Compare against both the original routine and a good manual alternative.
            </p>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table" data-testid="calendar-pricing-table">
            <thead>
              <tr>
                <th>Strategy</th>
                {calendarPricing.periods.map((p) => (
                  <th key={p.periodKey} className="num">
                    {p.localDate.slice(5)}{p.isClose ? ' (Close)' : ''}
                  </th>
                ))}
                <th className="num">Total</th>
                <th className="num">Extra vs targeted</th>
              </tr>
            </thead>
            <tbody>
              {calendarPricing.strategies.map((st) => {
                const isTargeted = st.strategyId === 'targeted';
                return (
                  <tr key={st.strategyId} className={isTargeted ? 'is-highlight' : undefined}>
                    <td><strong>{st.label}</strong></td>
                    {st.perPeriodMinutes.map((m, i) => (
                      <td key={i} className="num">{m} min</td>
                    ))}
                    <td className="num"><strong>{formatMinutesBoth(st.totalMinutes)}</strong></td>
                    <td className="num">
                      {isTargeted ? 'Baseline for diff' : st.deltaVsProposed !== null ? `+${formatMinutesBoth(st.deltaVsProposed)}` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {isCommercial ? (
          <div className="callout callout--info section-gap">
            <strong>What does the phrase “every Friday” cost?</strong> Keeping all five detailed packs with a 10-minute snapshot on all four Fridays totals <strong>1,240 min</strong> vs <strong>490 min</strong> for targeted checks plus close — an extra <strong>750 min (12 h 30 min)</strong> across four Fridays.
          </div>
        ) : null}

        <p className="muted section-gap">
          Note: Effort is total staff-minutes across contributors. Elapsed deadline time is tracked separately in the recovery schedule because regional work runs in parallel.
        </p>
      </section>
    </div>
  );
}
