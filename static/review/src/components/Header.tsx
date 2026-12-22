import { Clock, Moon, RotateCcw, Sun } from 'lucide-react';
import { BrandMark } from './BrandMark.js';
import type { ReviewViewPayload } from '../../../../src/application/service.js';
import type { Destination, SurfaceKind } from '../bridge.js';
import { formatIsoShort } from '../utils/format.js';

interface HeaderProps {
  view: ReviewViewPayload | null;
  destination: Destination;
  onSelect: (d: Destination) => void;
  workCount: number;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onResetSample: () => void;
  onSwitchScenario: (scenario: 'commercial' | 'hr') => void;
  onSwitchActor: (actorId: string) => void;
  onAdvanceClock: (minutes: number) => void;
  isForge: boolean;
  isSampleMode: boolean;
  onOpenSample: () => void;
  onPreviewSurface: (surface: SurfaceKind) => void;
  routines: Array<{ reviewId: string; title: string }>;
  onPickRoutine: (reviewId: string) => void;
  busy: boolean;
}

const NAV: Array<{ key: Destination; label: string }> = [
  { key: 'work', label: 'My work' },
  { key: 'decisions', label: 'Decisions' },
  { key: 'trials', label: 'Trials & results' },
];

export function Header(p: HeaderProps) {
  const { view } = p;
  const sample = p.isSampleMode;
  const scenarioKey = view?.config.domain === 'HR' ? 'hr' : 'commercial';
  return (
    <>
      {sample ? (
        <div className="sample-strip" role="region" aria-label="Sample workspace controls" data-testid="sample-banner">
          <div className="sample-strip__left">
            <span className="sample-pill">Sample</span>
            <span>Synthetic data in an isolated workspace. It cannot write to Jira.</span>
            {view ? (
              <span className="row" style={{ gap: 4 }}>
                <Clock size={12} aria-hidden="true" />
                <span className="num" data-testid="sample-clock">{formatIsoShort(view.now)}</span>
                <button type="button" onClick={() => p.onAdvanceClock(60)} disabled={p.busy} aria-label="Advance the sample clock by 1 hour">+1h</button>
                <button type="button" onClick={() => p.onAdvanceClock(360)} disabled={p.busy} aria-label="Advance the sample clock by 6 hours">+6h</button>
              </span>
            ) : null}
          </div>
          <div className="sample-strip__right">
            <label htmlFor="sample-scenario-select" className="sr-only">Sample scenario</label>
            <select id="sample-scenario-select" value={scenarioKey} onChange={(e) => p.onSwitchScenario(e.target.value as 'commercial' | 'hr')} disabled={p.busy}>
              <option value="commercial">Commercial reports (8 Fridays)</option>
              <option value="hr">HR equipment check</option>
            </select>
            {view ? (
              <>
                <label htmlFor="sample-actor-select" className="sr-only">Act as (sample only)</label>
                <select id="sample-actor-select" value={view.actorId} onChange={(e) => p.onSwitchActor(e.target.value)} disabled={p.busy}>
                  {view.config.participants.map((x) => (
                    <option key={x.actorId} value={x.actorId}>{x.displayName}</option>
                  ))}
                </select>
              </>
            ) : null}
            <button type="button" onClick={p.onResetSample} disabled={p.busy} data-testid="reset-sample-btn">
              <RotateCcw size={12} aria-hidden="true" style={{ marginRight: 4, verticalAlign: '-1px' }} />
              Reset sample
            </button>
          </div>
        </div>
      ) : view ? (
        <div className="sample-strip sample-strip--live" role="region" aria-label="Live workspace">
          <div className="sample-strip__left">
            <span className="sample-pill sample-pill--live">Live</span>
            <span>Signed in as {view.actorDisplayName}. Every Jira write is previewed first.</span>
          </div>
        </div>
      ) : null}
      <header className="app-header">
        <div className="app-header__inner">
          <button type="button" className="brand" onClick={() => p.onSelect('work')} aria-label="Subtract home">
            <BrandMark size={30} decorative />
            <span>
              <span className="brand__title">Subtract</span>
              <span className="brand__sub">{view ? view.config.title : 'What can we stop doing safely?'}</span>
            </span>
          </button>
          <div className="header-actions">
            {p.routines.length > 1 ? (
              <>
                <label htmlFor="routine-picker" className="sr-only">Review</label>
                <select id="routine-picker" className="select" style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }} value={view?.reviewId ?? ''} onChange={(e) => { if (e.target.value) p.onPickRoutine(e.target.value); }} disabled={p.busy}>
                  {!view ? <option value="">Choose a review…</option> : null}
                  {p.routines.map((r) => (
                    <option key={r.reviewId} value={r.reviewId}>{r.title}</option>
                  ))}
                </select>
              </>
            ) : null}
            {!p.isForge ? (
              <>
                <label htmlFor="surface-picker" className="sr-only">Preview a Jira or Confluence surface</label>
                <select id="surface-picker" className="select" style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }} value="globalPage" onChange={(e) => p.onPreviewSurface(e.target.value as SurfaceKind)}>
                  <option value="globalPage">Page: workspace</option>
                  <option value="issuePanel">Page: Jira issue panel</option>
                  <option value="contextMenu">Page: Confluence menu</option>
                  <option value="automationConfig">Page: Automation rule</option>
                </select>
              </>
            ) : null}
            {p.isForge && !sample ? (
              <button type="button" className="btn btn--sm" onClick={p.onOpenSample}>Try the sample</button>
            ) : null}
            <button type="button" className="btn btn--sm" onClick={p.onToggleTheme} aria-label={`Switch to ${p.theme === 'light' ? 'dark' : 'light'} theme`} data-testid="theme-toggle-btn">
              {p.theme === 'light' ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />}
              <span>{p.theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>
          </div>
        </div>
      </header>
      <nav className="step-nav" aria-label="Destinations">
        <div className="step-nav__inner">
          {NAV.map((n) => (
            <button key={n.key} type="button" className="step-nav__btn" aria-current={p.destination === n.key ? 'page' : undefined} onClick={() => p.onSelect(n.key)} data-testid={`nav-${n.key}`}>
              <span>{n.label}</span>
              {n.key === 'work' && p.workCount > 0 ? <span className="count-pill" aria-label={`${p.workCount} items waiting`}>{p.workCount}</span> : null}
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}
