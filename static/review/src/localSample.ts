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

/**
 * Sample-only runtime: the in-browser service, fixtures and fake adapters. Loaded on demand so the
 * Jira issue panel and other live surfaces never download it.
 */
function readQueryCapabilities() {
  const params = new URLSearchParams(window.location.search);
  return {
    confluenceConnected: params.get('confluence') !== 'off',
    graphEnabled: params.get('graph') !== 'off',
    rovoEnabled: params.get('rovo') !== 'off',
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

export class LocalSampleBridge {
  private readonly service: SubtractService;
  private readonly store: LocalTrialStore;
  private readonly namespace: string;
  private readonly clock: FakeClock;

  constructor() {
    this.namespace = getOrCreateTesterNamespace();
    let initialJson: string | null = null;
    let initialClock = '2026-12-04T14:30:00Z';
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
          scenario === 'hr' ? '2026-11-09T10:00:00Z' : '2026-12-04T14:30:00Z',
        );
      } catch {
        // ignore
      }
    }
    return JSON.parse(JSON.stringify(result)) as CommandResponse<T>;
  }
}

