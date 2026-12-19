import { useRef, type ReactNode } from 'react';

export interface TabDef {
  key: string;
  label: string;
  badge?: number;
}

/** Accessible tab list: arrow keys move between tabs, Home/End jump, the panel is labelled by its tab. */
export function Tabs({ tabs, active, onChange, children, idPrefix }: { tabs: TabDef[]; active: string; onChange: (k: string) => void; children: ReactNode; idPrefix: string }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (i: number) => {
    const next = (i + tabs.length) % tabs.length;
    onChange(tabs[next]!.key);
    refs.current[next]?.focus();
  };
  return (
    <>
      <div role="tablist" aria-label="Sections" className="tabs">
        {tabs.map((t, i) => (
          <button
            key={t.key}
            ref={(el) => { refs.current[i] = el; }}
            id={`${idPrefix}-tab-${t.key}`}
            role="tab"
            type="button"
            className="tabs__btn"
            aria-selected={active === t.key}
            aria-controls={`${idPrefix}-panel`}
            tabIndex={active === t.key ? 0 : -1}
            onClick={() => onChange(t.key)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') { e.preventDefault(); move(i + 1); }
              else if (e.key === 'ArrowLeft') { e.preventDefault(); move(i - 1); }
              else if (e.key === 'Home') { e.preventDefault(); move(0); }
              else if (e.key === 'End') { e.preventDefault(); move(tabs.length - 1); }
            }}
          >
            {t.label}{t.badge ? <span className="count-pill" style={{ marginLeft: 6 }}>{t.badge}</span> : null}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${idPrefix}-panel`} aria-labelledby={`${idPrefix}-tab-${active}`} tabIndex={0}>
        {children}
      </div>
    </>
  );
}
