import { useCallback, useEffect, useState } from 'react';
import type { ActionPreviewItem, ErrorPayload, Role, SourceOrigin, WhatIfOverride } from '@subtract/contracts';
import type { ReviewViewPayload } from '../../../src/application/service.js';
import { callCommand, detectHostContext, makeCmdId, type HostContext, type SurfaceKind } from './bridge.js';
import { AutomationConfigSurface } from './components/AutomationConfigSurface.js';
import { ContextMenuSurface } from './components/ContextMenuSurface.js';
import { CostView } from './components/CostView.js';
import { CycleBanner } from './components/CycleBanner.js';
import { DefineView } from './components/DefineView.js';
import { ErrorBanner } from './components/ErrorBanner.js';
import { Header, type TabKey } from './components/Header.js';
import { ImpactView } from './components/ImpactView.js';
import { IssuePanelSurface } from './components/IssuePanelSurface.js';
import { LandingView } from './components/LandingView.js';
import { LiveCapturePanel } from './components/LiveCapturePanel.js';
import { LiveSetupView } from './components/LiveSetupView.js';
import { RehearseView } from './components/RehearseView.js';
import { RepairView } from './components/RepairView.js';
import { TrialView } from './components/TrialView.js';
import { formatMinutes } from './utils/format.js';

interface LiveRoutineSummary {
  reviewId: string;
  title: string;
  updatedAt: string;
  environment: string;
}

const EMPTY_OVERRIDES: WhatIfOverride = {
  assumeAllIndependent: false,
  sourceOrigins: {},
  stepMinutes: {},
  stepAvailable: {},
  requirementActive: {},
  requirementCadence: {},
  forcedChoices: {},
  routeConfirmed: {},
  missingReplyKeys: [],
  requestChanges: [],
};

