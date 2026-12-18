import { useState } from 'react';
import type { Role } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { actorShortName, formatDelta, formatIsoShort, formatMinutes } from '../utils/format.js';

interface ImpactViewProps {
  view: ReviewViewPayload;
  onRecordEffort: (input: {
    cycleKey: string;
    sourceKey: string;
    role: Role;
    phase: 'SETUP' | 'PARALLEL' | 'RECURRING' | 'RECOVERY' | 'CORRECTION' | 'COORDINATION' | 'MAINTENANCE';
    category: 'ESTIMATED' | 'MODELED' | 'OBSERVED';
    minutes: number;
    evidenceQuality: 'VERIFIED_WORKLOG' | 'SELF_REPORTED' | 'ESTIMATE' | 'UNCONFIRMED';
    note: string;
  }) => Promise<void>;
  onGoToTrial: () => void;
  busy: boolean;
}

export function ImpactView({ view, onRecordEffort, onGoToTrial, busy }: ImpactViewProps) {
  const { impact, effortEntries, auditEvents, cycleHistory, chosenComparison, calendarPricing, config } = view;
  const defaultCycle = view.trial?.cycleKey ?? view.periods[view.periods.length - 1]?.localDate ?? view.now.slice(0, 10);

  const [phase, setPhase] = useState<'SETUP' | 'PARALLEL' | 'RECURRING' | 'RECOVERY' | 'CORRECTION' | 'COORDINATION' | 'MAINTENANCE'>('RECURRING');
  const [category, setCategory] = useState<'OBSERVED' | 'ESTIMATED' | 'MODELED'>('OBSERVED');
  const [minutes, setMinutes] = useState('45');
  const [quality, setQuality] = useState<'SELF_REPORTED' | 'VERIFIED_WORKLOG' | 'ESTIMATE' | 'UNCONFIRMED'>('SELF_REPORTED');
  const [note, setNote] = useState('');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const minVal = Math.max(0, Number(minutes) || 0);
    await onRecordEffort({
      cycleKey: defaultCycle,
      sourceKey: `ui:${view.actorId}:${Date.now()}`,
      role: (view.actorRoles[0] as Role | undefined) ?? 'COORDINATOR',
      phase,
      category,
      minutes: minVal,
      evidenceQuality: quality,
      note,
    });
    setNote('');
  };

  const origCalendar = calendarPricing.strategies.find((s) => s.strategyId === 'original')?.totalMinutes ?? 0;
  const manualCalendar = calendarPricing.strategies.find((s) => s.strategyId === 'checks-everywhere')?.totalMinutes ?? 0;
  const targetedCalendar = calendarPricing.proposedTotalMinutes ?? 0;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="card__header">
          <div>
            <h1 className="card__title">Impact review &amp; evidence ledger</h1>
            <p className="card__subtitle">
              Estimates, replay results, and observed outcomes are kept strictly separate. Negative savings are displayed honestly; verified savings are withheld when evidence is incomplete.
            </p>
          </div>
          <button type="button" className="btn" onClick={onGoToTrial}>
            Back to trial
          </button>
        </div>

        <div className="callout callout--info section-gap">
          <strong>No silent renewal:</strong> Completing a trial ends authority for that cycle only. To continue next cycle, open a new approval.
        </div>

        {impact.verifiedSavingsWithheld ? (
          <div className="callout callout--warn section-gap" data-testid="savings-withheld-banner">
            <strong>Verified savings withheld:</strong>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {impact.withheldReasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="grid-3 section-gap">
          <div className="card" style={{ background: 'var(--sub-bg-sunken)' }}>
            <span className="lozenge">1. Modeled estimates</span>
            <h2 className="card__title" style={{ fontSize: 15, marginTop: 8 }}>4-period calendar comparison</h2>
            <p className="muted">Original: <strong className="num">{formatMinutes(origCalendar)}</strong></p>
            <p className="muted">Best manual (checks + close): <strong className="num">{formatMinutes(manualCalendar)}</strong></p>
            <p className="muted">Targeted plan: <strong className="num">{formatMinutes(targetedCalendar)}</strong></p>
            <p style={{ margin: '6px 0 0', fontSize: 13 }}>
              Modeled gross diff: <strong className="num">{formatDelta(origCalendar - targetedCalendar)}</strong><br />
              Modeled vs manual: <strong className="num">{formatDelta(manualCalendar - targetedCalendar)}</strong>
            </p>
          </div>

          <div className="card" style={{ background: 'var(--sub-bg-sunken)' }}>
            <span className="lozenge lozenge--brand">2. Replay results</span>
            <h2 className="card__title" style={{ fontSize: 15, marginTop: 8 }}>Historical validation</h2>
            <p className="muted">
              List matches:{' '}
              <strong className="num">
                {chosenComparison ? `${chosenComparison.matchingListPeriods}/${chosenComparison.totalPeriods}` : 'Unscored'}
              </strong>
            </p>
            <p className="muted">
              Missed required cases: <strong className="num">{impact.missedRequiredCases?.length ?? 'Unknown'}</strong>
              {impact.hasReleaseBlocker ? <span className="lozenge lozenge--danger" style={{ marginLeft: 6 }}>Release blocker</span> : null}
            </p>
            <p className="muted">Unnecessary escalations: <strong className="num">{impact.unnecessaryEscalations?.length ?? 'Unknown'}</strong></p>
          </div>

          <div className="card" style={{ background: 'var(--sub-bg-sunken)' }}>
            <span className="lozenge lozenge--success">3. Observed outcomes</span>
            <h2 className="card__title" style={{ fontSize: 15, marginTop: 8 }}>Trial ledger &amp; follow-ups</h2>
            <p className="muted">All observed trial cost: <strong className="num">{formatMinutes(impact.allTrialCostMinutes)}</strong></p>
            <p className="muted">
              Net time returned (raw): <strong className="num">{impact.rawNetTimeReturnedMinutes === null ? 'Not observed' : formatDelta(impact.rawNetTimeReturnedMinutes)}</strong>
            </p>
            <p className="muted">
              Verified net returned:{' '}
              <strong className="num">
                {impact.verifiedNetTimeReturnedMinutes !== null ? formatDelta(impact.verifiedNetTimeReturnedMinutes) : 'Withheld'}
              </strong>
            </p>
            <p className="muted">
              On-time ack: <strong className="num">{impact.onTimeAcknowledgmentDisplay}</strong>
            </p>
            <p className="muted">
              Assigned: {impact.assignedCount}/{impact.expectedCount ?? '?'} • Contact confirmed: {impact.contactedCount}/{impact.expectedCount ?? '?'}
            </p>
          </div>
        </div>
      </section>

      <section className="card">
        <h2 className="card__title">Record effort entry</h2>
        <p className="card__subtitle">
          Include setup, parallel validation, recurring work, coordination, corrections, and recovery time. Imported worklogs are deduplicated by source key.
        </p>
        <form onSubmit={handleAdd} className="grid-4 section-gap" style={{ alignItems: 'end' }}>
          <div className="field">
            <label htmlFor="eff-phase">Phase</label>
            <select id="eff-phase" className="select" value={phase} onChange={(e) => setPhase(e.target.value as typeof phase)}>
              <option value="SETUP">Setup</option>
              <option value="PARALLEL">Parallel validation</option>
              <option value="RECURRING">Recurring</option>
              <option value="RECOVERY">Recovery</option>
              <option value="CORRECTION">Correction</option>
              <option value="COORDINATION">Coordination</option>
              <option value="MAINTENANCE">Maintenance</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="eff-cat">Category</label>
            <select id="eff-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
              <option value="OBSERVED">Observed</option>
              <option value="ESTIMATED">Estimated</option>
              <option value="MODELED">Modeled</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="eff-min">Minutes</label>
            <input id="eff-min" type="number" min={0} max={10000} className="input num" value={minutes} onChange={(e) => setMinutes(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="eff-qual">Evidence quality</label>
            <select id="eff-qual" className="select" value={quality} onChange={(e) => setQuality(e.target.value as typeof quality)}>
              <option value="SELF_REPORTED">Self-reported</option>
              <option value="VERIFIED_WORKLOG">Verified worklog</option>
              <option value="ESTIMATE">Estimate</option>
              <option value="UNCONFIRMED">Unconfirmed</option>
            </select>
          </div>
          <div className="field" style={{ gridColumn: '1 / -2' }}>
            <label htmlFor="eff-note">Note (optional)</label>
            <input id="eff-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Coordinator ran history review" />
          </div>
          <button type="submit" className="btn btn--primary" disabled={busy} data-testid="add-effort-btn">
            Add entry
          </button>
        </form>

        {effortEntries.length > 0 ? (
          <div className="table-wrap section-gap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Cycle</th>
                  <th>Person</th>
                  <th>Phase</th>
                  <th>Category</th>
                  <th>Minutes</th>
                  <th>Quality</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {effortEntries.map((e) => (
                  <tr key={e.id}>
                    <td className="num">{e.cycleKey}</td>
                    <td>{actorShortName(config.participants, e.actorId).split(' (')[0]}</td>
                    <td>{e.phase}</td>
                    <td><span className="lozenge">{e.category}</span></td>
                    <td className="num">{e.minutes}</td>
                    <td><span className="muted">{e.evidenceQuality}</span></td>
                    <td>{e.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted section-gap">No effort entries recorded yet.</p>
        )}
      </section>

      {cycleHistory.length > 0 ? (
        <section className="card">
          <h2 className="card__title">Completed &amp; restored cycle history</h2>
          <div className="table-wrap section-gap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Cycle</th>
                  <th>Revision</th>
                  <th>Disposition</th>
                  <th>Plan hash</th>
                  <th>Recorded at</th>
                </tr>
              </thead>
              <tbody>
                {cycleHistory.map((c, i) => (
                  <tr key={i}>
                    <td className="num">{c.cycleKey}</td>
                    <td className="num">{c.revision}</td>
                    <td><span className="lozenge">{c.disposition}</span></td>
                    <td className="mono">{c.planHash.slice(0, 14)}…</td>
                    <td className="num">{formatIsoShort(c.recordedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="card">
        <h2 className="card__title">Redacted audit trail ({auditEvents.length})</h2>
        {auditEvents.length === 0 ? (
          <p className="muted section-gap">No mutations logged yet.</p>
        ) : (
          <div className="table-wrap section-gap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Rev</th>
                  <th>Operation</th>
                  <th>Actor</th>
                  <th>Scope</th>
                  <th>Result</th>
                  <th>Summary</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {auditEvents.slice(0, 25).map((a) => (
                  <tr key={a.id}>
                    <td className="num">{a.revision}.{a.ordinal}</td>
                    <td className="mono">{a.operation}</td>
                    <td>{actorShortName(config.participants, a.actorId).split(' (')[0]}</td>
                    <td>{a.changedScope}</td>
                    <td><span className={`lozenge ${a.result === 'OK' ? 'lozenge--success' : 'lozenge--warn'}`}>{a.result}</span></td>
                    <td>{a.summary}</td>
                    <td className="num">{formatIsoShort(a.occurredAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
