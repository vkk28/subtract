import { Moon, RotateCcw, Sun, Clock } from 'lucide-react';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import type { SurfaceKind } from '../bridge.js';
import { formatIsoShort } from '../utils/format.js';

export type TabKey = 'overview' | 'define' | 'cost' | 'rehearse' | 'repair' | 'trial' | 'impact' | 'live';

interface HeaderProps {
  view: ReviewViewPayload | null;
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onResetSample: () => void;
  onSwitchScenario: (scenario: 'commercial' | 'hr') => void;
  onSwitchActor: (actorId: string) => void;
  onAdvanceClock: (minutes: number) => void;
  isForge: boolean;
  onPreviewSurface: (surface: SurfaceKind) => void;
  busy: boolean;
}

const STEPS: Array<{ key: TabKey; num: string; label: string }> = [
  { key: 'overview', num: '1', label: 'Overview' },
  { key: 'define', num: '2', label: 'Define' },
  { key: 'cost', num: '3', label: 'Cost' },
  { key: 'rehearse', num: '4', label: 'Rehearse' },
  { key: 'repair', num: '5', label: 'Repair' },
  { key: 'trial', num: '6', label: 'Trial' },
  { key: 'impact', num: '7', label: 'Impact' },
  { key: 'live', num: '•', label: 'My Jira' },
];

export function Header({
  view,
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  onResetSample,
  onSwitchScenario,
  onSwitchActor,
  onAdvanceClock,
  isForge,
  onPreviewSurface,
  busy,
}: HeaderProps) {
  const isSample = !view || view.environment === 'SAMPLE';
  const scenarioKey = view?.config.domain === 'HR' ? 'hr' : 'commercial';

  return (
    <>
      {isSample ? (
        <div className="sample-strip" role="region" aria-label="Sample workspace controls" data-testid="sample-banner">
          <div className="sample-strip__left">
            <span className="sample-pill">Sample</span>
            <span>Synthetic isolated workspace • Cannot write to Jira</span>
            {view ? (
              <span className="row" style={{ gap: 4 }}>
                <Clock size={12} aria-hidden="true" />
                <span className="num" data-testid="sample-clock">{formatIsoShort(view.now)}</span>
                <button
                  type="button"
                  onClick={() => onAdvanceClock(60)}
                  disabled={busy}
                  aria-label="Advance virtual clock by 1 hour"
                >
                  +1h
                </button>
                <button
                  type="button"
                  onClick={() => onAdvanceClock(360)}
                  disabled={busy}
                  aria-label="Advance virtual clock past deadline (+6 hours)"
                >
                  +6h
                </button>
              </span>
            ) : null}
          </div>
          <div className="sample-strip__right">
            <label htmlFor="sample-scenario-select" className="sr-only">Scenario</label>
            <select
              id="sample-scenario-select"
              value={scenarioKey}
              onChange={(e) => onSwitchScenario(e.target.value as 'commercial' | 'hr')}
              disabled={busy}
              aria-label="Sample scenario"
            >
              <option value="commercial">Commercial (8 Fridays)</option>
              <option value="hr">HR Equipment Check</option>
            </select>
            {view ? (
              <>
                <label htmlFor="sample-actor-select" className="sr-only">Active sample role</label>
                <select
                  id="sample-actor-select"
                  value={view.actorId}
                  onChange={(e) => onSwitchActor(e.target.value)}
                  disabled={busy}
                  aria-label="Active sample identity (sample only)"
                >
                  {view.config.participants.map((p) => (
                    <option key={p.actorId} value={p.actorId}>
                      {p.displayName}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <button type="button" onClick={onResetSample} disabled={busy} data-testid="reset-sample-btn">
              <RotateCcw size={12} aria-hidden="true" style={{ marginRight: 4, verticalAlign: '-1px' }} />
              Reset sample
            </button>
          </div>
        </div>
      ) : (
        <div className="sample-strip" style={{ background: '#0055cc' }} role="region" aria-label="Live workspace indicator">
          <div className="sample-strip__left">
            <span className="sample-pill" style={{ background: '#baf3db', color: '#0b3d2c' }}>Live Jira</span>
            <span>Signed in as {view.actorDisplayName} • Every write requires preview and authorization</span>
          </div>
        </div>
      )}

      <header className="app-header">
        <div className="app-header__inner">
          <button type="button" className="brand" onClick={() => onSelectTab('overview')}>
            <img src="./subtract-logo.svg" alt="" width={28} height={28} aria-hidden="true" />
            <span>
              <span className="brand__title">SUBTRACT</span>
              <span className="brand__sub">
                {view ? view.config.title : 'Stop unnecessary work without losing a decision'}
              </span>
            </span>
          </button>

          <div className="header-actions">
            {view ? (
              <span className="lozenge" title="Authoritative routine revision">
                rev {view.revision}
              </span>
            ) : null}
            {!isForge ? (
              <label className="row" style={{ gap: 4 }}>
                <span className="sr-only">Preview surface</span>
                <select
                  className="select"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                  value="globalPage"
                  aria-label="Preview Forge module surface"
                  onChange={(e) => onPreviewSurface(e.target.value as SurfaceKind)}
                >
                  <option value="globalPage">Surface: Global page</option>
                  <option value="issuePanel">Surface: Jira issue panel</option>
                  <option value="contextMenu">Surface: Confluence context menu</option>
                  <option value="automationConfig">Surface: Automation action</option>
                </select>
              </label>
            ) : null}
            <button
              type="button"
              className="btn btn--sm"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              data-testid="theme-toggle-btn"
            >
              {theme === 'light' ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />}
              <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
          </div>
        </div>
      </header>

      <nav className="step-nav" aria-label="Review workflow">
        <div className="step-nav__inner">
          {STEPS.map((s) => (
            <button
              key={s.key}
              type="button"
              className="step-nav__btn"
              aria-current={activeTab === s.key ? 'page' : undefined}
              onClick={() => onSelectTab(s.key)}
              data-testid={`nav-${s.key}`}
            >
              <span className="step-nav__num" aria-hidden="true">{s.num}</span>
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}
