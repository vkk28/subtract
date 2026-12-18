import type { TrustedContext } from '../application/context';
import type { ServiceDependencies } from '../application/ports';
import { SubtractService } from '../application/service';
import {
  ForgeConfluenceAdapter,
  ForgeGraphAdapter,
  ForgeJiraAdapter,
  ForgeJobQueue,
  ForgeSqlTrialStore,
  SystemClock,
} from '../adapters/forge/index';
import { LocalTrialStore } from '../adapters/local/store';

export interface ForgeRawContext {
  installContext?: string;
  cloudId?: string;
  accountId?: string;
  siteUrl?: string;
  principal?: { accountId?: string };
  environmentType?: string;
  extension?: Record<string, unknown>;
}

const sampleStore = new LocalTrialStore({ autoMigrate: true });

let cachedDeps: ServiceDependencies | null = null;
let cachedService: SubtractService | null = null;

export function getForgeDependencies(): ServiceDependencies {
  if (!cachedDeps) {
    const jira = new ForgeJiraAdapter();
    cachedDeps = {
      store: new ForgeSqlTrialStore(),
      sampleStore,
      workSource: jira,
      workWriter: jira,
      pageSource: new ForgeConfluenceAdapter(),
      graphDiscovery: new ForgeGraphAdapter(),
      queue: new ForgeJobQueue(),
      clock: new SystemClock(),
    };
  }
  return cachedDeps;
}

export function getForgeService(): SubtractService {
  if (!cachedService) {
    cachedService = new SubtractService(getForgeDependencies());
  }
  return cachedService;
}

const SITE_ARI_RE = /^ari:cloud:[a-z0-9-]+::(?:site|installation)\/(.+)$/i;

/**
 * Normalizes the tenant key across multi-app invocations (Jira, Confluence, Rovo,
 * lifecycle triggers, scheduled sweeps) on the same site. In multi-app Forge apps,
 * `installContext` differs by product (`ari:cloud:jira::site/<id>` vs
 * `ari:cloud:confluence::site/<id>`) while `cloudId` is identical for the site and
 * unique across distinct Atlassian tenants.
 */
export function normalizeInstallationId(raw: { cloudId?: string; installContext?: string } | undefined): string {
  const cloudId = raw?.cloudId ? String(raw.cloudId).trim() : '';
  if (cloudId) {
    const m = SITE_ARI_RE.exec(cloudId);
    return m?.[1] ? m[1] : cloudId;
  }
  const installContext = raw?.installContext ? String(raw.installContext).trim() : '';
  if (installContext) {
    const m = SITE_ARI_RE.exec(installContext);
    return m?.[1] ? m[1] : installContext;
  }
  return '';
}

/**
 * Extracts TrustedContext strictly from Forge's verified platform context.
 * Client payloads are NEVER inspected here (prevents role/installation spoofing).
 */
export function buildTrustedContext(raw: ForgeRawContext | undefined): TrustedContext {
  const installationId = normalizeInstallationId(raw);
  const cloudId = installationId;
  const actorId = raw?.accountId ?? raw?.principal?.accountId ?? null;
  const graphDisabled = typeof process !== 'undefined' && process.env?.SUBTRACT_GRAPH_DISABLED === 'true';
  const confluenceDisabled = typeof process !== 'undefined' && process.env?.SUBTRACT_CONFLUENCE_DISABLED === 'true';
  const rovoDisabled = typeof process !== 'undefined' && process.env?.SUBTRACT_ROVO_DISABLED === 'true';

  return {
    installationId,
    cloudId,
    actorId: actorId ? String(actorId) : null,
    isAuthenticated: Boolean(actorId),
    environment: 'LIVE',
    siteUrl: raw?.siteUrl ? String(raw.siteUrl) : undefined,
    isForgeHosted: true,
    capabilities: {
      confluenceConnected: !confluenceDisabled,
      graphEnabled: !graphDisabled,
      rovoEnabled: !rovoDisabled,
      jiraWriteEnabled: true,
    },
  };
}
