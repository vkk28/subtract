import { ArrowRight, CheckCircle2, ShieldAlert, Users } from 'lucide-react';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import type { TabKey } from './Header.js';
import { formatMinutes } from '../utils/format.js';

interface LandingViewProps {
  view: ReviewViewPayload | null;
  onExploreSample: (scenario?: 'commercial' | 'hr') => void;
  onOpenLive: () => void;
  onNavigate: (tab: TabKey) => void;
  busy: boolean;
}

export function LandingView({ view, onExploreSample, onOpenLive, onNavigate, busy }: LandingViewProps) {
  const baselineMin = view?.planResult.baselinePlan.recurringMinutes ?? 330;
  const optimalMin = view?.planResult.chosenPlan?.recurringMinutes ?? 60;
  const shortcutMin = view?.planResult.bestRejectedShortcut?.recurringMinutes ?? 45;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card" style={{ padding: 24 }}>
        <span className="lozenge lozenge--brand">Codegeist 2026 • Apps for Business Teams</span>
        <h1 style={{ fontSize: 'clamp(24px, 3.6vw, 34px)', lineHeight: 1.18, margin: '12px 0 10px', maxWidth: '24ch' }}>
          What can we stop asking people to do?
        </h1>
        <p style={{ maxWidth: '68ch', color: 'var(--sub-text-subtle)', margin: '0 0 18px', fontSize: 15 }}>
          SUBTRACT tests what happens <strong>before</strong> you cancel a recurring update. It traces which facts would disappear when a report is dropped, compares real costs across shared inputs and close calendars, and runs one reversible, approved trial cycle at a time.
        </p>

        <div className="row" style={{ gap: 10 }}>
          <button
            type="button"
            className="btn btn--primary btn--lg"
            onClick={() => onExploreSample('commercial')}
            disabled={busy}
            data-testid="cta-explore-sample"
          >
            Explore eight sample Fridays
            <ArrowRight size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn--lg"
            onClick={onOpenLive}
            disabled={busy}
            data-testid="cta-review-jira"
          >
            Review my Jira work
          </button>
          <button
            type="button"
            className="btn btn--subtle"
            onClick={() => onExploreSample('hr')}
            disabled={busy}
            data-testid="cta-explore-hr"
          >
            Try HR onboarding example
          </button>
        </div>
      </section>

      {view ? (
        <section className="grid-3" aria-label="Sample summary numbers">
          <div className="kpi">
            <div className="kpi__label">Current baseline</div>
            <div className="kpi__value">{formatMinutes(baselineMin)}</div>
            <div className="kpi__meta">
              {view.config.domain === 'COMMERCIAL'
                ? '5 regional packs + leadership slide + operations digest'
                : 'Manager checklist + review + mandatory sign-off'}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi__label">Naive shortcut (rejected)</div>
            <div className="kpi__value" style={{ color: 'var(--sub-danger-text)' }}>
              {formatMinutes(shortcutMin)}
            </div>
            <div className="kpi__meta">
              {view.config.domain === 'COMMERCIAL'
                ? `History alone looks 8/8 valid until the erased prep edit drops ${view.counterfactual?.subjectLabel ?? 'a changed case'}`
                : 'Dropping manager checklist removes Hire B’s proof of receipt'}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi__label">Smallest supported plan</div>
            <div className="kpi__value" style={{ color: 'var(--sub-success-text)' }}>
              {formatMinutes(optimalMin)}
            </div>
            <div className="kpi__meta">
              {view.config.domain === 'COMMERCIAL'
                ? 'History review + one 15-min question for West; 4 leads skip'
                : 'Direct acknowledgment for Hire B; mandatory sign-off stays'}
            </div>
          </div>
        </section>
      ) : null}

      <section className="card">
        <div className="card__header">
          <div>
            <h2 className="card__title">One connected review for three decisions</h2>
            <p className="card__subtitle">
              No employee scoring, no silent deletion, and no automatic customer emails. Actual customer contact always requires separate human confirmation.
            </p>
          </div>
          {view ? (
            <button type="button" className="btn btn--sm" onClick={() => onNavigate('cost')}>
              Jump to shared cost
            </button>
          ) : null}
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Decision</th>
                <th>Required evidence</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="row" style={{ gap: 6 }}>
                    <Users size={14} aria-hidden="true" />
                    <strong>Operations coordinator</strong>
                  </span>
                </td>
                <td>Which work can we remove this cycle?</td>
                <td>Shared cost, alternatives, source coverage, approvals, and recovery window</td>
              </tr>
              <tr>
                <td>
                  <span className="row" style={{ gap: 6 }}>
                    <ShieldAlert size={14} aria-hidden="true" />
                    <strong>Producer (e.g. Maya)</strong>
                  </span>
                </td>
                <td>Which facts would disappear if I stopped?</td>
                <td>The specific edit or input, how it reaches others, and an editable statement of its origin</td>
              </tr>
              <tr>
                <td>
                  <span className="row" style={{ gap: 6 }}>
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <strong>Recipient (e.g. Account lead)</strong>
                  </span>
                </td>
                <td>Will I still know whom to call?</td>
                <td>Exact case list, missing or extra cases, owner, due time, and acknowledgment</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
