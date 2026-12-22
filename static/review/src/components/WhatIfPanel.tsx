import { useEffect, useRef, useState } from 'react';
import type { EventRecord, SourceOrigin, WhatIfOverride } from '@subtract/contracts';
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
  eventOverrides: [],
  addedEvents: [],
  unavailableActors: [],
  forceCloseDates: [],
  requestChanges: [],
};

interface SavedBranch {
  id: string;
  label: string;
  override: WhatIfOverride;
  recurringMinutes: number | null;
  fourOccurrenceMinutes: number | null;
  proofStatus: string;
  uncoveredCount: number;
}

function isDraft(o: WhatIfOverride): boolean {
  return (
    o.assumeAllIndependent ||
    Object.keys(o.sourceOrigins).length +
      Object.keys(o.stepMinutes).length +
      Object.keys(o.stepAvailable).length +
      Object.keys(o.requirementActive).length +
      Object.keys(o.requirementCadence).length +
      Object.keys(o.forcedChoices).length +
      Object.keys(o.routeConfirmed).length >
      0 ||
    o.missingReplyKeys.length > 0 ||
    o.eventOverrides.length > 0 ||
    o.addedEvents.length > 0 ||
    o.unavailableActors.length > 0 ||
    o.forceCloseDates.length > 0 ||
    o.requestChanges.length > 0 ||
    typeof o.forceClose === 'boolean'
  );
}

