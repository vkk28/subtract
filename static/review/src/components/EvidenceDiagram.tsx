import { useState } from 'react';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import { scopeLabel } from '../utils/format.js';

interface EvidenceDiagramProps {
  view: ReviewViewPayload;
  mode: 'naive' | 'chosen';
}

export function EvidenceDiagram({ view, mode }: EvidenceDiagramProps) {
  const [showSvg, setShowSvg] = useState(false);
  const plan = mode === 'chosen' ? (view.planResult.chosenPlan ?? view.planResult.baselinePlan) : (view.planResult.bestRejectedShortcut ?? view.planResult.baselinePlan);
  const cov = plan.coverage;

  const rows = view.config.scopes.map((s) => {
    const req = view.config.requirements.find(
      (r) => r.active && !r.closeOnly && r.scope === s.id && (r.predicate === 'moved' || r.predicate === 'receipt-proof'),
    );
    const witness = req ? cov.witnessByRequirement[req.id] : undefined;
    const gap = req ? cov.uncoveredRequirements.find((g) => g.requirementId === req.id) : undefined;
    const rule = view.config.sourceRules.find((r) => r.scope === s.id && r.field === view.config.fieldMap.trackedDateFieldId);
    const stepMode = plan.modeByScope[s.id] ?? 'FULL';
    return {
      scopeId: s.id,
      scopeName: s.label,
      stepMode,
      origin: rule?.origin ?? 'INDEPENDENT',
      sourceRef: rule?.sourceReference ?? '—',
      covered: Boolean(witness),
      witnessLabel: witness?.routeLabel ?? 'None (gap)',
      gapReason: gap?.reason ?? '',
    };
  });

  return (
    <div className="stack">
      <div className="row row--between">
        <div>
          <h3 className="card__title" style={{ fontSize: 14 }}>
            Evidence route map ({mode === 'chosen' ? 'Repaired plan' : 'History-only shortcut'})
          </h3>
          <p className="muted">
            Table view is shown by default for accessibility. Every route requires all prerequisites, steps, and source rules to survive.
          </p>
        </div>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => setShowSvg((v) => !v)}
          aria-pressed={showSvg}
        >
          {showSvg ? 'Hide visual diagram' : 'Show visual diagram'}
        </button>
      </div>

      {showSvg ? (
        <div style={{ overflowX: 'auto', border: '1px solid var(--sub-border)', borderRadius: 4, padding: 8, background: 'var(--sub-bg)' }}>
          <svg
            width={Math.max(580, 620)}
            height={Math.max(180, rows.length * 56 + 44)}
            role="img"
            aria-label="Provenance diagram showing source origins, work steps, and requirement coverage for each scope"
          >
            <text x="16" y="22" fontSize="11" fontWeight="700" fill="currentColor" opacity="0.65">SOURCE ORIGIN</text>
            <text x="230" y="22" fontSize="11" fontWeight="700" fill="currentColor" opacity="0.65">STEP IN PLAN</text>
            <text x="430" y="22" fontSize="11" fontWeight="700" fill="currentColor" opacity="0.65">COVERAGE</text>
            {rows.map((r, i) => {
              const y = 38 + i * 54;
              const stroke = r.covered ? '#22a06b' : '#e2483d';
              const fill = r.covered ? 'rgba(34,160,107,0.12)' : 'rgba(226,72,61,0.12)';
              return (
                <g key={r.scopeId}>
                  <rect x="12" y={y} width="180" height="38" rx="5" fill="var(--sub-bg-sunken)" stroke="var(--sub-border-bold)" />
                  <text x="22" y={y + 16} fontSize="12" fontWeight="600" fill="currentColor">{scopeLabel(view.config.scopes, r.scopeId)}</text>
                  <text x="22" y={y + 30} fontSize="10" fill="currentColor" opacity="0.75">{r.origin === 'REQUIRES_STEP' ? 'Only during prep' : r.origin === 'UNKNOWN' ? 'Unsure' : 'Independent'}</text>

                  <line x1="192" y1={y + 19} x2="226" y2={y + 19} stroke={stroke} strokeWidth="2" strokeDasharray={r.covered ? undefined : '4 3'} />

                  <rect x="226" y={y} width="160" height="38" rx="5" fill="var(--sub-bg-sunken)" stroke={r.stepMode === 'SKIP' ? 'var(--sub-border)' : 'var(--sub-brand-border)'} />
                  <text x="236" y={y + 23} fontSize="12" fill="currentColor">{r.stepMode === 'SKIP' ? 'Skipped' : r.stepMode === 'CHECK' ? 'Focused check' : 'Full pack'}</text>

                  <line x1="386" y1={y + 19} x2="424" y2={y + 19} stroke={stroke} strokeWidth="2" strokeDasharray={r.covered ? undefined : '4 3'} />

                  <rect x="424" y={y} width="176" height="38" rx="5" fill={fill} stroke={stroke} />
                  <text x="434" y={y + 16} fontSize="11" fontWeight="700" fill="currentColor">{r.covered ? 'COVERED' : 'GAP — UNCOVERED'}</text>
                  <text x="434" y={y + 30} fontSize="10" fill="currentColor" opacity="0.8">{r.witnessLabel.slice(0, 26)}</text>
                </g>
              );
            })}
          </svg>
        </div>
      ) : null}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Scope</th>
              <th>Source origin</th>
              <th>Step in plan</th>
              <th>Surviving witness route</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.scopeId} className={r.covered ? undefined : 'is-danger'}>
                <td><strong>{r.scopeName}</strong></td>
                <td>{r.origin === 'REQUIRES_STEP' ? 'Only during prep' : r.origin === 'UNKNOWN' ? 'Unsure' : 'Independent'}</td>
                <td><span className="lozenge">{r.stepMode}</span></td>
                <td>
                  {r.witnessLabel}
                  {!r.covered && r.gapReason ? <div className="muted">{r.gapReason}</div> : null}
                </td>
                <td>
                  <span className={`lozenge ${r.covered ? 'lozenge--success' : 'lozenge--danger'}`}>
                    {r.covered ? 'Covered' : 'Coverage gap'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
