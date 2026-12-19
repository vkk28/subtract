import { lazy, Suspense, useState } from 'react';
import { DecisionScreen } from './DecisionScreen.js';
import { SourcePanel } from './SourcePanel.js';
import { Tabs } from './Tabs.js';
import { useActions } from './actions.js';

const WhatIfPanel = lazy(() => import('./WhatIfPanel.js').then((m) => ({ default: m.WhatIfPanel })));
const WordingPanel = lazy(() => import('./WordingPanel.js').then((m) => ({ default: m.WordingPanel })));
const ValidationPanel = lazy(() => import('./ValidationPanel.js').then((m) => ({ default: m.ValidationPanel })));
const ReplaceAtSourcePanel = lazy(() => import('./SharedPanel.js').then((m) => ({ default: m.ReplaceAtSourcePanel })));
const SharedPanel = lazy(() => import('./SharedPanel.js').then((m) => ({ default: m.SharedPanel })));
const SettingsPanel = lazy(() => import('./SettingsPanel.js').then((m) => ({ default: m.SettingsPanel })));

export function DecisionsView({ onPurged }: { onPurged: () => void }) {
  const { view } = useActions();
  const [tab, setTab] = useState('decision');
  if (!view) return null;
  const open = view.config.concerns.filter((c) => c.status === 'OPEN').length;
  return (
    <Tabs
      idPrefix="dec"
      active={tab}
      onChange={setTab}
      tabs={[
        { key: 'decision', label: 'Decision' },
        { key: 'whatif', label: 'What if' },
        { key: 'wording', label: 'Wording' },
        { key: 'validation', label: 'Validation' },
        { key: 'shared', label: 'Shared work' },
        { key: 'sources', label: 'Sources' },
        { key: 'settings', label: 'People & settings', badge: open || undefined },
      ]}
    >
      <Suspense fallback={<p className="muted" role="status">Loading…</p>}>
        {tab === 'decision' ? <DecisionScreen /> : null}
        {tab === 'whatif' ? <WhatIfPanel /> : null}
        {tab === 'wording' ? <WordingPanel /> : null}
        {tab === 'validation' ? <ValidationPanel /> : null}
        {tab === 'shared' ? <><SharedPanel /><div className="section-gap"><ReplaceAtSourcePanel /></div></> : null}
        {tab === 'sources' ? <SourcePanel /> : null}
        {tab === 'settings' ? <SettingsPanel onPurged={onPurged} /> : null}
      </Suspense>
    </Tabs>
  );
}
