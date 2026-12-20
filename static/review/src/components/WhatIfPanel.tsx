import { useEffect, useRef, useState } from 'react';
import type { SourceOrigin, WhatIfOverride } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { formatDelta, formatMinutes } from '../utils/format.js';
import { useActions } from './actions.js';

const EMPTY: WhatIfOverride = {
  assumeAllIndependent: false,
  sourceOrigins: {},
  stepMinutes: {},
  stepAvailable: {},
  requirementActive: {},
  requirementCadence: {},
  forcedChoices: {},
  routeConfirmed: {},
  missingReplyKeys: [],
  requestChanges: [],
};

function isDraft(o: WhatIfOverride): boolean {
  return (
    o.assumeAllIndependent ||
    Object.keys(o.sourceOrigins).length + Object.keys(o.stepMinutes).length + Object.keys(o.stepAvailable).length + Object.keys(o.requirementActive).length + Object.keys(o.requirementCadence).length > 0 ||
    typeof o.forceClose === 'boolean'
  );
}

/** Generic what-if: every control comes from the routine's own steps, rules and requirements. */
export function WhatIfPanel() {
  const { view, read, run, busy } = useActions();
  const [ov, setOv] = useState<WhatIfOverride>(EMPTY);
  const [draft, setDraft] = useState<ReviewViewPayload | null>(null);
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);
  const reviewId = view?.reviewId;

  useEffect(() => {
    setOv(EMPTY);
    setDraft(null);
  }, [reviewId, view?.config.version]);

  const apply = async (next: WhatIfOverride) => {
    setOv(next);
    setErr(null);
    if (!isDraft(next)) {
      setDraft(null);
      return;
    }
    const mine = ++seq.current;
    setPending(true);
    const res = await read<ReviewViewPayload>('rehearse', { overrides: next });
    // Out-of-order answers from earlier edits are ignored.
    if (mine !== seq.current) return;
    setPending(false);
    if (res.ok) setDraft(res.data);
    else setErr(res.error.message);
  };

  if (!view) return null;
  const cfg = view.config;
  const saved = view.savedCalendarPricing;
  const shown = draft ?? view;
  const dirty = isDraft(ov);
  const isCoord = view.actorRoles.includes('COORDINATOR');
  const patch = {
    sourceOrigins: ov.sourceOrigins,
    stepMinutes: ov.stepMinutes,
    stepAvailable: ov.stepAvailable,
    requirementActive: ov.requirementActive,
    requirementCadence: ov.requirementCadence,
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card" aria-labelledby="wi-h">
        <div className="card__header">
          <div>
            <h2 id="wi-h" className="card__title">What if…</h2>
            <p className="card__subtitle">Change an assumption to see what it costs. A preview never grants authority. Save it as a new version to make it the plan.</p>
          </div>
          <div className="row">
            <button type="button" className="btn btn--sm" disabled={!dirty || busy} onClick={() => void apply(EMPTY)}>Reset</button>
            <button type="button" className="btn btn--primary btn--sm" disabled={!dirty || busy || !isCoord} onClick={async () => { const r = await run('saveVersion', { patch, reason: 'Saved what-if assumptions' }, `Saved as version ${cfg.version + 1}.`); if (r.ok) { setOv(EMPTY); setDraft(null); } else if (!r.stale) setErr(r.error.message); }}>
              Save as version {cfg.version + 1}
            </button>
          </div>
        </div>
        {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
        <div className="grid-2" aria-live="polite">
          <div className="kpi"><div className="kpi__label">Saved plan · four occurrences</div><div className="kpi__value num">{formatMinutes(saved.proposedTotalMinutes)}</div><div className="kpi__meta">Version {cfg.version}</div></div>
          <div className={`kpi ${dirty ? 'kpi--draft' : ''}`}>
            <div className="kpi__label">{dirty ? 'Unsaved scenario' : 'No unsaved scenario'}</div>
            <div className="kpi__value num" data-testid="draft-total">{dirty ? (pending ? 'Calculating…' : formatMinutes(shown.calendarPricing.proposedTotalMinutes)) : '—'}</div>
            <div className="kpi__meta">{dirty && !pending ? `${formatDelta((shown.calendarPricing.proposedTotalMinutes ?? 0) - (saved.proposedTotalMinutes ?? 0))} vs saved · best plan ${formatMinutes(shown.planResult.chosenPlan?.recurringMinutes ?? null)} (${shown.planResult.proofStatus === 'OPTIMAL' ? 'proved smallest' : shown.planResult.proofStatus === 'BEST_FOUND' ? 'best found so far' : shown.planResult.proofStatus === 'INFEASIBLE' ? 'no supported plan' : 'not resolved'})` : ' '}</div>
          </div>
        </div>
        {dirty && !pending && shown.calendarPricing ? (
          <table className="data-table section-gap" style={{ width: '100%' }}>
            <caption className="sr-only">Cost by occurrence: saved plan compared with the unsaved scenario</caption>
            <thead><tr><th scope="col">Occurrence</th><th scope="col">Saved</th><th scope="col">Scenario</th><th scope="col">Change</th></tr></thead>
            <tbody>{shown.calendarPricing.periods.map((p, i) => (
              <tr key={p.periodKey}>
                <th scope="row">{p.localDate}{p.isClose ? ' (close)' : ''}</th>
                <td className="num">{formatMinutes(saved.periods[i]?.proposedMinutes ?? null)}</td>
                <td className="num">{formatMinutes(p.proposedMinutes)}</td>
                <td className={`num ${((p.proposedMinutes ?? 0) - (saved.periods[i]?.proposedMinutes ?? 0)) !== 0 ? 'diff-add' : 'diff-same'}`}>{formatDelta((p.proposedMinutes ?? 0) - (saved.periods[i]?.proposedMinutes ?? 0))}</td>
              </tr>))}</tbody>
          </table>
        ) : null}
      </section>

      <section className="card" aria-labelledby="wi-cal">
        <h3 id="wi-cal" className="card__title">Calendar and evidence</h3>
        <div className="toggle-row">
          <div><strong>Treat the occurrence as a month-end close</strong><div className="muted">Applies every close-only requirement.</div></div>
          <button type="button" className={`btn btn--sm ${ov.forceClose ? 'btn--active' : ''}`} aria-pressed={Boolean(ov.forceClose)} onClick={() => void apply({ ...ov, forceClose: ov.forceClose ? undefined : true })}>{ov.forceClose ? 'Close' : 'Ordinary'}</button>
        </div>
        {cfg.sourceRules.filter((r) => r.field === cfg.fieldMap.trackedDateFieldId).map((r) => {
          const cur = ov.sourceOrigins[r.id] ?? r.origin;
          const owner = cfg.participants.find((p) => p.actorId === r.owner)?.displayName ?? 'the owner';
          return (
            <div key={r.id} className="toggle-row">
              <div><strong>{cfg.scopes.find((s) => s.id === r.scope)?.label ?? r.scope}: where is the date recorded?</strong><div className="muted">Only {owner} can confirm. This is a preview of your assumption.</div></div>
              <select aria-label={`Assumption for ${r.scope}`} className="select" style={{ width: 'auto' }} value={cur} onChange={(e) => { const next = { ...ov.sourceOrigins, [r.id]: e.target.value as SourceOrigin }; if (e.target.value === r.origin) delete next[r.id]; void apply({ ...ov, sourceOrigins: next }); }}>
                <option value="INDEPENDENT">Independently of the report</option>
                <option value="REQUIRES_STEP">Only while preparing it</option>
                <option value="UNKNOWN">Unsure</option>
              </select>
            </div>
          );
        })}
      </section>

      <section className="card" aria-labelledby="wi-steps">
        <h3 id="wi-steps" className="card__title">Work and who is available</h3>
        <table className="data-table" style={{ width: '100%' }}>
          <caption className="sr-only">Minutes and availability per step</caption>
          <thead><tr><th scope="col">Step</th><th scope="col">Owner</th><th scope="col">Minutes</th><th scope="col">Available</th></tr></thead>
          <tbody>{cfg.steps.map((s) => (
            <tr key={s.id}>
              <th scope="row">{s.label}{s.isCurrent ? '' : ' (candidate)'}</th>
              <td>{cfg.participants.find((p) => p.actorId === s.owner)?.displayName ?? s.owner}</td>
              <td><input aria-label={`${s.label} minutes`} type="number" min={0} max={1000} className="input num" style={{ width: 90 }} value={ov.stepMinutes[s.id] ?? s.minutes} onChange={(e) => { const v = Math.max(0, Number(e.target.value) || 0); const next = { ...ov.stepMinutes, [s.id]: v }; if (v === s.minutes) delete next[s.id]; void apply({ ...ov, stepMinutes: next }); }} /></td>
              <td><button type="button" className={`btn btn--sm ${(ov.stepAvailable[s.id] ?? s.available) ? 'btn--active' : 'btn--danger'}`} aria-pressed={ov.stepAvailable[s.id] ?? s.available} aria-label={`${s.label} availability`} onClick={() => { const cur = ov.stepAvailable[s.id] ?? s.available; const next = { ...ov.stepAvailable, [s.id]: !cur }; if (!cur === s.available) delete next[s.id]; void apply({ ...ov, stepAvailable: next }); }}>{(ov.stepAvailable[s.id] ?? s.available) ? 'Available' : 'Unavailable'}</button></td>
            </tr>))}</tbody>
        </table>
      </section>

      <section className="card" aria-labelledby="wi-req">
        <h3 id="wi-req" className="card__title">Requirements</h3>
        {cfg.requirements.slice(0, 40).map((r) => {
          const active = ov.requirementActive[r.id] ?? r.active;
          return (
            <div key={r.id} className="toggle-row">
              <div><strong>{r.label}</strong><div className="muted">{r.hardControl ? 'Hard control · ' : ''}{(ov.requirementCadence[r.id] ?? r.cadence).replace('_', ' ').toLowerCase()}</div></div>
              <div className="row">
                <select aria-label={`Schedule for ${r.label}`} className="select" style={{ width: 'auto' }} value={ov.requirementCadence[r.id] ?? r.cadence} onChange={(e) => { const next = { ...ov.requirementCadence, [r.id]: e.target.value as 'WEEKLY' | 'MONTHLY_CLOSE' }; if (e.target.value === r.cadence) delete next[r.id]; void apply({ ...ov, requirementCadence: next }); }}>
                  <option value="WEEKLY">Every occurrence</option>
                  <option value="MONTHLY_CLOSE">Month-end only</option>
                </select>
                <button type="button" className={`btn btn--sm ${active ? 'btn--active' : ''}`} aria-pressed={active} onClick={() => { const next = { ...ov.requirementActive, [r.id]: !active }; if (!active === r.active) delete next[r.id]; void apply({ ...ov, requirementActive: next }); }}>{active ? 'Required' : 'Not required'}</button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
