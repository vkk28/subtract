import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CommandResponse, ErrorPayload, ResolverCommand } from '@subtract/contracts';
import { ValidationPanel } from './components/ValidationPanel';
import type { ReviewViewPayload } from '../../../src/application/service.js';
import type { WorkItem } from '../../../src/application/extensions.js';
import {
  callCommand,
  detectHostContext,
  makeCmdId,
  readDeepLink,
  writeDeepLink,
  type Destination,
  type HostContext,
  type SurfaceKind,
} from './bridge.js';
import { ActionsContext, type ActionsApi, type RunResult } from './components/actions.js';
import { BrandMark } from './components/BrandMark.js';
import { CycleBanner } from './components/CycleBanner.js';
import { ErrorBanner } from './components/ErrorBanner.js';
import { Header } from './components/Header.js';
import { MyWorkView } from './components/MyWorkView.js';

const DecisionsView = lazy(() => import('./components/DecisionsView.js').then((m) => ({ default: m.DecisionsView })));
const TrialsResultsView = lazy(() => import('./components/TrialsResultsView.js').then((m) => ({ default: m.TrialsResultsView })));
const SetupWizard = lazy(() => import('./components/SetupWizard.js').then((m) => ({ default: m.SetupWizard })));
const SandboxBuilder = lazy(() => import('./components/SandboxBuilder.js').then((m) => ({ default: m.SandboxBuilder })));
const DecisionRecordModal = lazy(() => import('./components/DecisionRecordView.js').then((m) => ({ default: m.DecisionRecordModal })));
const IssuePanelSurface = lazy(() => import('./components/IssuePanelSurface.js').then((m) => ({ default: m.IssuePanelSurface })));
const ContextMenuSurface = lazy(() => import('./components/ContextMenuSurface.js').then((m) => ({ default: m.ContextMenuSurface })));
const AutomationConfigSurface = lazy(() => import('./components/AutomationConfigSurface.js').then((m) => ({ default: m.AutomationConfigSurface })));

interface RoutineSummary {
  reviewId: string;
  title: string;
  updatedAt: string;
  environment: string;
}
interface Candidate {
  reviewId: string;
  title: string;
  matchReason: string;
}
type Mode = 'SAMPLE' | 'LIVE';

function isViewPayload(x: unknown): x is ReviewViewPayload {
  return Boolean(x && typeof x === 'object' && 'reviewId' in x && 'config' in x && 'revision' in x);
}

