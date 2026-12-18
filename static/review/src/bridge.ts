import type * as ForgeBridgeNs from '@forge/bridge';
import type { CommandResponse, ResolverCommand } from '@subtract/contracts';
import type { TrustedContext } from '../../../src/application/context.js';
import { SubtractService } from '../../../src/application/service.js';
import {
  FakeClock,
  FakeConfluenceAdapter,
  FakeGraphAdapter,
  FakeJiraAdapter,
  LocalJobQueue,
  LocalTrialStore,
} from '../../../src/adapters/local/index.js';

type ForgeBridgeModule = typeof ForgeBridgeNs;
let cachedForgeBridge: ForgeBridgeModule | null | undefined;

/**
 * Lazily loads `@forge/bridge` ONLY inside a Forge Custom UI iframe because
 * `@forge/bridge` calls `getCallBridge()` eagerly at module evaluation time and
 * throws `BridgeAPIError` when opened directly in a standalone browser.
 */
async function loadForgeBridge(): Promise<ForgeBridgeModule | null> {
  if (cachedForgeBridge !== undefined) return cachedForgeBridge;
  if (!isInsideForge()) {
    cachedForgeBridge = null;
    return null;
  }
  try {
    cachedForgeBridge = await import('@forge/bridge');
    return cachedForgeBridge;
  } catch {
    cachedForgeBridge = null;
    return null;
  }
}

export type SurfaceKind = 'globalPage' | 'issuePanel' | 'contextMenu' | 'automationConfig';

export interface HostContext {
  isForge: boolean;
  surface: SurfaceKind;
  initialReviewId?: string;
  issueId?: string;
  issueKey?: string;
  confluencePageId?: string;
  selectedText?: string;
  /** Saved inputs of a Jira Automation action being configured (automationConfig surface). */
  automationInputs?: Record<string, unknown>;
  theme?: 'light' | 'dark';
  capabilities: {
    confluenceConnected: boolean;
    graphEnabled: boolean;
    rovoEnabled: boolean;
  };
}

const TESTER_KEY = 'subtract_tester_ns_v1';
const STORE_PREFIX = 'subtract_sample_store_v1:';
const CLOCK_PREFIX = 'subtract_sample_clock_v1:';

function getOrCreateTesterNamespace(): string {
  try {
    const existing = window.localStorage.getItem(TESTER_KEY);
    if (existing) return existing;
    const generated =
      typeof window.crypto?.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(TESTER_KEY, generated);
    return generated;
  } catch {
    return 'ephemeral-tester';
  }
}

function readQueryCapabilities(): HostContext['capabilities'] {
  const params = new URLSearchParams(window.location.search);
  return {
    confluenceConnected: params.get('confluence') !== 'off',
    graphEnabled: params.get('graph') !== 'off',
    rovoEnabled: params.get('rovo') !== 'off',
  };
}

class LocalSampleBridge {
  private readonly service: SubtractService;
  private readonly store: LocalTrialStore;
  private readonly namespace: string;
  private readonly clock: FakeClock;

  constructor() {
    this.namespace = getOrCreateTesterNamespace();
    let initialJson: string | null = null;
    let initialClock = '2026-12-04T11:30:00Z';
    try {
      initialJson = window.localStorage.getItem(STORE_PREFIX + this.namespace);
      initialClock = window.localStorage.getItem(CLOCK_PREFIX + this.namespace) ?? initialClock;
    } catch {
      // ignore
    }

    this.clock = new FakeClock(initialClock);
    const saveClock = (iso: string) => {
      try {
        window.localStorage.setItem(CLOCK_PREFIX + this.namespace, iso);
      } catch {
        // ignore
      }
    };
    const origSet = this.clock.setIso.bind(this.clock);
    const origAdv = this.clock.advanceMinutes.bind(this.clock);
    this.clock.setIso = (iso: string) => {
      origSet(iso);
      saveClock(this.clock.now());
    };
    this.clock.advanceMinutes = (m: number) => {
      origAdv(m);
      saveClock(this.clock.now());
    };

    this.store = new LocalTrialStore({
      autoMigrate: true,
      initialJson,
      onPersist: (json) => {
        try {
          window.localStorage.setItem(STORE_PREFIX + this.namespace, json);
        } catch {
          // ignore
        }
      },
    });

    const jira = new FakeJiraAdapter();
    const confluence = new FakeConfluenceAdapter();
    confluence.addPage({
      id: 'brief-100',
      title: 'Commercial Operations Operating Brief',
      spaceKey: 'OPS',
      version: 7,
      visibleText:
        'Regional leads must submit all five detailed update packs every Friday by 13:00 UTC. Operations shares a single reviewed list of blocked campaigns and promised-date changes every Friday afternoon. Finance checks the linked Monthly Finance Close Checklist at month end.',
      updatedAt: '2026-10-08T15:00:00Z',
      disclosureLevel: 'SHARED_SUMMARY',
    });

    const graph = new FakeGraphAdapter();
    const clocks = new Map();
    clocks.set(`sample-ns:${this.namespace}`, this.clock);

    this.service = new SubtractService({
      store: this.store,
      sampleStore: this.store,
      workSource: jira,
      workWriter: jira,
      pageSource: confluence,
      graphDiscovery: graph,
      queue: new LocalJobQueue(),
      clock: this.clock,
      sampleClocks: clocks,
    });
  }

