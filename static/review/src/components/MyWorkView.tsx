import { useState } from 'react';
import type { WorkItem } from '../../../../src/application/extensions.js';
import { formatIsoShort } from '../utils/format.js';
import { CheckForm } from './CheckForm.js';
import { useActions } from './actions.js';

interface MyWorkViewProps {
  items: WorkItem[] | null;
  loading: boolean;
  error: string | null;
  openReview: (reviewId: string, destination: 'decisions' | 'trials' | 'work', scope?: string) => void;
  onRefresh: () => void;
  onStartReview: () => void;
  onOpenSandbox?: () => void;
  hasReviews: boolean;
}

const KIND_LABEL: Record<WorkItem['kind'], string> = {
  QUESTION: 'Question',
  SIGN: 'Approval',
  CHECK: 'Check',
  ACKNOWLEDGE: 'Acknowledge',
  FOLLOW_UP: 'Follow-up',
  RECOVERY: 'Recovery',
  CONCERN: 'Still used',
  CHANGE: 'Changed',
  RECONCILE: 'Verify in Jira',
  RESUME: 'Resume',
};

export function MyWorkView({ items, loading, error, openReview, onRefresh, onStartReview, onOpenSandbox, hasReviews }: MyWorkViewProps) {
  const { view } = useActions();
  const [answering, setAnswering] = useState<string | null>(null);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card" aria-labelledby="work-h">
        <div className="card__header">
          <div>
            <h1 id="work-h" className="card__title">My work</h1>
            <p className="card__subtitle">Questions, approvals, checks and follow-ups waiting for you, most urgent first.</p>
          </div>
          <div className="row">
            <button type="button" className="btn btn--sm" onClick={onRefresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
            {onOpenSandbox ? (
              <button type="button" className="btn btn--indigo btn--sm" onClick={onOpenSandbox} data-testid="build-sandbox-btn">Build your own routine</button>
            ) : null}
            <button type="button" className="btn btn--primary btn--sm" onClick={onStartReview} data-testid="start-review-btn">Start a review</button>
          </div>
        </div>
        {error ? <div className="callout callout--danger" role="alert">{error}</div> : null}
        {loading && !items ? <p className="muted" role="status">Loading your work…</p> : null}
        {items && items.length === 0 ? (
          <div className="callout callout--info" data-testid="work-empty">
            <strong>{hasReviews ? 'Nothing is waiting for you.' : 'You are not part of a review yet.'}</strong>{' '}
            {hasReviews
              ? 'New questions, approvals and follow-ups will appear here.'
              : 'Start a review of a recurring report you prepare or read, or ask a coordinator to add you to one.'}
          </div>
        ) : null}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {(items ?? []).map((it) => {
            const canAnswerHere = it.kind === 'CHECK' && it.scope && view?.reviewId === it.routineId;
            return (
              <li key={it.id} className="work-item" data-testid={`work-item-${it.kind}`}>
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className={`lozenge ${it.urgency === 'URGENT' ? 'lozenge--danger' : 'lozenge--brand'}`}>{it.urgency === 'URGENT' ? 'Urgent' : KIND_LABEL[it.kind]}</span>
                    <strong>{it.title}</strong>
                  </div>
                  <div className="muted" style={{ marginTop: 2 }}>{it.why}</div>
                  <div className="muted">{it.routineTitle}{it.dueAt ? ` · due ${formatIsoShort(it.dueAt)}` : ''}</div>
                  {answering === it.id && canAnswerHere && view ? (
                    <div className="section-gap">
                      <CheckForm scope={it.scope!} periodKey={view.trial?.cycleKey ?? view.periods[view.periods.length - 1]!.key} onDone={() => { setAnswering(null); onRefresh(); }} />
                    </div>
                  ) : null}
                </div>
                <div className="row" style={{ alignSelf: 'start' }}>
                  {it.kind === 'CHECK' ? (
                    <button type="button" className="btn btn--primary btn--sm" onClick={() => (canAnswerHere ? setAnswering(answering === it.id ? null : it.id) : openReview(it.routineId, 'work', it.scope))}>
                      {answering === it.id ? 'Close' : 'Answer'}
                    </button>
                  ) : (
                    <button type="button" className="btn btn--primary btn--sm" onClick={() => openReview(it.routineId, it.destination, it.scope)}>
                      {it.kind === 'SIGN' ? 'Review and approve' : it.kind === 'FOLLOW_UP' ? 'Open follow-up' : it.kind === 'RECOVERY' || it.kind === 'RESUME' ? 'Open recovery' : it.kind === 'QUESTION' ? 'Answer' : 'Open'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
