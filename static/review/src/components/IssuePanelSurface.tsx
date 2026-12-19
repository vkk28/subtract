import type { SourceOrigin } from '@subtract/contracts';
import { openGlobalReview } from '../bridge.js';
import { CheckForm } from './CheckForm.js';
import { useActions } from './actions.js';

interface Candidate {
  reviewId: string;
  title: string;
  matchReason: string;
}

/** Jira issue panel: this case, its group’s instruction today, and item-level answers. */
export function IssuePanelSurface({ issueKey, candidates, onPick, onSwitchActor, onBackToGlobal }: { issueKey: string; candidates: Candidate[]; onPick: (reviewId: string) => void; onSwitchActor: (actorId: string) => void; onBackToGlobal?: () => void }) {
  const { view, run, busy, isSample } = useActions();
  if (!view) {
    return (
      <main className="main-wrap main-wrap--narrow" id="main-content" data-testid="issue-panel-surface">
        <div className="card stack">
          <div className="row"><img src="./subtract-logo.svg" alt="" width={20} height={20} aria-hidden="true" /><strong>SUBTRACT</strong></div>
          {candidates.length > 1 ? (
            <>
              <p><strong>This issue is part of {candidates.length} reviews.</strong> Choose the one you mean.</p>
              <ul style={{ listStyle: 'none', padding: 0 }}>{candidates.map((c) => <li key={c.reviewId} className="work-item"><div><strong>{c.title}</strong><div className="muted">{c.matchReason}</div></div><button type="button" className="btn btn--primary btn--sm" onClick={() => onPick(c.reviewId)}>Open</button></li>)}</ul>
            </>
          ) : (
            <div className="callout callout--info" data-testid="issue-empty">
              <strong>No review you can open covers this issue yet.</strong>
              <div className="muted">If this is part of a recurring report, start a review of it from SUBTRACT in the app menu. If a review should already include it, ask its coordinator to add you.</div>
            </div>
          )}
        </div>
      </main>
    );
  }
  const { config } = view;
  const subject = config.subjects.find((s) => s.key === issueKey || s.id === issueKey) ?? (isSample ? config.subjects[0] : undefined);
  const scope = subject?.scope;
  const scopeDef = config.scopes.find((s) => s.id === scope);
  const rule = config.sourceRules.find((r) => r.scope === scope && r.field === config.fieldMap.trackedDateFieldId);
  const ins = scope ? view.instructions[scope] : undefined;
  const isOwner = scopeDef?.ownerId === view.actorId;
  const latest = view.trial?.cycleKey ?? view.periods[view.periods.length - 1]?.key ?? '';
  const confirmOrigin = (origin: SourceOrigin) => rule && void run('confirmOrigin', { sourceRuleId: rule.id, origin }, 'Your answer was recorded.');
  return (
    <main className="main-wrap main-wrap--narrow" id="main-content" data-testid="issue-panel-surface">
      <div className="card stack">
        <div className="row row--between">
          <div className="row"><img src="./subtract-logo.svg" alt="" width={20} height={20} aria-hidden="true" /><strong>SUBTRACT</strong>{isSample ? <span className="sample-pill">Sample</span> : null}</div>
          <button type="button" className="btn btn--sm" onClick={() => (onBackToGlobal ? onBackToGlobal() : void openGlobalReview(view.reviewId, 'decisions'))}>Open review</button>
        </div>
        {!subject ? (
          <div className="callout callout--warn" role="status" data-testid="issue-not-in-review"><strong>This issue is not one of the cases in “{config.title}”.</strong> It may be new since the last capture. Open the review to refresh the capture.</div>
        ) : (
          <>
            <div>
              <h1 className="card__title">{subject.label} ({subject.key})</h1>
              <p className="muted">{scopeDef?.label} · part of {config.title}</p>
            </div>
            {ins ? (
              <div className={`callout ${ins.verified && ins.mode !== 'FULL' ? 'callout--success' : 'callout--info'}`} data-testid="issue-instruction">
                <strong>Today for {scopeDef?.label}:</strong> {ins.mode === 'SKIP' ? 'skip the approved work.' : ins.mode === 'CHECK' ? 'do the short check instead of the full work.' : 'do the original work.'}
                <div className="muted">{ins.reason}</div>
              </div>
            ) : null}
            {rule ? (
              <div className="stack" style={{ gap: 6 }}>
                <strong style={{ fontSize: 13 }}>Is this date recorded only while preparing the report?</strong>
                <span className="muted">{rule.field} for {scopeDef?.label}: {rule.origin === 'INDEPENDENT' ? 'recorded independently' : rule.origin === 'REQUIRES_STEP' ? 'recorded only during preparation' : 'not confirmed yet'}</span>
                <div className="btn-group" role="group" aria-label="Where the date is recorded">
                  {([['INDEPENDENT', 'Independent'], ['REQUIRES_STEP', 'Only during this task'], ['UNKNOWN', 'Unsure']] as const).map(([val, label]) => (
                    <button key={val} type="button" className={`btn btn--sm ${rule.origin === val ? 'btn--active' : ''}`} aria-pressed={rule.origin === val} disabled={busy || !isOwner} onClick={() => confirmOrigin(val)}>{label}</button>
                  ))}
                </div>
                {!isOwner ? <span className="muted">{view.config.participants.find((p) => p.actorId === scopeDef?.ownerId)?.displayName ?? 'The owner'} can answer this.{isSample && scopeDef?.ownerId ? <> <button type="button" className="btn btn--subtle btn--sm" onClick={() => onSwitchActor(scopeDef.ownerId!)}>Switch to the owner (sample)</button></> : null}</span> : null}
              </div>
            ) : null}
            <hr className="divider" />
            <div className="stack" style={{ gap: 6 }}>
              <strong style={{ fontSize: 13 }}>Did this case change?</strong>
              {isOwner && scope ? <CheckForm scope={scope} periodKey={latest} itemId={subject.id} /> : <p className="muted">Only {view.config.participants.find((p) => p.actorId === scopeDef?.ownerId)?.displayName ?? 'the group owner'} (or an authorized backup) can answer for this case.</p>}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
