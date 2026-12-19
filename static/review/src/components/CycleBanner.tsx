import { formatTimeOnly, stateLabel, stateTone } from '../utils/format.js';
import { useActions } from './actions.js';

/** One line for the cycle in progress: where it stands, who has acted, and the next safe step. */
export function CycleBanner() {
  const { view, go } = useActions();
  const trial = view?.trial;
  if (!view || !trial || view.state === 'DRAFT') return null;
  const signed = trial.signatures.filter((s) => s.signedAt && !s.withdrawnAt).length;
  const staged = trial.actionIntents.filter((a) => a.kind === 'STAGE_REVIEW_TASK' || a.kind === 'STAGE_CHECK_TASK');
  const tone = stateTone(view.state);
  const terminal = ['CLOSED', 'RESTORED', 'EXPIRED'].includes(view.state);
  const reverting = Object.values(view.instructions).filter((i) => i.code === 'RESTORED' || i.code === 'SHARED_DEPENDENCY_FAILED').length;
  return (
    <div className={`cycle-banner ${tone === 'success' ? 'cycle-banner--success' : tone === 'danger' ? 'cycle-banner--danger' : tone === 'warn' ? 'cycle-banner--warn' : ''}`} role="region" aria-label="Cycle in progress" data-testid="cycle-banner">
      <div className="cycle-banner__inner">
        <div className="row" style={{ gap: 10 }}>
          <span className={`lozenge lozenge--${tone}`}>{stateLabel(view.state)}</span>
          <strong>Cycle {trial.cycleKey}</strong>
          <span className="muted num">Approvals {signed}/{trial.signatures.length}</span>
          {staged.length > 0 ? <span className="muted num">Tasks verified {staged.filter((a) => a.status === 'VERIFIED').length}/{staged.length}</span> : null}
          {reverting > 0 ? <span className="muted">{reverting} group(s) back on original work</span> : null}
          <span className="muted num">Fallback by {formatTimeOnly(trial.latestFallbackStart)}</span>
        </div>
        <button type="button" className="btn btn--sm" onClick={() => go('trials')}>{terminal ? 'See outcome' : 'Open trial'}</button>
      </div>
    </div>
  );
}
