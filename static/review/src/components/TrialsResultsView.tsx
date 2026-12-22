import { lazy, Suspense, useState } from 'react';
import { Tabs } from './Tabs.js';
import { TrialsPanel } from './TrialsPanel.js';

const ImpactView = lazy(() => import('./ImpactView.js').then((m) => ({ default: m.ImpactView })));
const RecoveryRehearsal = lazy(() => import('./RecoveryRehearsal.js').then((m) => ({ default: m.RecoveryRehearsal })));

export function TrialsResultsView() {
  const [tab, setTab] = useState('trials');
  return (
    <Tabs
      idPrefix="tr"
      active={tab}
      onChange={setTab}
      tabs={[
        { key: 'trials', label: 'Trials' },
        { key: 'results', label: 'Results' },
        { key: 'rehearse', label: 'Failure rehearsal' },
      ]}
    >
      <Suspense fallback={<p className="muted" role="status">Loading…</p>}>
        {tab === 'trials' ? <TrialsPanel /> : tab === 'results' ? <ImpactView /> : <RecoveryRehearsal />}
      </Suspense>
    </Tabs>
  );
}