  private buildCtx(): TrustedContext {
    const caps = readQueryCapabilities();
    return {
      installationId: `local:${this.namespace}`,
      cloudId: `local-cloud:${this.namespace}`,
      actorId: 'sample:actor:coord-ops',
      isAuthenticated: true,
      environment: 'SAMPLE',
      isForgeHosted: false,
      testerNamespace: this.namespace,
      capabilities: {
        ...caps,
        jiraWriteEnabled: false,
      },
    };
  }

  async invoke<T>(command: ResolverCommand, payload?: unknown): Promise<CommandResponse<T>> {
    const ctx = this.buildCtx();
    const svc = this.service as unknown as Record<string, (c: TrustedContext, p?: unknown) => Promise<unknown>>;
    const fn = svc[command];
    if (typeof fn !== 'function') {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_ACTION',
          message: `Unsupported command: ${command}`,
          retryable: false,
          correlationId: 'local-unsupported',
        },
      };
    }
    const result = await fn.call(this.service, ctx, payload);
    if (command === 'checkAutomationMode') {
      return {
        ok: true,
        data: result as T,
        meta: {
          revision: 0,
          mode: 'SAMPLE',
          evidenceStatus: 'COMPLETE',
          nextActions: [],
          correlationId: 'local-auto',
          now: this.clock.now(),
          schemaReady: true,
        },
      };
    }
    if (command === 'resetSample') {
      const scenario = (payload as { scenarioKey?: string } | undefined)?.scenarioKey;
      try {
        window.localStorage.setItem(
          CLOCK_PREFIX + this.namespace,
          scenario === 'hr' ? '2026-11-09T10:00:00Z' : '2026-12-04T11:30:00Z',
        );
      } catch {
        // ignore
      }
    }
    return JSON.parse(JSON.stringify(result)) as CommandResponse<T>;
  }
}

let cachedLocal: LocalSampleBridge | null = null;
let cachedHost: HostContext | null = null;

function getLocal(): LocalSampleBridge {
  if (!cachedLocal) cachedLocal = new LocalSampleBridge();
  return cachedLocal;
}

export function isInsideForge(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export async function detectHostContext(): Promise<HostContext> {
  if (cachedHost) return cachedHost;
  const params = new URLSearchParams(window.location.search);
  const querySurface = params.get('surface') as SurfaceKind | null;
  const queryCaps = readQueryCapabilities();

  const bridge = await loadForgeBridge();
  if (bridge) {
    try {
      const ctx = await Promise.race([
        bridge.view.getContext(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
      ]);
      if (ctx) {
        const modKey = ctx.moduleKey ?? '';
        const surface: SurfaceKind = modKey.includes('issue-panel')
          ? 'issuePanel'
          : modKey.includes('context-menu')
            ? 'contextMenu'
            : modKey.includes('automation')
              ? 'automationConfig'
              : querySurface ?? 'globalPage';
        const ext = (ctx.extension ?? {}) as Record<string, unknown>;
        const issue = ext.issue as { id?: string; key?: string } | undefined;
        const content = ext.content as { id?: string } | undefined;
        cachedHost = {
          isForge: true,
          surface,
          initialReviewId: params.get('reviewId') ?? undefined,
          issueId: issue?.id,
          issueKey: issue?.key,
          confluencePageId: content?.id,
          selectedText: typeof ext.selectedText === 'string' ? ext.selectedText : undefined,
          automationInputs:
            ext.data && typeof ext.data === 'object' && (ext.data as { inputs?: unknown }).inputs && typeof (ext.data as { inputs?: unknown }).inputs === 'object'
              ? ((ext.data as { inputs: Record<string, unknown> }).inputs)
              : undefined,
          theme: ctx.theme?.colorMode === 'dark' ? 'dark' : 'light',
          capabilities: queryCaps,
        };
        try {
          await bridge.view.theme.enable();
        } catch {
          // ignore if theme bridge unavailable
        }
        return cachedHost;
      }
    } catch {
      // fall back to local standalone sample bridge
    }
  }

  cachedHost = {
    isForge: false,
    surface: querySurface && ['globalPage', 'issuePanel', 'contextMenu', 'automationConfig'].includes(querySurface) ? querySurface : 'globalPage',
    initialReviewId: params.get('reviewId') ?? undefined,
    issueId: params.get('issueId') ?? 'PROJ-104',
    issueKey: params.get('issueKey') ?? 'PROJ-104',
    confluencePageId: params.get('pageId') ?? 'brief-100',
    selectedText: params.get('selectedText') ?? 'every Friday',
    theme: params.get('theme') === 'dark' ? 'dark' : 'light',
    capabilities: queryCaps,
  };
  return cachedHost;
}

export async function callCommand<T>(
  command: ResolverCommand,
  payload?: unknown,
  opts?: { forceLocalSample?: boolean },
): Promise<CommandResponse<T>> {
  const host = await detectHostContext();
  if (host.isForge && !opts?.forceLocalSample) {
    try {
      const bridge = await loadForgeBridge();
      if (!bridge) throw new Error('Bridge unavailable');
      const res = (await bridge.invoke(command, (payload ?? {}) as Record<string, unknown>)) as CommandResponse<T>;
      if (command === 'checkAutomationMode') {
        return {
          ok: true,
          data: res as unknown as T,
          meta: { revision: 0, mode: 'LIVE', evidenceStatus: 'COMPLETE', nextActions: [], correlationId: 'forge-auto', now: new Date().toISOString(), schemaReady: true },
        };
      }
      return res;
    } catch {
      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Could not reach the SUBTRACT backend function. Check connectivity and retry.',
          retryable: true,
          nextAction: 'Retry or switch to the bundled offline sample workspace.',
          correlationId: 'bridge-err',
        },
      };
    }
  }
  return getLocal().invoke<T>(command, payload);
}

