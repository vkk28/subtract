import { useState } from 'react';
import type { SourceOrigin } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { openGlobalReview } from '../bridge.js';
import { scopeLabel } from '../utils/format.js';

interface IssuePanelSurfaceProps {
  view: ReviewViewPayload;
  issueKey: string;
  onConfirmOrigin: (ruleId: string, origin: SourceOrigin) => Promise<void>;
  onSubmitCheck: (input: { periodKey: string; scope: string; kind: 'ITEMS' | 'NONE' | 'CANNOT_VERIFY'; subjectIds: string[]; evidencePointer: string }) => Promise<void>;
  onSwitchActor: (actorId: string) => void;
  onBackToGlobal?: () => void;
  busy: boolean;
}

export function IssuePanelSurface({
  view,
  issueKey,
  onConfirmOrigin,
  onSubmitCheck,
  onSwitchActor,
  onBackToGlobal,
  busy,
}: IssuePanelSurfaceProps) {
  const { config } = view;
  const subject = config.subjects.find((s) => s.key === issueKey || s.id === issueKey) ?? config.subjects[0];
  const scope = subject?.scope ?? config.scopes[0]?.id ?? 'west';
  const scopeDef = config.scopes.find((s) => s.id === scope);
  const rule = config.sourceRules.find((r) => r.scope === scope && r.field === config.fieldMap.trackedDateFieldId);
  const plan = view.planResult.chosenPlan ?? view.planResult.baselinePlan;
  const mode = plan.modeByScope[scope] ?? 'FULL';
  const latestPeriod = view.periods[view.periods.length - 1];

  const [kind, setKind] = useState<'ITEMS' | 'NONE' | 'CANNOT_VERIFY' | ''>('');
  const [pointer, setPointer] = useState('');
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  const isOwner = scopeDef?.ownerId === view.actorId;
  const isSample = view.environment === 'SAMPLE';

  return (
    <main className="main-wrap main-wrap--narrow" id="main-content" data-testid="issue-panel-surface">
      <div className="card stack">
        <div className="row row--between">
          <div className="row">
            <img src="./subtract-logo.svg" alt="" width={20} height={20} aria-hidden="true" />
            <strong style={{ fontSize: 14 }}>SUBTRACT</strong>
            {isSample ? <span className="sample-pill">Sample</span> : null}
          </div>
          {onBackToGlobal ? (
            <button type="button" className="btn btn--sm btn--subtle" onClick={onBackToGlobal}>
              Full app
            </button>
          ) : null}
        </div>

        <div>
          <h1 className="card__title" style={{ fontSize: 15 }}>
            {subject ? `${subject.label} (${subject.key})` : issueKey}
          </h1>
          <p className="muted">
            Scope: <strong>{scopeLabel(config.scopes, scope)}</strong> • Routine: {config.title}
          </p>
        </div>

        <div className="callout callout--info">
          <strong>Why this input exists:</strong> Both Leadership and Operations read blocked status and{' '}
          {config.fieldMap.trackedDateFieldName.toLowerCase()} changes for {scopeLabel(config.scopes, scope)}. Current recommended mode:{' '}
          <span className="lozenge lozenge--brand">{mode}</span>.
        </div>

        {rule ? (
          <div className="stack" style={{ gap: 6 }}>
            <strong style={{ fontSize: 13 }}>Confirm field origin ({rule.field})</strong>
            <span className="muted">{rule.sourceReference}</span>
            <div className="btn-group" role="group" aria-label="Confirm field origin">
              {(
                [
                  ['INDEPENDENT', 'Independent'],
                  ['REQUIRES_STEP', 'Only during prep'],
                  ['UNKNOWN', 'Unsure'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`btn btn--sm ${rule.origin === val ? 'btn--active' : ''}`}
                  aria-pressed={rule.origin === val}
                  disabled={busy || (!isOwner && !(isSample && view.actorRoles.includes('COORDINATOR')))}
                  onClick={() => onConfirmOrigin(rule.id, val)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <hr className="divider" />

        <div className="stack" style={{ gap: 6 }}>
          <strong style={{ fontSize: 13 }}>Cycle check ({latestPeriod?.localDate ?? 'current'})</strong>
          {!isOwner && isSample && scopeDef?.ownerId ? (
            <button type="button" className="btn btn--sm" onClick={() => onSwitchActor(scopeDef.ownerId!)}>
              Switch to {scopeLabel(config.scopes, scope)} owner to reply
            </button>
          ) : null}
          <div className="btn-group" role="radiogroup" aria-label="Scoped check response">
            {(
              [
                ['ITEMS', 'List changes'],
                ['NONE', 'Confirm none'],
                ['CANNOT_VERIFY', 'I can’t verify'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                className={`btn btn--sm ${kind === k ? 'btn--active' : ''}`}
                onClick={() => setKind(k)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="ip-pointer">Evidence pointer (no private notes)</label>
            <input id="ip-pointer" className="input" value={pointer} onChange={(e) => setPointer(e.target.value)} placeholder="Account log checked" />
          </div>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={!kind || !isOwner || !latestPeriod || busy}
            onClick={async () => {
              if (!kind || !latestPeriod) return;
              await onSubmitCheck({
                periodKey: latestPeriod.key,
                scope,
                kind,
                subjectIds: kind === 'ITEMS' && subject ? [subject.id] : [],
                evidencePointer: pointer,
              });
              setDoneMsg('Scoped check reply saved.');
            }}
          >
            Submit reply
          </button>
          {doneMsg ? <span className="lozenge lozenge--success">{doneMsg}</span> : null}
        </div>

        <hr className="divider" />

        <button
          type="button"
          className="btn btn--sm"
          onClick={() => {
            if (onBackToGlobal) onBackToGlobal();
            else void openGlobalReview(view.reviewId);
          }}
        >
          Open authorized global review
        </button>
      </div>
    </main>
  );
}