export function App() {
  const [host, setHost] = useState<HostContext | null>(null);
  const [surface, setSurface] = useState<SurfaceKind>('globalPage');
  const [view, setView] = useState<ReviewViewPayload | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [overrides, setOverrides] = useState<WhatIfOverride>(EMPTY_OVERRIDES);
  const [sampleActorId, setSampleActorId] = useState<string | undefined>(undefined);
  const [scenarioKey, setScenarioKey] = useState<'commercial' | 'hr'>('commercial');
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [liveRoutines, setLiveRoutines] = useState<LiveRoutineSummary[]>([]);

  const announce = (msg: string) => setAnnouncement(msg);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const loadSample = useCallback(
    async (scenario: 'commercial' | 'hr', actor?: string, forceLocal = false) => {
      setBusy(true);
      setError(null);
      const res = await callCommand<ReviewViewPayload>(
        'openReview',
        {
          mode: 'SAMPLE',
          scenarioKey: scenario,
          sampleActorId: actor,
        },
        { forceLocalSample: forceLocal },
      );
      if (res.ok) {
        setView(res.data);
        setScenarioKey(scenario);
        setSampleActorId(res.data.actorId);
        setOverrides(EMPTY_OVERRIDES);
      } else {
        setError(res.error);
      }
      setBusy(false);
    },
    [],
  );

  const loadLiveReview = useCallback(async (reviewId: string) => {
    setBusy(true);
    setError(null);
    const res = await callCommand<ReviewViewPayload>('openReview', {
      mode: 'LIVE',
      reviewId,
    });
    if (res.ok) {
      setView(res.data);
      setOverrides(EMPTY_OVERRIDES);
      setActiveTab('cost');
    } else {
      setError(res.error);
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    let mounted = true;
    const init = async () => {
      const h = await detectHostContext();
      if (!mounted) return;
      setHost(h);
      setSurface(h.surface);
      if (h.theme) setTheme(h.theme);

      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get('tab') as TabKey | null;
      if (tabParam && ['overview', 'define', 'cost', 'rehearse', 'repair', 'trial', 'impact', 'live'].includes(tabParam)) {
        setActiveTab(tabParam);
      }

      if (h.isForge && h.initialReviewId && !h.initialReviewId.startsWith('sample:')) {
        await loadLiveReview(h.initialReviewId);
      } else if (h.isForge && h.surface === 'contextMenu') {
        // Confluence selection: price against the signed-in user's most recently updated live routine.
        const list = await callCommand<{ routines: LiveRoutineSummary[] }>('listRoutines', { mode: 'LIVE' });
        const live = list.ok ? [...list.data.routines].filter((r) => r.environment === 'LIVE').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : [];
        if (!mounted) return;
        setLiveRoutines(live);
        const res = live[0] ? await callCommand<ReviewViewPayload>('openReview', { mode: 'LIVE', reviewId: live[0].reviewId }) : null;
        if (mounted && res?.ok) setView(res.data);
        else await loadSample('commercial', undefined, true);
      } else if (h.isForge && h.surface === 'issuePanel' && h.issueId) {
        const res = await callCommand<ReviewViewPayload>('openReview', {
          mode: 'LIVE',
          anchor: { kind: 'JIRA_ISSUE', id: h.issueId },
          surface: 'issuePanel',
        });
        if (mounted && res.ok) setView(res.data);
        else await loadSample('commercial', undefined, true);
      } else {
        await loadSample('commercial', undefined, true);
      }
    };
    void init();
    return () => {
      mounted = false;
    };
  }, [loadLiveReview, loadSample]);

  const forceLocal = !host?.isForge || view?.environment === 'SAMPLE';

  const runRehearse = async (nextOverrides: WhatIfOverride) => {
    if (!view) return;
    setOverrides(nextOverrides);
    setBusy(true);
    setError(null);
    const res = await callCommand<ReviewViewPayload>(
      'rehearse',
      {
        reviewId: view.reviewId,
        mode: view.environment,
        overrides: nextOverrides,
        sampleActorId: view.environment === 'SAMPLE' ? sampleActorId : undefined,
      },
      { forceLocalSample: forceLocal },
    );
    if (res.ok) {
      setView(res.data);
      announce(
        `Model updated: optimal plan is ${formatMinutes(res.data.planResult.chosenPlan?.recurringMinutes ?? null)}.`,
      );
    } else {
      setError(res.error);
    }
    setBusy(false);
  };

  const handleSaveVersion = async (patch: Record<string, unknown>, reason: string) => {
    if (!view) return;
    setBusy(true);
    setError(null);
    const res = await callCommand<ReviewViewPayload>(
      'saveVersion',
      {
        commandId: makeCmdId('save'),
        expectedRevision: view.revision,
        reviewId: view.reviewId,
        mode: view.environment,
        patch,
        reason,
        sampleActorId: view.environment === 'SAMPLE' ? sampleActorId : undefined,
      },
      { forceLocalSample: forceLocal },
    );
    if (res.ok) {
      setView(res.data);
      setOverrides(EMPTY_OVERRIDES);
      announce(`Saved version ${res.data.config.version}.`);
    } else {
      setError(res.error);
    }
    setBusy(false);
  };

  const handleConfirmOrigin = async (sourceRuleId: string, origin: SourceOrigin) => {
    if (!view) return;
    setBusy(true);
    setError(null);
    const res = await callCommand<ReviewViewPayload>(
      'confirmOrigin',
      {
        commandId: makeCmdId('orig'),
        expectedRevision: view.revision,
        reviewId: view.reviewId,
        mode: view.environment,
        sourceRuleId,
        origin,
        sampleActorId: view.environment === 'SAMPLE' ? sampleActorId : undefined,
      },
      { forceLocalSample: forceLocal },
    );
    if (res.ok) {
      setView(res.data);
      setOverrides(EMPTY_OVERRIDES);
      announce(
        `Origin updated to ${origin}. Optimal plan is now ${formatMinutes(res.data.planResult.chosenPlan?.recurringMinutes ?? null)}.`,
      );
    } else {
      setError(res.error);
    }
    setBusy(false);
  };

  const handleConfirmUse = async (input: { discoveryLinkId?: string; routeId?: string; requirementId?: string; decision: string }) => {
    if (!view) return;
    setBusy(true);
    setError(null);
    const res = await callCommand<ReviewViewPayload>(
      'confirmUse',
      {
        commandId: makeCmdId('use'),
        expectedRevision: view.revision,
        reviewId: view.reviewId,
        mode: view.environment,
        ...input,
        sampleActorId: view.environment === 'SAMPLE' ? sampleActorId : undefined,
      },
      { forceLocalSample: forceLocal },
    );
    if (res.ok) {
      setView(res.data);
      announce('Requirement confirmation saved.');
    } else {
      setError(res.error);
    }
    setBusy(false);
  };

  const handleResetSample = async () => {
    setBusy(true);
    setError(null);
    const res = await callCommand<ReviewViewPayload>('resetSample', { scenarioKey }, { forceLocalSample: true });
    if (res.ok) {
      setView(res.data);
      setSampleActorId(res.data.actorId);
      setOverrides(EMPTY_OVERRIDES);
      announce('Sample workspace reset to its initial state.');
    } else {
      setError(res.error);
    }
    setBusy(false);
  };

  const handleSwitchActor = async (actorId: string) => {
    if (!view || view.environment !== 'SAMPLE') return;
    setSampleActorId(actorId);
    setBusy(true);
    const res = await callCommand<ReviewViewPayload>(
      'openReview',
      { mode: 'SAMPLE', reviewId: view.reviewId, sampleActorId: actorId },
      { forceLocalSample: true },
    );
    if (res.ok) {
      setView(res.data);
      announce(`Switched sample identity to ${res.data.actorDisplayName}.`);
    } else {
      setError(res.error);
    }
    setBusy(false);
  };

  const handleAdvanceClock = async (advanceMinutes: number) => {
    if (!view || view.environment !== 'SAMPLE') return;
    setBusy(true);
    const res = await callCommand<ReviewViewPayload>(
      'advanceSampleClock',
      { reviewId: view.reviewId, mode: 'SAMPLE', advanceMinutes, sampleActorId },
      { forceLocalSample: true },
    );
    if (res.ok) {
      setView(res.data);
      announce(`Virtual clock updated to ${res.data.now}.`);
    } else {
      setError(res.error);
    }
    setBusy(false);
  };

  const handleTrialMutation = async (cmd: Parameters<typeof callCommand>[0], extra: Record<string, unknown>, msg: string) => {
    if (!view) return;
    setBusy(true);
    setError(null);
    const res = await callCommand<ReviewViewPayload>(
      cmd,
      {
        commandId: makeCmdId(cmd),
        expectedRevision: view.revision,
        reviewId: view.reviewId,
        mode: view.environment,
        sampleActorId: view.environment === 'SAMPLE' ? sampleActorId : undefined,
        ...extra,
      },
      { forceLocalSample: forceLocal },
    );
    if (res.ok) {
      setView(res.data);
      announce(msg);
    } else {
      setError(res.error);
    }
    setBusy(false);
  };

  const handlePreviewStage = async (): Promise<ActionPreviewItem[] | null> => {
    if (!view?.trial) return null;
    setBusy(true);
    setError(null);
    const res = await callCommand<{ preview: ActionPreviewItem[] }>(
      'stageTrial',
      {
        commandId: makeCmdId('prevstage'),
        expectedRevision: view.revision,
        reviewId: view.reviewId,
        mode: view.environment,
        planHash: view.trial.planHash,
        previewOnly: true,
        sampleActorId: view.environment === 'SAMPLE' ? sampleActorId : undefined,
      },
      { forceLocalSample: forceLocal },
    );
    setBusy(false);
    if (res.ok) return res.data.preview;
    setError(res.error);
    return null;
  };

  const handlePreviewFollowUps = async (obligationId: string, subjectIds: string[]): Promise<ActionPreviewItem[] | null> => {
    if (!view?.trial) return null;
    setBusy(true);
    setError(null);
    const res = await callCommand<{ previews: ActionPreviewItem[] }>(
      'previewActions',
      {
        reviewId: view.reviewId,
        mode: view.environment,
        cycleKey: view.trial.cycleKey,
        obligationId,
        subjectIds,
        sampleActorId: view.environment === 'SAMPLE' ? sampleActorId : undefined,
      },
      { forceLocalSample: forceLocal },
    );
    setBusy(false);
    if (res.ok) return res.data.previews;
    setError(res.error);
    return null;
  };

  const handleRefresh = async () => {
    if (!view) {
      await loadSample(scenarioKey, sampleActorId, true);
      return;
    }
    if (view.environment === 'LIVE') await loadLiveReview(view.reviewId);
    else await loadSample(scenarioKey, sampleActorId, true);
  };

  if (!view && surface !== 'globalPage') {
    return (
      <main className="main-wrap main-wrap--narrow" id="main-content">
        <div className="card">Loading SUBTRACT…</div>
      </main>
    );
  }

  if (view && surface === 'issuePanel') {
    return (
      <>
        <IssuePanelSurface
          view={view}
          issueKey={host?.issueKey ?? view.config.subjects[0]?.key ?? ''}
          onConfirmOrigin={handleConfirmOrigin}
          onSubmitCheck={(inp) => handleTrialMutation('submitCheck', inp, 'Scoped check submitted.')}
          onSwitchActor={handleSwitchActor}
          onBackToGlobal={host?.isForge ? undefined : () => setSurface('globalPage')}
          busy={busy}
        />
        <div className="sr-only" aria-live="polite">{announcement}</div>
      </>
    );
  }

  if (view && surface === 'contextMenu') {
    return (
      <>
        <ContextMenuSurface
          view={view}
          pageId={host?.confluencePageId ?? 'brief-100'}
          selectedText={host?.selectedText ?? 'every Friday'}
          onBackToGlobal={host?.isForge ? undefined : () => setSurface('globalPage')}
          onRefresh={handleRefresh}
          liveRoutines={liveRoutines}
          onSelectRoutine={async (id) => {
            const res = await callCommand<ReviewViewPayload>('openReview', { mode: 'LIVE', reviewId: id });
            if (res.ok) setView(res.data);
            else setError(res.error);
          }}
          onViewUpdated={setView}
        />
        <div className="sr-only" aria-live="polite">{announcement}</div>
      </>
    );
  }

  if (surface === 'automationConfig' && (view || host?.isForge)) {
    return (
      <AutomationConfigSurface
        view={host?.isForge ? null : view}
        isForge={Boolean(host?.isForge)}
        savedInputs={host?.automationInputs}
        onBackToGlobal={host?.isForge ? undefined : () => setSurface('globalPage')}
      />
    );
  }

  return (
    <>
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <Header
        view={view}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        onResetSample={() => void handleResetSample()}
        onSwitchScenario={(sc) => void loadSample(sc, undefined, true)}
        onSwitchActor={(aid) => void handleSwitchActor(aid)}
        onAdvanceClock={(m) => void handleAdvanceClock(m)}
        isForge={Boolean(host?.isForge)}
        onPreviewSurface={setSurface}
        busy={busy}
      />

      {view ? (
        <CycleBanner
          view={view}
          onOpenTrial={() => setActiveTab('trial')}
          onRestoreAll={() => void handleTrialMutation('restore', { reason: 'Restored original work from cycle banner' }, 'Original work restored.')}
          busy={busy}
        />
      ) : null}

      <main className="main-wrap" id="main-content" tabIndex={-1}>
        <ErrorBanner error={error} onDismiss={() => setError(null)} onRetry={() => void handleRefresh()} />

        {view?.environment === 'LIVE' && activeTab !== 'overview' && activeTab !== 'live' ? (
          <LiveCapturePanel view={view} onCaptured={() => loadLiveReview(view.reviewId)} busy={busy} />
        ) : null}

        {activeTab === 'overview' ? (
          <LandingView
            view={view}
            onExploreSample={async (sc = 'commercial') => {
              await loadSample(sc, undefined, true);
              setActiveTab('cost');
            }}
            onOpenLive={() => setActiveTab('live')}
            onNavigate={setActiveTab}
            busy={busy}
          />
        ) : activeTab === 'live' ? (
          <LiveSetupView
            isForge={Boolean(host?.isForge)}
            onOpenSample={async () => {
              await loadSample('commercial', undefined, true);
              setActiveTab('cost');
            }}
            onOpenLiveReview={(id) => void loadLiveReview(id)}
          />
        ) : !view ? (
          <div className="card">
            <p>{busy ? 'Loading review…' : 'No review loaded.'}</p>
            <button type="button" className="btn btn--primary" onClick={() => void loadSample('commercial', undefined, true)}>
              Load sample workspace
            </button>
          </div>
        ) : activeTab === 'define' ? (
          <DefineView
            key={`${view.reviewId}-v${view.config.version}`}
            view={view}
            onSaveVersion={handleSaveVersion}
            onConfirmUse={handleConfirmUse}
            onNext={() => setActiveTab('cost')}
            busy={busy}
          />
        ) : activeTab === 'cost' ? (
          <CostView view={view} onNext={() => setActiveTab('rehearse')} />
        ) : activeTab === 'rehearse' ? (
          <RehearseView
            view={view}
            assumeAllIndependent={overrides.assumeAllIndependent}
            onToggleAssumeAll={(next) => void runRehearse({ ...overrides, assumeAllIndependent: next })}
            onConfirmOrigin={handleConfirmOrigin}
            missingReplyKey={overrides.missingReplyKeys[0] ?? null}
            onSimulateMissingReply={(key) => void runRehearse({ ...overrides, missingReplyKeys: key ? [key] : [] })}
            onNext={() => setActiveTab('repair')}
            busy={busy}
          />
        ) : activeTab === 'repair' ? (
          <RepairView
            view={view}
            overrides={overrides}
            onChangeOverrides={(next) => void runRehearse(next)}
            onResetOverrides={() => void runRehearse(EMPTY_OVERRIDES)}
            onSaveOverrides={() =>
              handleSaveVersion(
                {
                  sourceOrigins: overrides.sourceOrigins,
                  stepMinutes: overrides.stepMinutes,
                  stepAvailable: overrides.stepAvailable,
                  requirementActive: overrides.requirementActive,
                  requirementCadence: overrides.requirementCadence,
                  routeConfirmed: overrides.routeConfirmed,
                },
                'Saved what-if assumptions',
              )
            }
            onConfirmUse={handleConfirmUse}
            onGoToTrial={() => setActiveTab('trial')}
            busy={busy}
          />
        ) : activeTab === 'trial' ? (
          <TrialView
            view={view}
            onProposeTrial={(cycleKey, startInParallel) =>
              handleTrialMutation('proposeTrial', { cycleKey, startInParallel }, `Trial proposed for ${cycleKey}.`)
            }
            onSignTrial={(role: Role, scope?: string) =>
              handleTrialMutation(
                'signTrial',
                { role, scope, planHash: view.trial?.planHash ?? '', cycleKey: view.trial?.cycleKey ?? '' },
                `Signed trial as ${role}.`,
              )
            }
            onPreviewStage={handlePreviewStage}
            onStageTrial={(reviewedEffectKeys) =>
              handleTrialMutation(
                'stageTrial',
                { planHash: view.trial?.planHash ?? '', reviewedEffectKeys },
                'Replacement tasks staged.',
              )
            }
            onActivateTrial={() =>
              handleTrialMutation('activateTrial', { planHash: view.trial?.planHash ?? '' }, 'Trial activated.')
            }
            onAckInstruction={(scope, isResume) =>
              handleTrialMutation('acknowledgeInstruction', { scope, isResume }, 'Instruction acknowledged.')
            }
            onSubmitCheck={(inp) => handleTrialMutation('submitCheck', inp, 'Scoped check response saved.')}
            onEvaluateNow={() => handleTrialMutation('evaluateNow', {}, 'Moved to evaluation.')}
            onPreviewFollowUps={handlePreviewFollowUps}
            onCommitFollowUps={(effectKeys) =>
              handleTrialMutation(
                'commitActions',
                { planHash: view.trial?.planHash ?? '', cycleKey: view.trial?.cycleKey ?? '', effectKeys },
                'Follow-up work committed.',
              )
            }
            onAckAction={(actionId, markContacted) =>
              handleTrialMutation('acknowledge', { actionId, markContacted }, markContacted ? 'Human contact confirmed.' : 'Follow-up acknowledged.')
            }
            onWithdraw={(role, scope, reason) =>
              handleTrialMutation('withdraw', { role, scope, reason }, 'Approval withdrawn; recovery triggered.')
            }
            onRestore={(scopes, reason) =>
              handleTrialMutation('restore', { scopes, reason }, 'Original work restored.')
            }
            onReconcile={(actionId) => handleTrialMutation('reconcileAction', { actionId }, 'Reconciliation checked.')}
            onCloseTrial={(disposition) => handleTrialMutation('closeTrial', { disposition }, `Trial closed (${disposition}).`)}
            onSwitchSampleActor={(aid) => void handleSwitchActor(aid)}
            busy={busy}
          />
        ) : (
          <ImpactView
            view={view}
            onRecordEffort={async (inp) => {
              setBusy(true);
              setError(null);
              const res = await callCommand<{ view: ReviewViewPayload; deduplicated: boolean }>(
                'recordEffort',
                {
                  commandId: makeCmdId('eff'),
                  reviewId: view.reviewId,
                  mode: view.environment,
                  sampleActorId: view.environment === 'SAMPLE' ? sampleActorId : undefined,
                  ...inp,
                },
                { forceLocalSample: forceLocal },
              );
              if (res.ok) {
                setView(res.data.view);
                announce(res.data.deduplicated ? 'Duplicate effort entry ignored.' : 'Effort entry recorded.');
              } else {
                setError(res.error);
              }
              setBusy(false);
            }}
            onGoToTrial={() => setActiveTab('trial')}
            busy={busy}
          />
        )}
      </main>
    </>
  );
}