/** Generic break-the-recommendation studio: every control comes from the routine's own steps, rules, people, and requirements. */
export function WhatIfPanel() {
  const { view, read, run, busy } = useActions();
  const [ov, setOv] = useState<WhatIfOverride>(EMPTY);
  const [draft, setDraft] = useState<ReviewViewPayload | null>(null);
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [past, setPast] = useState<WhatIfOverride[]>([]);
  const [future, setFuture] = useState<WhatIfOverride[]>([]);
  const [branches, setBranches] = useState<SavedBranch[]>([]);
  const [branchLabel, setBranchLabel] = useState('');
  const [reqFilter, setReqFilter] = useState('');
  const [eventSubjectId, setEventSubjectId] = useState('');
  const [eventNewValue, setEventNewValue] = useState('');
  const [eventTime, setEventTime] = useState('');
  const seq = useRef(0);
  const reviewId = view?.reviewId;

  useEffect(() => {
    ++seq.current;
    setPending(false);
    setOv(EMPTY);
    setDraft(null);
    setErr(null);
    setPast([]);
    setFuture([]);
    setBranches([]);
  }, [reviewId, view?.config.version]);

  const sendPreview = async (next: WhatIfOverride) => {
    setErr(null);
    if (!isDraft(next)) {
      ++seq.current;
      setPending(false);
      setDraft(null);
      return;
    }
    const mine = ++seq.current;
    setPending(true);
    const res = await read<ReviewViewPayload>('rehearse', { overrides: next });
    // Out-of-order answers from earlier edits or prior resets are ignored.
    if (mine !== seq.current) return;
    setPending(false);
    if (res.ok) setDraft(res.data);
    else setErr(res.error.message);
  };

  const apply = (next: WhatIfOverride, opts?: { recordHistory?: boolean }) => {
    if (opts?.recordHistory !== false) {
      setPast((p) => [...p.slice(-19), ov]);
      setFuture([]);
    }
    setOv(next);
    void sendPreview(next);
  };

  const reset = () => {
    ++seq.current;
    setPending(false);
    setErr(null);
    setPast((p) => (isDraft(ov) ? [...p.slice(-19), ov] : p));
    setFuture([]);
    setOv(EMPTY);
    setDraft(null);
  };

  const undo = () => {
    if (past.length === 0) return;
    const prev = past[past.length - 1]!;
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [ov, ...f.slice(0, 19)]);
    setOv(prev);
    void sendPreview(prev);
  };

  const redo = () => {
    if (future.length === 0) return;
    const next = future[0]!;
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-19), ov]);
    setOv(next);
    void sendPreview(next);
  };

  if (!view) return null;
  const cfg = view.config;
  const saved = view.savedCalendarPricing;
  const shown = draft ?? view;
  const dirty = isDraft(ov);
  const isCoord = view.actorRoles.includes('COORDINATOR');
  const latestPeriod = view.periods[view.periods.length - 1];
  const patch = {
    sourceOrigins: ov.sourceOrigins,
    stepMinutes: ov.stepMinutes,
    stepAvailable: ov.stepAvailable,
    requirementActive: ov.requirementActive,
    requirementCadence: ov.requirementCadence,
  };

  const saveBranch = () => {
    const label = branchLabel.trim() || `Branch ${branches.length + 1}`;
    const chosen = shown.planResult.chosenPlan;
    const entry: SavedBranch = {
      id: `br-${Date.now().toString(36)}-${branches.length}`,
      label,
      override: JSON.parse(JSON.stringify(ov)) as WhatIfOverride,
      recurringMinutes: chosen?.recurringMinutes ?? null,
      fourOccurrenceMinutes: shown.calendarPricing.proposedTotalMinutes ?? null,
      proofStatus: shown.planResult.proofStatus,
      uncoveredCount: shown.planResult.bestRejectedShortcut?.coverage.uncoveredRequirements.length ?? 0,
    };
    setBranches((b) => [...b, entry]);
    setBranchLabel('');
  };

  const addSyntheticEvent = (subjectOverride?: string, whenIso?: string, newVal?: string) => {
    const subjectId = subjectOverride || eventSubjectId || cfg.subjects[0]?.id;
    if (!subjectId) return;
    const field = cfg.fieldMap.trackedDateFieldId;
    const iso = (whenIso || eventTime || latestPeriod?.cutoff || view.now).trim();
    const val = (newVal || eventNewValue || '2026-12-31').trim();
    const ev: EventRecord = {
      id: `wi-ev-${Date.now().toString(36)}-${ov.addedEvents.length}`,
      subjectId,
      source: 'what-if-preview',
      sourceRevision: 'preview-1',
      entryPosition: ov.addedEvents.length,
      sourceSequence: ov.addedEvents.length,
      isIndependentAbsoluteObservation: false,
      field,
      oldValue: null,
      newValue: val,
      observableAt: iso,
      recordedAt: view.now,
    };
    apply({ ...ov, addedEvents: [...ov.addedEvents, ev] });
    setEventNewValue('');
  };

  const toggleMissingReply = (key: string) => {
    const has = ov.missingReplyKeys.includes(key);
    const next = has ? ov.missingReplyKeys.filter((k) => k !== key) : [...ov.missingReplyKeys, key];
    apply({ ...ov, missingReplyKeys: next });
  };

  const toggleUnavailableActor = (actorId: string) => {
    const has = ov.unavailableActors.includes(actorId);
    const next = has ? ov.unavailableActors.filter((id) => id !== actorId) : [...ov.unavailableActors, actorId];
    apply({ ...ov, unavailableActors: next });
  };

  const toggleForceCloseDate = (date: string) => {
    const has = ov.forceCloseDates.includes(date);
    const next = has ? ov.forceCloseDates.filter((d) => d !== date) : [...ov.forceCloseDates, date];
    apply({ ...ov, forceCloseDates: next });
  };

  const challengeScope = cfg.scopes.find((s) => s.id === 'west') ?? cfg.scopes[0];
  const challengeOwner = cfg.participants.find((p) => p.actorId === challengeScope?.ownerId) ?? cfg.participants[0];
  const challengeSubject = cfg.subjects.find((s) => s.scope === challengeScope?.id) ?? cfg.subjects[0];
  const filteredReqs = cfg.requirements.filter(
    (r) => !reqFilter.trim() || r.label.toLowerCase().includes(reqFilter.trim().toLowerCase()),
  );

  return (
    <div className="stack" style={{ gap: 16 }} data-testid="what-if-panel">
      <section className="card" aria-labelledby="wi-h">
        <div className="card__header">
          <div>
            <h2 id="wi-h" className="card__title">Break the recommendation</h2>
            <p className="card__subtitle">
              Challenge any assumption to see what changes or breaks. <strong>Sandbox only — never grants approval or owner consent.</strong> Save an assumption patch as a new version when ready.
            </p>
          </div>
          <div className="row">
            <button type="button" className="btn btn--sm" disabled={past.length === 0 || busy} onClick={undo} data-testid="wi-undo-btn">Undo</button>
            <button type="button" className="btn btn--sm" disabled={future.length === 0 || busy} onClick={redo} data-testid="wi-redo-btn">Redo</button>
            <button type="button" className="btn btn--sm" disabled={(!dirty && !pending) || busy} onClick={reset} data-testid="wi-reset-btn">Reset</button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={!dirty || busy || !isCoord}
              onClick={async () => {
                const r = await run('saveVersion', { patch, reason: 'Saved what-if assumptions' }, `Saved as version ${cfg.version + 1}.`);
                if (r.ok) {
                  ++seq.current;
                  setPending(false);
                  setOv(EMPTY);
                  setDraft(null);
                  setPast([]);
                  setFuture([]);
                } else if (!r.stale) setErr(r.error.message);
              }}
            >
              Save as version {cfg.version + 1}
            </button>
          </div>
        </div>

        <div className="callout callout--info" role="note" style={{ marginBottom: 10 }}>
          <strong>Try breaking it:</strong>{' '}
          <div className="row" style={{ marginTop: 6, gap: 6 }}>
            {latestPeriod && challengeScope ? (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => toggleMissingReply(`${latestPeriod.key}::${challengeScope.id}`)}
                data-testid="wi-preset-missing-reply"
              >
                Withhold {challengeScope.label} reply
              </button>
            ) : null}
            {challengeOwner ? (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => toggleUnavailableActor(challengeOwner.actorId)}
                data-testid="wi-preset-unavailable"
              >
                Mark {challengeOwner.displayName.split(' (')[0]} unavailable
              </button>
            ) : null}
            {challengeSubject && latestPeriod ? (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  const afterCutoff = new Date(Date.parse(latestPeriod.cutoff) + 30 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
                  addSyntheticEvent(challengeSubject.id, afterCutoff, '2026-12-28');
                }}
                data-testid="wi-preset-after-cutoff"
              >
                Push {challengeSubject.label} edit past cutoff
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => apply({ ...ov, forceClose: ov.forceClose ? undefined : true })}
              data-testid="wi-preset-close"
            >
              Treat occurrence as month-end
            </button>
          </div>
        </div>

        {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}
        <div className="grid-2" aria-live="polite">
          <div className="kpi">
            <div className="kpi__label">Saved plan · four occurrences</div>
            <div className="kpi__value num">{formatMinutes(saved.proposedTotalMinutes)}</div>
            <div className="kpi__meta">Version {cfg.version}</div>
          </div>
          <div className={`kpi ${dirty ? 'kpi--draft' : ''}`}>
            <div className="kpi__label">{dirty ? 'Unsaved scenario' : 'No unsaved scenario'}</div>
            <div className="kpi__value num" data-testid="draft-total">
              {dirty ? (pending ? 'Calculating…' : formatMinutes(shown.calendarPricing.proposedTotalMinutes)) : '—'}
            </div>
            <div className="kpi__meta">
              {dirty && !pending
                ? `${formatDelta((shown.calendarPricing.proposedTotalMinutes ?? 0) - (saved.proposedTotalMinutes ?? 0))} vs saved · best plan ${formatMinutes(shown.planResult.chosenPlan?.recurringMinutes ?? null)} (${
                    shown.planResult.proofStatus === 'OPTIMAL'
                      ? 'proved smallest'
                      : shown.planResult.proofStatus === 'BEST_FOUND'
                        ? 'best found so far'
                        : shown.planResult.proofStatus === 'INFEASIBLE'
                          ? 'no supported plan'
                          : 'not resolved'
                  })`
                : ' '}
            </div>
          </div>
        </div>

        <div className="row section-gap" style={{ gap: 8 }}>
          <input
            type="text"
            className="input"
            style={{ maxWidth: 260 }}
            aria-label="Branch name"
            placeholder="Name this branch (e.g. West unavailable)"
            value={branchLabel}
            onChange={(e) => setBranchLabel(e.target.value)}
          />
          <button type="button" className="btn btn--indigo btn--sm" disabled={pending} onClick={saveBranch} data-testid="wi-save-branch-btn">
            Save branch to compare
          </button>
        </div>

        {branches.length > 0 ? (
          <table className="data-table section-gap" style={{ width: '100%' }} data-testid="wi-branches-table">
            <caption className="sr-only">Saved what-if branches compared side by side</caption>
            <thead>
              <tr>
                <th scope="col">Branch</th>
                <th scope="col" className="num">Occurrence cost</th>
                <th scope="col" className="num">Four occurrences</th>
                <th scope="col">Proof</th>
                <th scope="col" className="num">Rejected shortcut gaps</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {branches.map((b) => (
                <tr key={b.id}>
                  <th scope="row">{b.label}</th>
                  <td className="num">{formatMinutes(b.recurringMinutes)}</td>
                  <td className="num">{formatMinutes(b.fourOccurrenceMinutes)}</td>
                  <td>{b.proofStatus.replace(/_/g, ' ').toLowerCase()}</td>
                  <td className="num">{b.uncoveredCount}</td>
                  <td className="row" style={{ gap: 4 }}>
                    <button type="button" className="btn btn--sm" onClick={() => apply(b.override)}>Load</button>
                    <button type="button" className="btn btn--subtle btn--sm" onClick={() => setBranches((all) => all.filter((x) => x.id !== b.id))}>Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}

        {dirty && !pending && shown.calendarPricing ? (
          <table className="data-table section-gap" style={{ width: '100%' }}>
            <caption className="sr-only">Cost by occurrence: saved plan compared with the unsaved scenario</caption>
            <thead>
              <tr>
                <th scope="col">Occurrence</th>
                <th scope="col">Saved</th>
                <th scope="col">Scenario</th>
                <th scope="col">Change</th>
              </tr>
            </thead>
            <tbody>
              {shown.calendarPricing.periods.map((p, i) => (
                <tr key={p.periodKey}>
                  <th scope="row">
                    {p.localDate}
                    {p.isClose ? ' (close)' : ''}
                  </th>
                  <td className="num">{formatMinutes(saved.periods[i]?.proposedMinutes ?? null)}</td>
                  <td className="num">{formatMinutes(p.proposedMinutes)}</td>
                  <td className={`num ${(p.proposedMinutes ?? 0) - (saved.periods[i]?.proposedMinutes ?? 0) !== 0 ? 'diff-add' : 'diff-same'}`}>
                    {formatDelta((p.proposedMinutes ?? 0) - (saved.periods[i]?.proposedMinutes ?? 0))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>

      <section className="card" aria-labelledby="wi-cal">
        <h3 id="wi-cal" className="card__title">Calendar, close dates, and evidence</h3>
        <div className="toggle-row">
          <div>
            <strong>Treat the occurrence as a month-end close</strong>
            <div className="muted">Applies every close-only requirement.</div>
          </div>
          <button
            type="button"
            className={`btn btn--sm ${ov.forceClose ? 'btn--active' : ''}`}
            aria-pressed={Boolean(ov.forceClose)}
            onClick={() => apply({ ...ov, forceClose: ov.forceClose ? undefined : true })}
          >
            {ov.forceClose ? 'Close' : 'Ordinary'}
          </button>
        </div>

        <div className="toggle-row">
          <div>
            <strong>Force close-level rules on specific dates</strong>
            <div className="muted">Check which dates demand full packs inside the four-occurrence window.</div>
          </div>
          <div className="row" style={{ gap: 4 }}>
            {view.periods.slice(-4).map((per) => {
              const active = ov.forceCloseDates.includes(per.localDate);
              return (
                <button
                  key={per.key}
                  type="button"
                  className={`btn btn--sm ${active ? 'btn--active' : ''}`}
                  aria-pressed={active}
                  onClick={() => toggleForceCloseDate(per.localDate)}
                >
                  {per.localDate}
                </button>
              );
            })}
          </div>
        </div>

        {cfg.sourceRules
          .filter((r) => r.field === cfg.fieldMap.trackedDateFieldId)
          .map((r) => {
            const cur = ov.sourceOrigins[r.id] ?? r.origin;
            const owner = cfg.participants.find((p) => p.actorId === r.owner)?.displayName ?? 'the owner';
            return (
              <div key={r.id} className="toggle-row">
                <div>
                  <strong>{cfg.scopes.find((s) => s.id === r.scope)?.label ?? r.scope}: where is the date recorded?</strong>
                  <div className="muted">Only {owner} can confirm. This is a preview of your assumption.</div>
                </div>
                <select
                  aria-label={`Assumption for ${r.scope}`}
                  className="select"
                  style={{ width: 'auto' }}
                  value={cur}
                  onChange={(e) => {
                    const next = { ...ov.sourceOrigins, [r.id]: e.target.value as SourceOrigin };
                    if (e.target.value === r.origin) delete next[r.id];
                    apply({ ...ov, sourceOrigins: next });
                  }}
                >
                  <option value="INDEPENDENT">Independently of the report</option>
                  <option value="REQUIRES_STEP">Only while preparing it</option>
                  <option value="UNKNOWN">Unsure</option>
                </select>
              </div>
            );
          })}
      </section>

      <section className="card" aria-labelledby="wi-faults">
        <h3 id="wi-faults" className="card__title">Replies, people unavailability, and timestamp shifts</h3>
        {latestPeriod ? (
          <div className="stack" style={{ gap: 6, marginBottom: 12 }}>
            <strong>Withhold check reply for {latestPeriod.localDate}</strong>
            <div className="row" style={{ gap: 6 }}>
              {cfg.scopes.map((sc) => {
                const key = `${latestPeriod.key}::${sc.id}`;
                const withheld = ov.missingReplyKeys.includes(key);
                return (
                  <button
                    key={sc.id}
                    type="button"
                    className={`btn btn--sm ${withheld ? 'btn--danger' : ''}`}
                    aria-pressed={withheld}
                    onClick={() => toggleMissingReply(key)}
                  >
                    {sc.label}: {withheld ? 'reply missing' : 'reply allowed'}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="stack" style={{ gap: 6, marginBottom: 12 }}>
          <strong>Participant unavailability</strong>
          <div className="row" style={{ gap: 6 }}>
            {cfg.participants.map((p) => {
              const down = ov.unavailableActors.includes(p.actorId);
              return (
                <button
                  key={p.actorId}
                  type="button"
                  className={`btn btn--sm ${down ? 'btn--danger' : ''}`}
                  aria-pressed={down}
                  onClick={() => toggleUnavailableActor(p.actorId)}
                >
                  {p.displayName.split(' (')[0]}: {down ? 'unavailable' : 'available'}
                </button>
              );
            })}
          </div>
        </div>

        <div className="stack" style={{ gap: 6 }}>
          <strong>Add counterfactual change / shift across cutoff (preview only)</strong>
          <div className="grid-4" style={{ alignItems: 'end' }}>
            <div className="field">
              <label htmlFor="wi-ev-subj">Case</label>
              <select
                id="wi-ev-subj"
                className="select"
                value={eventSubjectId || cfg.subjects[0]?.id || ''}
                onChange={(e) => setEventSubjectId(e.target.value)}
              >
                {cfg.subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.key})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="wi-ev-val">New value</label>
              <input id="wi-ev-val" className="input" placeholder="e.g. 2026-12-28" value={eventNewValue} onChange={(e) => setEventNewValue(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="wi-ev-ts">Observable at (ISO UTC)</label>
              <input
                id="wi-ev-ts"
                className="input mono"
                placeholder={latestPeriod?.cutoff ?? view.now}
                value={eventTime}
                onChange={(e) => setEventTime(e.target.value)}
              />
            </div>
            <button type="button" className="btn btn--sm" onClick={() => addSyntheticEvent()} data-testid="wi-add-event-btn">
              Add preview event
            </button>
          </div>
          {ov.addedEvents.length > 0 ? (
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {ov.addedEvents.map((ev) => (
                <li key={ev.id}>
                  {ev.subjectId}: {ev.field} → {ev.newValue ?? 'unset'} at {ev.observableAt}{' '}
                  <button
                    type="button"
                    className="btn btn--subtle btn--sm"
                    onClick={() => apply({ ...ov, addedEvents: ov.addedEvents.filter((x) => x.id !== ev.id) })}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>

      <section className="card" aria-labelledby="wi-steps">
        <h3 id="wi-steps" className="card__title">Work and who is available</h3>
        <table className="data-table" style={{ width: '100%' }}>
          <caption className="sr-only">Minutes and availability per step</caption>
          <thead>
            <tr>
              <th scope="col">Step</th>
              <th scope="col">Owner</th>
              <th scope="col">Minutes</th>
              <th scope="col">Available</th>
            </tr>
          </thead>
          <tbody>
            {cfg.steps.map((s) => (
              <tr key={s.id}>
                <th scope="row">
                  {s.label}
                  {s.isCurrent ? '' : ' (candidate)'}
                </th>
                <td>{cfg.participants.find((p) => p.actorId === s.owner)?.displayName ?? s.owner}</td>
                <td>
                  <input
                    aria-label={`${s.label} minutes`}
                    type="number"
                    min={0}
                    max={1000}
                    className="input num"
                    style={{ width: 90 }}
                    value={ov.stepMinutes[s.id] ?? s.minutes}
                    onChange={(e) => {
                      const v = Math.max(0, Number(e.target.value) || 0);
                      const next = { ...ov.stepMinutes, [s.id]: v };
                      if (v === s.minutes) delete next[s.id];
                      apply({ ...ov, stepMinutes: next });
                    }}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className={`btn btn--sm ${(ov.stepAvailable[s.id] ?? s.available) ? 'btn--active' : 'btn--danger'}`}
                    aria-pressed={ov.stepAvailable[s.id] ?? s.available}
                    aria-label={`${s.label} availability`}
                    onClick={() => {
                      const cur = ov.stepAvailable[s.id] ?? s.available;
                      const next = { ...ov.stepAvailable, [s.id]: !cur };
                      if (!cur === s.available) delete next[s.id];
                      apply({ ...ov, stepAvailable: next });
                    }}
                  >
                    {(ov.stepAvailable[s.id] ?? s.available) ? 'Available' : 'Unavailable'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card" aria-labelledby="wi-req">
        <div className="row row--between" style={{ marginBottom: 8 }}>
          <h3 id="wi-req" className="card__title">Requirements ({filteredReqs.length}/{cfg.requirements.length})</h3>
          {cfg.requirements.length > 8 ? (
            <input
              type="search"
              className="input"
              style={{ maxWidth: 240 }}
              aria-label="Filter requirements"
              placeholder="Filter requirements…"
              value={reqFilter}
              onChange={(e) => setReqFilter(e.target.value)}
            />
          ) : null}
        </div>
        {filteredReqs.map((r) => {
          const active = ov.requirementActive[r.id] ?? r.active;
          return (
            <div key={r.id} className="toggle-row">
              <div>
                <strong>{r.label}</strong>
                <div className="muted">
                  {r.hardControl ? 'Hard control · ' : ''}
                  {(ov.requirementCadence[r.id] ?? r.cadence).replace('_', ' ').toLowerCase()}
                </div>
              </div>
              <div className="row">
                <select
                  aria-label={`Schedule for ${r.label}`}
                  className="select"
                  style={{ width: 'auto' }}
                  value={ov.requirementCadence[r.id] ?? r.cadence}
                  onChange={(e) => {
                    const next = { ...ov.requirementCadence, [r.id]: e.target.value as 'WEEKLY' | 'MONTHLY_CLOSE' };
                    if (e.target.value === r.cadence) delete next[r.id];
                    apply({ ...ov, requirementCadence: next });
                  }}
                >
                  <option value="WEEKLY">Every occurrence</option>
                  <option value="MONTHLY_CLOSE">Month-end only</option>
                </select>
                <button
                  type="button"
                  className={`btn btn--sm ${active ? 'btn--active' : ''}`}
                  aria-pressed={active}
                  onClick={() => {
                    const next = { ...ov.requirementActive, [r.id]: !active };
                    if (!active === r.active) delete next[r.id];
                    apply({ ...ov, requirementActive: next });
                  }}
                >
                  {active ? 'Required' : 'Not required'}
                </button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
