import { useEffect, useState } from 'react';
import type { SourceOrigin } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { EvidenceDiagram } from './EvidenceDiagram.js';
import { Modal } from './Modal.js';
import { formatIsoShort, formatMinutes, scopeLabel, subjectLabel } from '../utils/format.js';

interface RehearseViewProps {
  view: ReviewViewPayload;
  assumeAllIndependent: boolean;
  onToggleAssumeAll: (next: boolean) => void;
  onConfirmOrigin: (ruleId: string, origin: SourceOrigin) => Promise<void>;
  onSimulateMissingReply: (key: string | null) => void;
  missingReplyKey: string | null;
  onNext: () => void;
  busy: boolean;
}

export function RehearseView({
  view,
  assumeAllIndependent,
  onToggleAssumeAll,
  onConfirmOrigin,
  onSimulateMissingReply,
  missingReplyKey,
  onNext,
  busy,
}: RehearseViewProps) {
  const [inspectPlan, setInspectPlan] = useState<'naive' | 'chosen'>('naive');
  const [showCompareModal, setShowCompareModal] = useState(false);

  const activeReplay =
    assumeAllIndependent
      ? view.naiveReplay
      : inspectPlan === 'chosen' && view.chosenReplay
        ? view.chosenReplay
        : view.naiveReplay;
  const activeComparison =
    assumeAllIndependent
      ? view.hypotheticalComparison
      : inspectPlan === 'chosen'
        ? view.chosenComparison
        : view.naiveComparison;

  const firstMismatchKey =
    activeComparison?.periods.find((p) => !p.listsEqual)?.periodKey ??
    activeReplay.periods.find((p) => p.maskedEvents.length > 0)?.periodKey ??
    activeReplay.periods[activeReplay.periods.length - 1]?.periodKey ??
    '';

  const [selectedPeriodKey, setSelectedPeriodKey] = useState(firstMismatchKey);

  useEffect(() => {
    if (firstMismatchKey && !activeReplay.periods.some((p) => p.periodKey === selectedPeriodKey)) {
      setSelectedPeriodKey(firstMismatchKey);
    }
  }, [firstMismatchKey, activeReplay.periods, selectedPeriodKey]);

  const selectedPred = activeReplay.periods.find((p) => p.periodKey === selectedPeriodKey) ?? activeReplay.periods[0];
  const selectedComp = activeComparison?.periods.find((p) => p.periodKey === selectedPred?.periodKey);

  const trackedField = view.config.fieldMap.trackedDateFieldId;
  const trackedRules = view.config.sourceRules.filter((r) => r.field === trackedField);
  const shortcutPlan = assumeAllIndependent
    ? view.hypotheticalPlanResult.chosenPlan
    : inspectPlan === 'chosen'
      ? view.planResult.chosenPlan
      : view.planResult.bestRejectedShortcut ?? view.planResult.chosenPlan;

  const quietKey = view.periods[0] && view.config.scopes.some((s) => s.id === 'west') ? `${view.periods[0].key}::west` : null;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="card__header">
          <div>
            <h1 className="card__title">Rehearse removal against history</h1>
            <p className="card__subtitle">
              When a report is dropped, any edit produced <em>only while preparing it</em> disappears too.
              We track <strong>list match</strong>, <strong>evidence completeness</strong>, and <strong>coverage</strong> separately.
            </p>
          </div>
          <div className="row">
            {view.counterfactual ? (
              <button
                type="button"
                className="btn"
                onClick={() => setShowCompareModal(true)}
                data-testid="who-would-we-miss-btn"
              >
                Who would we miss?
              </button>
            ) : null}
            <button type="button" className="btn btn--primary" onClick={onNext} data-testid="rehearse-next-btn">
              Next: Review repair
            </button>
          </div>
        </div>

        <div className="row row--between section-gap" style={{ padding: '10px 12px', background: 'var(--sub-bg-sunken)', borderRadius: 5, border: '1px solid var(--sub-border)' }}>
          <div className="btn-group" role="group" aria-label="Plan to replay">
            <button
              type="button"
              className={`btn btn--sm ${!assumeAllIndependent && inspectPlan === 'naive' ? 'btn--active' : ''}`}
              aria-pressed={!assumeAllIndependent && inspectPlan === 'naive'}
              onClick={() => {
                onToggleAssumeAll(false);
                setInspectPlan('naive');
                setSelectedPeriodKey(firstMismatchKey);
              }}
              data-testid="replay-mode-naive"
            >
              History alone ({formatMinutes(view.planResult.bestRejectedShortcut?.recurringMinutes ?? 45)})
            </button>
            <button
              type="button"
              className={`btn btn--sm ${!assumeAllIndependent && inspectPlan === 'chosen' ? 'btn--active' : ''}`}
              aria-pressed={!assumeAllIndependent && inspectPlan === 'chosen'}
              onClick={() => {
                onToggleAssumeAll(false);
                setInspectPlan('chosen');
              }}
              data-testid="replay-mode-chosen"
            >
              Repaired plan ({formatMinutes(view.planResult.chosenPlan?.recurringMinutes ?? null)})
            </button>
            <button
              type="button"
              className={`btn btn--sm ${assumeAllIndependent ? 'btn--active' : ''}`}
              aria-pressed={assumeAllIndependent}
              onClick={() => onToggleAssumeAll(!assumeAllIndependent)}
              data-testid="toggle-assume-all"
            >
              Assume all updates survive ({formatMinutes(view.hypotheticalPlanResult.chosenPlan?.recurringMinutes ?? 45)})
            </button>
          </div>

          {quietKey ? (
            <button
              type="button"
              className={`btn btn--sm ${missingReplyKey ? 'btn--danger' : ''}`}
              onClick={() => onSimulateMissingReply(missingReplyKey ? null : quietKey)}
              disabled={busy}
              data-testid="toggle-missing-reply"
            >
              {missingReplyKey ? 'Restore quiet West reply' : 'Simulate missing quiet reply (G11)'}
            </button>
          ) : null}
        </div>

        {assumeAllIndependent ? (
          <div className="callout callout--warn section-gap" role="status" data-testid="hypothetical-banner">
            <strong>Hypothetical preview — cannot be authorized.</strong> Assuming every historical edit survives makes history alone look{' '}
            {view.hypotheticalComparison?.matchingListPeriods ?? 8}/{view.hypotheticalComparison?.totalPeriods ?? 8} on lists at{' '}
            {formatMinutes(view.hypotheticalPlanResult.chosenPlan?.recurringMinutes ?? 45)}, ignoring confirmed source dependencies.
          </div>
        ) : null}

        {missingReplyKey ? (
          <div className="callout callout--danger section-gap" role="status" data-testid="missing-reply-banner">
            <strong>Simulated missing reply ({missingReplyKey.replace('::', ' • ')}):</strong> Even though zero customers changed that week, the missing confirmation leaves an evidence gap and blocks approval and verified savings.
          </div>
        ) : null}

        <div className="grid-4 section-gap">
          <div className="kpi">
            <div className="kpi__label">Replayed plan effort</div>
            <div className="kpi__value" data-testid="replayed-plan-minutes">{formatMinutes(shortcutPlan?.recurringMinutes ?? null)}</div>
            <div className="kpi__meta">{shortcutPlan?.deliveryMethod ?? 'custom'}</div>
          </div>
          <div className="kpi">
            <div className="kpi__label">List matches</div>
            <div className="kpi__value" data-testid="list-match-ratio">
              {activeComparison ? `${activeComparison.matchingListPeriods}/${activeComparison.totalPeriods}` : 'No reference'}
            </div>
            <div className="kpi__meta">Exact subject ID sets</div>
          </div>
          <div className="kpi">
            <div className="kpi__label">Coverage satisfied</div>
            <div className="kpi__value">
              {activeReplay.periods.filter((p) => p.coverageSatisfied).length}/{activeReplay.periods.length}
            </div>
            <div className="kpi__meta">
              {assumeAllIndependent ? 'Hypothetical only' : 'Checks quiet scopes too'}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi__label">Overall passing</div>
            <div className="kpi__value" data-testid="overall-pass-ratio">
              {activeComparison ? `${activeComparison.passingOverallPeriods}/${activeComparison.totalPeriods}` : '—'}
            </div>
            <div className="kpi__meta">All three flags required</div>
          </div>
        </div>

        <h2 className="card__title section-gap" style={{ fontSize: 14 }}>
          {activeReplay.periods.length}-period replay results
        </h2>
        <div className="weeks-grid section-gap" role="group" aria-label="Replayed periods">
          {activeReplay.periods.map((p, idx) => {
            const comp = activeComparison?.periods.find((cp) => cp.periodKey === p.periodKey);
            const isSelected = p.periodKey === selectedPred?.periodKey;
            const listsOk = comp ? comp.listsEqual : true;
            const cls =
              isSelected
                ? 'week-tile week-tile--selected'
                : !listsOk
                  ? 'week-tile week-tile--fail'
                  : !p.coverageSatisfied || !p.evidenceComplete
                    ? 'week-tile week-tile--gap'
                    : 'week-tile week-tile--pass';
            return (
              <button
                key={p.periodKey}
                type="button"
                className={cls}
                aria-pressed={isSelected}
                onClick={() => setSelectedPeriodKey(p.periodKey)}
                data-testid={`week-tile-${p.periodKey}`}
              >
                <div className="row row--between" style={{ width: '100%' }}>
                  <strong className="num" style={{ fontSize: 12 }}>Wk {idx + 1}</strong>
                  {p.isClose ? <span className="lozenge lozenge--discovery" style={{ fontSize: 9 }}>Close</span> : null}
                </div>
                <span className="muted num">{p.localDate.slice(5)}</span>
                <span className={`lozenge ${listsOk ? 'lozenge--success' : 'lozenge--danger'}`} style={{ fontSize: 10 }}>
                  {listsOk ? 'List match' : `Miss ${comp?.missingCount ?? 0}`}
                </span>
                <span className="muted" style={{ fontSize: 11 }}>
                  {p.coverageSatisfied ? 'Covered' : 'Coverage gap'} • {p.evidenceComplete ? 'Complete' : 'Incomplete'}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {selectedPred ? (
        <section className="card" data-testid="period-detail-card">
          <div className="card__header">
            <div>
              <h2 className="card__title">Period detail • {selectedPred.localDate}</h2>
              <p className="card__subtitle">
                Exact comparison separated from data quality and coverage. Re-run reflects any source-origin edits below.
              </p>
            </div>
            <div className="row">
              <span className={`lozenge ${selectedComp?.listsEqual ? 'lozenge--success' : selectedComp ? 'lozenge--danger' : ''}`}>
                Lists: {selectedComp ? (selectedComp.listsEqual ? 'Equal' : 'Mismatch') : 'Unscored'}
              </span>
              <span className={`lozenge ${selectedPred.evidenceComplete ? 'lozenge--success' : 'lozenge--warn'}`}>
                Evidence: {selectedPred.evidenceComplete ? 'Complete' : 'Incomplete'}
              </span>
              <span className={`lozenge ${selectedPred.coverageSatisfied ? 'lozenge--success' : 'lozenge--danger'}`}>
                Coverage: {selectedPred.coverageSatisfied ? 'Satisfied' : 'Gap'}
              </span>
            </div>
          </div>

          {selectedComp && selectedComp.missingCount > 0 ? (
            <div className="callout callout--danger section-gap" data-testid="mismatch-callout">
              <strong>Missing required follow-up!</strong>{' '}
              {Object.entries(selectedComp.byObligation)
                .filter(([, oc]) => oc.missing.length > 0)
                .map(([ob, oc]) => (
                  <span key={ob}>
                    <strong>{ob}:</strong> missed{' '}
                    {oc.missing.map((id) => subjectLabel(view.config.subjects, id)).join(', ')}.{' '}
                  </span>
                ))}
              {view.counterfactual ? (
                <button
                  type="button"
                  className="btn btn--sm"
                  style={{ marginLeft: 8 }}
                  onClick={() => setShowCompareModal(true)}
                >
                  Inspect constructed comparison
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="table-wrap section-gap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Obligation</th>
                  <th>Predicted (reconstructed)</th>
                  <th>Expected (sealed ref)</th>
                  <th>Missing</th>
                  <th>Extra</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(selectedPred.predictedByObligation).map(([obId, predIds]) => {
                  const obComp = selectedComp?.byObligation[obId];
                  return (
                    <tr key={obId} className={obComp && !obComp.listsEqual ? 'is-danger' : undefined}>
                      <td><strong>{obId}</strong></td>
                      <td>{predIds.length > 0 ? predIds.map((id) => subjectLabel(view.config.subjects, id)).join(', ') : <span className="muted">None</span>}</td>
                      <td>
                        {obComp
                          ? obComp.expected.length > 0
                            ? obComp.expected.map((id) => subjectLabel(view.config.subjects, id)).join(', ')
                            : <span className="muted">None</span>
                          : <span className="muted">Not revealed</span>}
                      </td>
                      <td>
                        {obComp?.missing.length
                          ? obComp.missing.map((id) => <span key={id} className="lozenge lozenge--danger">{subjectLabel(view.config.subjects, id)}</span>)
                          : <span className="muted">0</span>}
                      </td>
                      <td>
                        {obComp?.extra.length
                          ? obComp.extra.map((id) => <span key={id} className="lozenge lozenge--warn">{subjectLabel(view.config.subjects, id)}</span>)
                          : <span className="muted">0</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {selectedPred.maskedEvents.length > 0 ? (
            <div className="callout callout--warn section-gap">
              <strong>Erased edits removed with dropped work ({selectedPred.maskedEvents.length}):</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {selectedPred.maskedEvents.map((m) => (
                  <li key={m.eventId}>
                    <strong>{subjectLabel(view.config.subjects, m.subjectId)}</strong> • field <code>{m.field}</code> at{' '}
                    {formatIsoShort(m.observableAt)} — {m.reason} <em>(hidden value redacted from naive view)</em>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {selectedPred.dataQualityIssues.length > 0 ? (
            <div className="callout callout--danger section-gap">
              <strong>Data-quality & evidence issues:</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {selectedPred.dataQualityIssues.map((msg, i) => (
                  <li key={i}>{msg}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="card">
        <div className="card__header">
          <div>
            <h2 className="card__title">Source-origin question: where do {view.config.fieldMap.trackedDateFieldName.toLowerCase()} edits come from?</h2>
            <p className="card__subtitle">
              Changing an origin saves a new routine version and reruns the engine immediately. Private notes stay restricted to the assigned scope owner.
            </p>
          </div>
        </div>
        <div className="stack">
          {trackedRules.map((rule) => {
            const canEdit =
              rule.owner === view.actorId ||
              (view.environment === 'SAMPLE' && view.actorRoles.includes('COORDINATOR'));
            return (
              <div key={rule.id} className="toggle-row" style={{ flexWrap: 'wrap' }} data-testid={`source-rule-${rule.scope}`}>
                <div style={{ flex: '1 1 240px' }}>
                  <strong>{scopeLabel(view.config.scopes, rule.scope)}</strong> • <code>{rule.field}</code>
                  <div className="muted">{rule.sourceReference}</div>
                  {rule.rationale ? <div className="muted">{rule.rationale}</div> : null}
                </div>
                <div className="btn-group" role="group" aria-label={`Origin of ${rule.field} for ${rule.scope}`}>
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
                      disabled={!canEdit || busy}
                      onClick={() => onConfirmOrigin(rule.id, val)}
                      data-testid={`origin-${rule.scope}-${val}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card">
        <EvidenceDiagram view={view} mode={inspectPlan} />
      </section>

      <Modal
        open={showCompareModal}
        title="Who would we miss? Two-case comparison"
        subtitle={view.counterfactual?.summary}
        onClose={() => setShowCompareModal(false)}
        testId="counterfactual-modal"
        footer={
          <button type="button" className="btn btn--primary" onClick={() => setShowCompareModal(false)}>
            Done
          </button>
        }
      >
        {view.counterfactual ? (
          <div className="stack">
            <div className="callout callout--info">
              {view.counterfactual.indistinguishableWithoutCheck ? (
                <>
                  <strong>Verified identical trace without the check.</strong> Visible status, date, and filtered Jira history match across both cases even though their required customer follow-ups differ.
                </>
              ) : (
                'Visible traces differ between the two cases.'
              )}{' '}
              {view.counterfactual.separatedByCheck ? 'Adding the approved scoped reply cleanly separates them.' : null}
            </div>
            <div className="grid-2">
              {[view.counterfactual.worldA, view.counterfactual.worldB].map((w, i) => (
                <div key={i} className="card" style={{ background: 'var(--sub-bg-sunken)', marginTop: 0 }}>
                  <div className="row row--between" style={{ marginBottom: 6 }}>
                    <strong style={{ fontSize: 13 }}>{w.label}</strong>
                    {w.isConstructed ? <span className="lozenge lozenge--discovery">Constructed comparison</span> : <span className="lozenge lozenge--brand">Recorded</span>}
                  </div>
                  <table className="data-table">
                    <tbody>
                      <tr><th>Visible status</th><td>{w.visibleStatus ?? 'Unknown'}</td></tr>
                      <tr><th>Visible date</th><td className="num">{w.visibleDate ?? 'Unknown'}</td></tr>
                      <tr><th>Filtered history</th><td className="num">{w.visibleHistory.length} event(s)</td></tr>
                      <tr>
                        <th>History-alone says</th>
                        <td><span className="lozenge">{w.naivePredictedMoved ? 'Follow up' : 'No change'}</span></td>
                      </tr>
                      <tr>
                        <th>With approved check</th>
                        <td>
                          <span className={`lozenge ${w.repairedPredictedMoved ? 'lozenge--danger' : 'lozenge--success'}`}>
                            {w.repairedPredictedMoved ? 'Follow up' : 'No change'}
                          </span>
                        </td>
                      </tr>
                      <tr>
                        <th>Required follow-up</th>
                        <td><strong>{w.requiredFollowUp ? 'Yes — call customer' : 'No'}</strong></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