export async function openRovoAssistant(prompt: string): Promise<{ opened: boolean; reason?: string }> {
  const host = await detectHostContext();
  if (!host.capabilities.rovoEnabled) {
    return { opened: false, reason: 'Rovo is disabled in this environment.' };
  }
  if (!host.isForge) {
    return { opened: false, reason: 'Rovo chat bridge is available when installed in Jira/Confluence.' };
  }
  try {
    const bridge = await loadForgeBridge();
    if (!bridge) return { opened: false, reason: 'Rovo bridge unavailable.' };
    const available = await bridge.rovo.isEnabled();
    if (!available) return { opened: false, reason: 'Rovo is not enabled on this Atlassian site.' };
    await bridge.rovo.open({ type: 'forge', agentKey: 'subtract-reviewer-agent', agentName: 'SUBTRACT Reviewer', prompt });
    return { opened: true };
  } catch {
    return { opened: false, reason: 'Could not open Rovo sidebar; use the deterministic clarification below.' };
  }
}

export async function openGlobalReview(reviewId: string, tab?: string): Promise<void> {
  const host = await detectHostContext();
  const safeUrl = `?reviewId=${encodeURIComponent(reviewId)}${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`;
  if (host.isForge) {
    try {
      const bridge = await loadForgeBridge();
      if (bridge) {
        await bridge.router.navigate(safeUrl);
        return;
      }
    } catch {
      // fallback
    }
  }
  window.location.assign(`${window.location.pathname}${safeUrl}`);
}

/** Automation action inputs as declared in manifest.yml (all strings; occurrence optional). */
export interface AutomationActionInputs {
  reviewId: string;
  region: string;
  occurrence?: string;
}

/**
 * Saves Automation action configuration. Automation keeps "Next" disabled until view.submit() is
 * called, and rejects fields not declared as inputs, so only declared, non-empty fields are sent.
 */
export async function submitAutomationConfig(inputs: AutomationActionInputs): Promise<boolean> {
  const bridge = await loadForgeBridge();
  if (!bridge) return false;
  const payload: Record<string, string> = { reviewId: inputs.reviewId, region: inputs.region };
  if (inputs.occurrence) payload.occurrence = inputs.occurrence;
  try {
    await bridge.view.submit(payload);
    return true;
  } catch {
    return false;
  }
}

/** Subscribes to Automation's native "Next" (AUTOMATION_ACTION_SUBMIT); returns an unsubscribe function. */
export async function onAutomationSubmit(cb: () => void): Promise<() => void> {
  const bridge = await loadForgeBridge();
  if (!bridge) return () => {};
  try {
    const sub = await bridge.events.on('AUTOMATION_ACTION_SUBMIT', cb);
    return () => {
      void sub.unsubscribe();
    };
  } catch {
    return () => {};
  }
}

export function makeCmdId(prefix = 'cmd'): string {
  if (typeof window.crypto?.randomUUID === 'function') {
    return `${prefix}-${window.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
