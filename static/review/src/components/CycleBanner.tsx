import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { actorShortName, formatTimeOnly, stateLabel, stateTone } from '../utils/format.js';

interface CycleBannerProps {
  view: ReviewViewPayload;
  onOpenTrial: () => void;
  onRestoreAll: () => void;
  busy: boolean;
}

export function CycleBanner({ view, onOpenTrial, onRestoreAll, busy }: CycleBannerProps) {
  const trial = view.trial;
  if (!trial || view.state === 'DRAFT') return null;

  const signedCount = trial.signatures.filter((s) => s.signedAt && !s.withdrawnAt).length;
  const totalSigs = trial.signatures.length;
  const staged = trial.actionIntents.filter((a) => a.kind === 'STAGE_REVIEW_TASK' || a.kind === 'STAGE_CHECK_TASK');
  const verifiedStaged = staged.filter((a) => a.status === 'VERIFIED').length;
  const tone = stateTone(view.state);
  const bannerMod =
    tone === 'success'
      ? 'cycle-banner--success'
      : tone === 'danger'
        ? 'cycle-banner--danger'
        : tone === 'warn'
          ? 'cycle-banner--warn'
          : '';
  const isTerminal = ['CLOSED', 'RESTORED', 'EXPIRED'].includes(view.state);

  return (
    <div className={`cycle-banner ${bannerMod}`} role="region" aria-label="Active trial cycle status" data-testid="cycle-banner">
      <div className="cycle-banner__inner">
        <div className="row" style={{ gap: 10 }}>
          <span className={`lozenge lozenge--${tone}`}>{stateLabel(view.state)}</span>
          <strong>Cycle {trial.cycleKey}</strong>
          <span className="lozenge">
            {view.environment === 'SAMPLE' ? 'Simulated (no Jira writes)' : 'Authorized Jira writes'}
          </span>
          <span className="muted num">
            Approvals: {signedCount}/{totalSigs}
          </span>
          {staged.length > 0 ? (
            <span className="muted num">
              Staged tasks: {verifiedStaged}/{staged.length} verified
              {staged
                .filter((a) => a.externalIssueKey)
                .map((a) => ` (${a.externalIssueKey})`)
                .join('')}
            </span>
          ) : null}
          <span className="muted">
            Recovery owner: {actorShortName(view.config.participants, trial.recoveryOwnerId).split(' (')[0]}
          </span>
          <span className="muted num">
            Latest fallback: {formatTimeOnly(trial.latestFallbackStart)}
          </span>
        </div>

        <div className="row">
          <button type="button" className="btn btn--sm" onClick={onOpenTrial}>
            Open trial
          </button>
          {!isTerminal ? (
            <button
              type="button"
              className="btn btn--sm btn--danger"
              onClick={onRestoreAll}
              disabled={busy}
              data-testid="banner-restore-btn"
            >
              Restore original work
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