export function App() {
  const [host, setHost] = useState<HostContext | null>(null);
  const [surface, setSurface] = useState<SurfaceKind>('globalPage');
  const [mode, setMode] = useState<Mode>('SAMPLE');
  const [view, setView] = useState<ReviewViewPayload | null>(null);
  const [destination, setDestination] = useState<Destination>('work');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [booting, setBooting] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const [routines, setRoutines] = useState<RoutineSummary[]>([]);
  const [work, setWork] = useState<{ items: WorkItem[] | null; loading: boolean; error: string | null }>({ items: null, loading: false, error: null });
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [wizard, setWizard] = useState(false);
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [activeRecordId, setActiveRecordId] = useState<string | null>(null);
  const [scenarioKey, setScenarioKey] = useState<'commercial' | 'hr'>('commercial');
  const [sampleActorId, setSampleActorId] = useState<string | undefined>();
  const [scope, setScope] = useState<string | undefined>();

  // Stale-response guard: only the newest request of a kind may change what is on screen.
  const epoch = useRef(0);
  const viewRef = useRef<ReviewViewPayload | null>(null);
  viewRef.current = view;
  const modeRef = useRef<Mode>(mode);
  modeRef.current = mode;
  const actorRef = useRef<string | undefined>(sampleActorId);
  actorRef.current = sampleActorId;

  const isSample = mode === 'SAMPLE';
  const forceLocal = (m: Mode) => m === 'SAMPLE';

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const announce = useCallback((m: string) => setAnnouncement(m), []);

  const call = useCallback(
    <T,>(cmd: ResolverCommand, payload: Record<string, unknown>, m: Mode): Promise<CommandResponse<T>> =>
      callCommand<T>(cmd, payload, { forceLocalSample: forceLocal(m) }),
    [],
  );

  const openView = useCallback(
    async (reviewId: string, m: Mode, actor?: string): Promise<boolean> => {
      const mine = ++epoch.current;
      setBusy(true);
      setError(null);
      const res = await call<ReviewViewPayload>('openReview', { mode: m, reviewId, sampleActorId: m === 'SAMPLE' ? actor : undefined }, m);
      if (mine !== epoch.current) return false;
      setBusy(false);
      if (res.ok) {
        setView(res.data);
        if (m === 'SAMPLE') {
          setSampleActorId(res.data.actorId);
          setScenarioKey(res.data.config.domain === 'HR' ? 'hr' : 'commercial');
        }
        return true;
      }
      setError(res.error);
      return false;
    },
    [call],
  );

  const loadSample = useCallback(
    async (scenario: 'commercial' | 'hr', actor?: string) => {
      const mine = ++epoch.current;
      setMode('SAMPLE');
      setBusy(true);
      setError(null);
      const res = await call<ReviewViewPayload>('openReview', { mode: 'SAMPLE', scenarioKey: scenario, sampleActorId: actor }, 'SAMPLE');
      if (mine !== epoch.current) return;
      setBusy(false);
      if (res.ok) {
        setView(res.data);
        setScenarioKey(scenario);
        setSampleActorId(res.data.actorId);
      } else setError(res.error);
    },
    [call],
  );

  const loadRoutines = useCallback(
    async (m: Mode) => {
      const res = await call<{ routines: RoutineSummary[] }>('listRoutines', { mode: m }, m);
      if (res.ok) {
        setRoutines(res.data.routines.filter((r) => r.environment === m));
        return res.data.routines.filter((r) => r.environment === m);
      }
      setError(res.error);
      return [];
    },
    [call],
  );

  const loadWork = useCallback(
    async (m: Mode, actor?: string) => {
      setWork((w) => ({ ...w, loading: true, error: null }));
      const res = await call<{ items: WorkItem[] }>('getMyWork', { mode: m, sampleActorId: m === 'SAMPLE' ? actor : undefined }, m);
      if (modeRef.current !== m) return;
      if (res.ok) setWork({ items: res.data.items, loading: false, error: null });
      else setWork({ items: null, loading: false, error: res.error.message });
    },
    [call],
  );

  /* ─────────── Boot ─────────── */
  useEffect(() => {
    let mounted = true;
    void (async () => {
      const h = await detectHostContext();
      if (!mounted) return;
      setHost(h);
      setSurface(h.surface);
      if (h.theme) setTheme(h.theme);
      const link = await readDeepLink();
      if (!mounted) return;
      if (link.view) setDestination(link.view);
      setScope(link.scope);
      if (link.recordId) setActiveRecordId(link.recordId);

      if (!h.isForge) {
        setMode('SAMPLE');
        const sampleReview = link.reviewId?.startsWith('sample:') ? link.reviewId : undefined;
        await loadSample(sampleReview?.includes('hr') ? 'hr' : 'commercial');
        if (mounted) setBooting(false);
        return;
      }

      // Inside Jira or Confluence: live data only. A failure shows a recovery state, never sample data.
      setMode('LIVE');
      if (h.surface === 'issuePanel' && h.issueId) {
        const res = await callCommand<{ candidates: Candidate[] }>('resolveContext', { mode: 'LIVE', anchor: { kind: 'JIRA_ISSUE', id: h.issueId } });
        if (!mounted) return;
        if (res.ok) {
          setCandidates(res.data.candidates);
          if (res.data.candidates.length === 1) await openView(res.data.candidates[0]!.reviewId, 'LIVE');
        } else setError(res.error);
      } else if (h.surface === 'contextMenu') {
        const list = await loadRoutines('LIVE');
        if (!mounted) return;
        const first = link.reviewId ?? [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.reviewId;
        if (first) await openView(first, 'LIVE');
      } else if (h.surface === 'globalPage') {
        const list = await loadRoutines('LIVE');
        if (!mounted) return;
        const target = link.reviewId ?? (list.length === 1 ? list[0]!.reviewId : undefined);
        if (target) await openView(target, 'LIVE');
        await loadWork('LIVE');
      }
      if (mounted) setBooting(false);
    })();
    return () => {
      mounted = false;
    };
  }, [loadSample, loadRoutines, loadWork, openView]);

  // Work list follows the signed-in (or sample) actor.
  useEffect(() => {
    if (booting || surface !== 'globalPage') return;
    void loadWork(mode, sampleActorId);
    if (mode === 'SAMPLE') void loadRoutines('SAMPLE');
  }, [booting, surface, mode, sampleActorId, view?.revision, loadWork, loadRoutines]);

  // Keep the URL in step with the screen.
  useEffect(() => {
    if (booting || surface !== 'globalPage') return;
    void writeDeepLink({ reviewId: view?.reviewId, view: destination, scope, cycle: view?.trial?.cycleKey, recordId: activeRecordId ?? undefined });
  }, [booting, surface, view?.reviewId, view?.trial?.cycleKey, destination, scope, activeRecordId]);

  /* ─────────── Actions shared with every screen ─────────── */
  const run = useCallback<ActionsApi['run']>(
    async (cmd, extra, okMessage): Promise<RunResult> => {
      const cur = viewRef.current;
      if (!cur) return { ok: false, error: { code: 'NOT_FOUND', message: 'No review is open.', retryable: false, correlationId: 'ui' } };
      const m = modeRef.current;
      const mine = ++epoch.current;
      setBusy(true);
      setError(null);
      const res = await call<unknown>(
        cmd,
        {
          commandId: makeCmdId(cmd),
          expectedRevision: cur.revision,
          reviewId: cur.reviewId,
          mode: m,
          sampleActorId: m === 'SAMPLE' ? actorRef.current : undefined,
          ...extra,
        },
        m,
      );
      if (mine !== epoch.current) return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Superseded by a newer action.', retryable: true, correlationId: 'ui' }, stale: true };
      setBusy(false);
      if (res.ok) {
        const d = res.data as unknown;
        const next = isViewPayload(d) ? d : d && typeof d === 'object' && isViewPayload((d as { view?: unknown }).view) ? ((d as { view: ReviewViewPayload }).view) : null;
        if (next) setView(next);
        else {
          const re = await call<ReviewViewPayload>('openReview', { mode: m, reviewId: cur.reviewId, sampleActorId: m === 'SAMPLE' ? actorRef.current : undefined }, m);
          if(mine!==epoch.current) return {ok:false,stale:true,error:{code:'STALE_REVISION',message:'Review changed.',retryable:true,correlationId:'ui'}};
          if (re.ok) setView(re.data);
        }
        announce(okMessage);
        return { ok: true };
      }
      if (res.error.code === 'STALE_REVISION') {
        const re = await call<ReviewViewPayload>('openReview', { mode: m, reviewId: cur.reviewId, sampleActorId: m === 'SAMPLE' ? actorRef.current : undefined }, m);
        if(mine!==epoch.current) return {ok:false,stale:true,error:{code:'STALE_REVISION',message:'Review changed.',retryable:true,correlationId:'ui'}};
          if (re.ok) setView(re.data);
        setError(res.error);
        return { ok: false, error: res.error, stale: true };
      }
      setError(res.error);
      return { ok: false, error: res.error };
    },
    [announce, call],
  );

  const read = useCallback<ActionsApi['read']>(
    async <T,>(cmd: ResolverCommand, extra: Record<string, unknown> = {}, opts?: { withReview?: boolean }) => {
      const cur = viewRef.current;
      const m = modeRef.current;
      const base: Record<string, unknown> = { mode: m, sampleActorId: m === 'SAMPLE' ? actorRef.current : undefined };
      if (opts?.withReview !== false && cur) {
        base.reviewId = cur.reviewId;
        base.expectedRevision = cur.revision;
      }
      return call<T>(cmd, { ...base, ...extra }, m);
    },
    [call],
  );

  const reload = useCallback(async () => {
    const cur = viewRef.current;
    if (cur) await openView(cur.reviewId, modeRef.current, actorRef.current);
    else if (modeRef.current === 'SAMPLE') await loadSample(scenarioKey, actorRef.current);
    await loadWork(modeRef.current, actorRef.current);
  }, [loadSample, loadWork, openView, scenarioKey]);

  const go = useCallback<ActionsApi['go']>((d, link) => {
    setDestination(d);
    setScope(link?.scope);
    if (link?.reviewId && link.reviewId !== viewRef.current?.reviewId) void openView(link.reviewId, modeRef.current, actorRef.current);
    window.scrollTo?.({ top: 0 });
  }, [openView]);

  const api = useMemo<ActionsApi>(() => ({ view, busy, run, read, announce, go, reload, isSample }), [view, busy, run, read, announce, go, reload, isSample]);

  /* ─────────── Sample controls ─────────── */
  const resetSample = async () => {
    const mine = ++epoch.current;
    setBusy(true);
    const res = await callCommand<ReviewViewPayload>('resetSample', { scenarioKey }, { forceLocalSample: true });
    if (mine !== epoch.current) return;
    setBusy(false);
    if (res.ok) {
      setView(res.data);
      setSampleActorId(res.data.actorId);
      announce('Sample workspace reset to its initial state.');
    } else setError(res.error);
  };
  const advanceClock = async (advanceMinutes: number) => {
    const cur = viewRef.current;
    if (!cur || modeRef.current !== 'SAMPLE') return;
    setBusy(true);
    const res = await callCommand<ReviewViewPayload>('advanceSampleClock', { reviewId: cur.reviewId, mode: 'SAMPLE', advanceMinutes, sampleActorId: actorRef.current }, { forceLocalSample: true });
    setBusy(false);
    if (res.ok) {
      setView(res.data);
      announce(`Sample clock moved to ${res.data.now}.`);
    } else setError(res.error);
  };
  const switchActor = async (actorId: string) => {
    const cur = viewRef.current;
    if (!cur || modeRef.current !== 'SAMPLE') return;
    setSampleActorId(actorId);
    await openView(cur.reviewId, 'SAMPLE', actorId);
    announce('Switched the sample identity.');
  };
  const openSampleFromLive = async () => {
    setView(null);
    setCandidates([]);
    await loadSample('commercial');
    setDestination('decisions');
  };

  const workCount = work.items?.length ?? 0;
  const hostIssueKey = host?.issueKey;

  /* ─────────── Single-purpose surfaces ─────────── */
  if (booting) {
    return (
      <main className="main-wrap main-wrap--narrow" id="main-content">
        <div className="card" role="status">Loading Subtract…</div>
      </main>
    );
  }

  const liveFailure = host?.isForge && !isSample && !view && error && surface !== 'automationConfig';
  const recovery = liveFailure ? (
    <main className="main-wrap main-wrap--narrow" id="main-content" data-testid="live-failure">
      <div className="card stack">
        <div className="row"><BrandMark size={24} decorative /><strong>Subtract</strong></div>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        <p className="muted">Nothing was changed. No sample data is shown in place of your live reviews.</p>
        <div className="row">
          <button type="button" className="btn btn--primary" onClick={() => { setError(null); setBooting(true); window.location.reload(); }}>Try again</button>
          <button type="button" className="btn" onClick={() => void openSampleFromLive()}>Open the sample instead</button>
        </div>
      </div>
    </main>
  ) : null;
  if (recovery) return recovery;

  const fallback = <p className="muted" role="status">Loading…</p>;
  const announcer = <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>;

  if (surface === 'automationConfig') {
    return (
      <Suspense fallback={fallback}>
        <AutomationConfigSurface view={host?.isForge ? null : view} isForge={Boolean(host?.isForge)} savedInputs={host?.automationInputs} onBackToGlobal={host?.isForge ? undefined : () => setSurface('globalPage')} />
      </Suspense>
    );
  }

  if (surface === 'issuePanel') {
    return (
      <ActionsContext.Provider value={api}>
        <Suspense fallback={fallback}>
          <IssuePanelSurface
            issueKey={hostIssueKey ?? view?.config.subjects[0]?.key ?? ''}
            candidates={candidates}
            onPick={(id) => void openView(id, modeRef.current, actorRef.current)}
            onSwitchActor={(a) => void switchActor(a)}
            onBackToGlobal={host?.isForge ? undefined : () => setSurface('globalPage')}
          />
        </Suspense>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        {announcer}
      </ActionsContext.Provider>
    );
  }

  if (surface === 'contextMenu') {
    return (
      <ActionsContext.Provider value={api}>
        <Suspense fallback={fallback}>
          <ContextMenuSurface
            pageId={host?.confluencePageId ?? 'brief-100'}
            selectedText={host?.selectedText ?? 'every Friday'}
            routines={routines}
            onPickRoutine={(id) => void openView(id, modeRef.current, actorRef.current)}
            onBackToGlobal={host?.isForge ? undefined : () => setSurface('globalPage')}
          />
        </Suspense>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        {announcer}
      </ActionsContext.Provider>
    );
  }

  /* ─────────── Workspace ─────────── */
  return (
    <ActionsContext.Provider value={api}>
      <a href="#main-content" className="skip-link">Skip to main content</a>
      {announcer}
      <Header
        view={view}
        destination={destination}
        onSelect={(d) => go(d)}
        workCount={workCount}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        onResetSample={() => void resetSample()}
        onSwitchScenario={(sc) => void loadSample(sc)}
        onSwitchActor={(a) => void switchActor(a)}
        onAdvanceClock={(m) => void advanceClock(m)}
        isForge={Boolean(host?.isForge)}
        isSampleMode={isSample}
        onOpenSample={() => void openSampleFromLive()}
        onPreviewSurface={setSurface}
        routines={routines}
        onPickRoutine={(id) => void openView(id, modeRef.current, actorRef.current)}
        busy={busy}
      />
      <CycleBanner />
      <main className="main-wrap" id="main-content" tabIndex={-1}>
        <ErrorBanner error={error} onDismiss={() => setError(null)} onRetry={() => void reload()} />
        <Suspense fallback={fallback}>
          {!isSample && view?.actorRoles.includes('EVALUATOR') ? <ValidationPanel key={view.reviewId}/> : sandboxOpen ? (
            <SandboxBuilder
              onCancel={() => setSandboxOpen(false)}
              onCreated={(created) => {
                setSandboxOpen(false);
                setView(created);
                setSampleActorId(created.actorId);
                void loadRoutines('SAMPLE');
                setDestination('decisions');
                announce(`Opened custom sandbox routine: ${created.config.title}.`);
              }}
            />
          ) : wizard ? (
            <SetupWizard
              hostIssueKey={hostIssueKey}
              onCancel={() => setWizard(false)}
              onOpenSandbox={isSample ? () => { setWizard(false); setSandboxOpen(true); } : undefined}
              onCreated={(id) => {
                setWizard(false);
                void (async () => {
                  await loadRoutines(modeRef.current);
                  await openView(id, modeRef.current);
                  setDestination('decisions');
                })();
              }}
            />
          ) : destination === 'work' ? (
            <MyWorkView
              items={work.items}
              loading={work.loading}
              error={work.error}
              hasReviews={routines.length > 0 || Boolean(view)}
              onRefresh={() => void loadWork(mode, sampleActorId)}
              onStartReview={() => (isSample ? void loadSample(scenarioKey) : setWizard(true))}
              onOpenSandbox={isSample ? () => setSandboxOpen(true) : undefined}
              openReview={(id, dest, sc) => go(dest, { reviewId: id, scope: sc })}
            />
          ) : !view ? (
            <div className="card stack">
              <p>{busy ? 'Opening the review…' : 'Choose a review to continue.'}</p>
              {isSample ? null : <button type="button" className="btn btn--primary" onClick={() => setWizard(true)}>Start a review</button>}
            </div>
          ) : destination === 'decisions' ? (
            <DecisionsView onPurged={() => { setView(null); setDestination('work'); void loadRoutines(modeRef.current); void loadWork(modeRef.current, actorRef.current); }} />
          ) : (
            <TrialsResultsView />
          )}
          {activeRecordId && view ? (
            <DecisionRecordModal recordId={activeRecordId} onClose={() => setActiveRecordId(null)} />
          ) : null}
        </Suspense>
      </main>
    </ActionsContext.Provider>
  );
}
