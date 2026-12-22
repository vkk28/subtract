import type * as ForgeBridgeNs from '@forge/bridge';
import type { CommandResponse, ResolverCommand } from '@subtract/contracts';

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

import type { LocalSampleBridge as LocalBridge } from './localSample.js';
let cachedLocal: LocalBridge | null = null;
let cachedHost: HostContext | null = null;
async function getLocal(): Promise<LocalBridge> {
  if (!cachedLocal) {
    const mod = await import('./localSample.js');
    cachedLocal = new mod.LocalSampleBridge();
  }
  return cachedLocal;
}
function readQueryCapabilities(): HostContext['capabilities'] {
  const params = new URLSearchParams(window.location.search);
  return {
    confluenceConnected: params.get('confluence') !== 'off',
    graphEnabled: params.get('graph') !== 'off',
    rovoEnabled: params.get('rovo') !== 'off',
  };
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
          message: 'Could not reach the Subtract backend function. Check connectivity and retry.',
          retryable: true,
          nextAction: 'Retry or switch to the bundled offline sample workspace.',
          correlationId: 'bridge-err',
        },
      };
    }
  }
  return (await getLocal()).invoke<T>(command, payload);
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
    await bridge.rovo.open({ type: 'forge', agentKey: 'subtract-reviewer-agent', agentName: 'Subtract Reviewer', prompt });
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

/* ───────────── Host-aware deep links (review, destination, group, cycle) ───────────── */

export type Destination = 'work' | 'decisions' | 'trials';

export interface DeepLink {
  reviewId?: string;
  view?: Destination;
  scope?: string;
  cycle?: string;
  recordId?: string;
}

type ForgeHistory = {
  location: { search: string };
  replace: (to: string) => void;
  listen: (cb: (loc: { search: string }) => void) => () => void;
};
let cachedHistory: ForgeHistory | null | undefined;

async function getHistory(): Promise<ForgeHistory | null> {
  if (cachedHistory !== undefined) return cachedHistory;
  const bridge = await loadForgeBridge();
  try {
    cachedHistory = bridge ? ((await bridge.view.createHistory()) as unknown as ForgeHistory) : null;
  } catch {
    cachedHistory = null;
  }
  return cachedHistory;
}

function parseSearch(search: string): DeepLink {
  const p = new URLSearchParams(search);
  const view = p.get('view') ?? p.get('tab');
  const dest: Destination | undefined = view === 'work' || view === 'decisions' || view === 'trials' ? view : undefined;
  return { reviewId: p.get('reviewId') ?? undefined, view: dest, scope: p.get('scope') ?? undefined, cycle: p.get('cycle') ?? undefined, recordId: p.get('recordId') ?? undefined };
}

/** Reads the destination from the host URL. Never contains customer text or case IDs. */
export async function readDeepLink(): Promise<DeepLink> {
  const history = await getHistory();
  return parseSearch(history ? history.location.search : window.location.search);
}

/** Keeps the URL in step with the screen so reload, Back and reopening land in the same place. */
export async function writeDeepLink(link: DeepLink): Promise<void> {
  const p = new URLSearchParams();
  if (link.reviewId) p.set('reviewId', link.reviewId);
  if (link.view) p.set('view', link.view);
  if (link.scope) p.set('scope', link.scope);
  if (link.cycle) p.set('cycle', link.cycle);
  if (link.recordId) p.set('recordId', link.recordId);
  const qs = p.toString();
  const history = await getHistory();
  if (history) {
    history.replace(`?${qs}`);
    return;
  }
  window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
}
