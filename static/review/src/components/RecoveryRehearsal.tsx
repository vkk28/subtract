import { useState } from 'react';
import { formatIsoShort } from '../utils/format.js';
import { useActions } from './actions.js';

interface RehearsalResult {
  simulated: true;
  jiraWrites: 0;
  grantsLiveAuthority: false;
  claimsVerifiedSavings: false;
  scenario: string;
  simulatedClock: string;
  unsafeAt: string;
  timeRemainingMinutes: number;
  status: string;
  affectedGroups: Array<{ scope: string; label: string; ownerName: string; mustResume: string }>;
  unchangedGroups: Array<{ scope: string; label: string; keptMode: string }>;
  stages: {
    fallbackIssued: boolean;
    ownerNotified: boolean;
    restorationAcknowledged: boolean;
    recoveryVerified: boolean;
  };
  summary: string;
}

type Scenario = 'MISSING_REPLY' | 'CANNOT_VERIFY' | 'SHARED_STEP_FAILED' | 'OWNER_UNAVAILABLE' | 'MISSED_FALLBACK_DEADLINE';

/**
 * Isolated failure & recovery rehearsal (sample mode only).
 * Clearly separates an issued fallback from an acknowledged restoration, and makes
 * Jira writes, verified savings, or live authority impossible.
 */
export function RecoveryRehearsal() {
  const { view, read, isSample } = useActions();
  const [scenario, setScenario] = useState<Scenario>('MISSING_REPLY');
  const [scope, setScope] = useState('');
  const [advance, setAdvance] = useState(15);
  const [acknowledged, setAcknowledged] = useState(false);
  const [result, setResult] = useState<RehearsalResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!view || !isSample) {
    return (
      <section className="card">
        <h2 className="card__title">Rehearse a failure &amp; recovery</h2>
        <p className="muted">Failure rehearsal runs inside the isolated sample workspace so it can never touch live Jira records or grant authority.</p>
      </section>
    );
  }

  const runSim = async (ackOverride?: boolean) => {
    setBusy(true);
    setErr(null);
    const ack = ackOverride ?? acknowledged;
    const r = await read<RehearsalResult>('rehearseFailure', {
      scenario,
      scope: scope || view.config.scopes.find((s) => s.id === 'west')?.id || view.config.scopes[0]?.id,
      advanceMinutes: advance,
      ownerAcknowledged: ack,
    });
    setBusy(false);
    if (r.ok) {
      setResult(r.data);
      setAcknowledged(ack);
    } else setErr(r.error.message);
  };

  return (
    <section className="card stack" style={{ gap: 12 }} data-testid="recovery-rehearsal">
      <div className="row row--between">
        <div>
          <h2 className="card__title">Rehearse a failure &amp; recovery</h2>
          <p className="card__subtitle">Test how Subtract handles a missed reply, shared failure, or late fallback using a simulated clock and simulated roles.</p>
        </div>
        <span className="sample-pill">Simulated · 0 Jira writes</span>
      </div>

      <div className="grid-3">
        <div className="field">
          <label htmlFor="rh-scenario">Failure scenario</label>
          <select id="rh-scenario" className="select" value={scenario} onChange={(e) => { setScenario(e.target.value as Scenario); setAcknowledged(false); }}>
            <option value="MISSING_REPLY">Check reply missing at gate</option>
            <option value="CANNOT_VERIFY">Owner replies “cannot verify”</option>
            <option value="SHARED_STEP_FAILED">Shared delivery step fails</option>
            <option value="OWNER_UNAVAILABLE">Owner / backup unavailable</option>
            <option value="MISSED_FALLBACK_DEADLINE">Missed fallback deadline</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="rh-scope">Affected group</label>
          <select id="rh-scope" className="select" value={scope || view.config.scopes.find((s) => s.id === 'west')?.id || view.config.scopes[0]?.id || ''} onChange={(e) => setScope(e.target.value)}>
            {view.config.scopes.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="rh-clock">Simulated clock offset (minutes)</label>
          <input id="rh-clock" type="number" min={0} max={720} className="input num" value={advance} onChange={(e) => setAdvance(Math.max(0, Number(e.target.value) || 0))} />
        </div>
      </div>

      <div className="row">
        <button type="button" className="btn btn--indigo btn--sm" disabled={busy} onClick={() => void runSim(false)} data-testid="rehearse-run-btn">
          Run failure rehearsal
        </button>
        {result && !result.stages.restorationAcknowledged ? (
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void runSim(true)} data-testid="rehearse-ack-btn">
            Simulate owner acknowledges resumption
          </button>
        ) : null}
      </div>

      {err ? <div className="callout callout--danger" role="alert">{err}</div> : null}

      {result ? (
        <div className="stack" style={{ gap: 10 }} data-testid="rehearse-result">
          <div className={`callout ${result.stages.recoveryVerified ? 'callout--success' : 'callout--warn'}`} role="status">
            <strong>{result.summary}</strong>
            <div className="muted">
              Simulated clock {formatIsoShort(result.simulatedClock)} · Became unsafe at {formatIsoShort(result.unsafeAt)} · Time left: {result.timeRemainingMinutes} min
            </div>
          </div>

          <div className="grid-4">
            <div className="kpi"><div className="kpi__label">1. Fallback issued</div><div className="kpi__value" style={{ fontSize: 16 }}>{result.stages.fallbackIssued ? 'Yes' : 'No'}</div></div>
            <div className="kpi"><div className="kpi__label">2. Owner notified</div><div className="kpi__value" style={{ fontSize: 16 }}>{result.stages.ownerNotified ? 'Yes' : 'No'}</div></div>
            <div className="kpi"><div className="kpi__label">3. Resumption acked</div><div className="kpi__value" style={{ fontSize: 16 }}>{result.stages.restorationAcknowledged ? 'Yes' : 'Pending'}</div></div>
            <div className="kpi"><div className="kpi__label">4. Recovery verified</div><div className="kpi__value" style={{ fontSize: 16 }}>{result.stages.recoveryVerified ? 'Verified (sim)' : 'Not yet'}</div></div>
          </div>

          <div className="subtract-split">
            <div className="subtract-cut--removed">
              <strong>Must resume full work ({result.affectedGroups.length})</strong>
              <ul>
                {result.affectedGroups.map((g) => (
                  <li key={g.scope}><strong>{g.label}</strong> ({g.ownerName}) — {g.mustResume}</li>
                ))}
              </ul>
            </div>
            <div className="subtract-cut__seam" aria-hidden="true" />
            <div className="subtract-cut--retained">
              <strong>Unchanged independent groups ({result.unchangedGroups.length})</strong>
              {result.unchangedGroups.length === 0 ? (
                <p className="muted">None — a shared failure returns every group to full work.</p>
              ) : (
                <ul>
                  {result.unchangedGroups.map((g) => (
                    <li key={g.scope}><strong>{g.label}</strong> — stays {g.keptMode}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <p className="muted">
            Guardrail proof: jiraWrites={result.jiraWrites} · grantsLiveAuthority={String(result.grantsLiveAuthority)} · claimsVerifiedSavings={String(result.claimsVerifiedSavings)}.
          </p>
        </div>
      ) : null}
    </section>
  );
}
