import { describe, expect, it } from 'vitest';
import { sanitizeConcurrencyKey } from '../../src/adapters/forge/queue.js';
import { normalizeInstallationId } from '../../src/handlers/runtime.js';

describe('Forge queue & multi-app runtime context contracts', () => {
  it('preserves safe alphanumeric concurrency keys and sanitizes raw ARIs', () => {
    expect(sanitizeConcurrencyKey('migrations')).toBe('migrations');
    expect(sanitizeConcurrencyKey('job_1-2')).toBe('job_1-2');

    const jiraAri = 'mig-ari:cloud:jira::site/11111111-2222-4333-8444-555555555555';
    const confAri = 'mig-ari:cloud:confluence::site/11111111-2222-4333-8444-555555555555';
    const s1 = sanitizeConcurrencyKey(jiraAri);
    const s2 = sanitizeConcurrencyKey(confAri);

    expect(s1).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(s2).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(s1).not.toBe(s2);
  });

  it('normalizes Jira and Confluence contexts on the same site to one tenant key while isolating sites', () => {
    const siteA = '11111111-2222-4333-8444-555555555555';
    const siteB = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

    const fromJira = normalizeInstallationId({
      cloudId: siteA,
      installContext: `ari:cloud:jira::site/${siteA}`,
    });
    const fromConfluence = normalizeInstallationId({
      cloudId: siteA,
      installContext: `ari:cloud:confluence::site/${siteA}`,
    });
    const fromTriggerAriOnly = normalizeInstallationId({
      installContext: `ari:cloud:jira::site/${siteA}`,
    });
    const fromOtherSite = normalizeInstallationId({
      cloudId: siteB,
      installContext: `ari:cloud:jira::site/${siteB}`,
    });

    expect(fromJira).toBe(siteA);
    expect(fromConfluence).toBe(siteA);
    expect(fromTriggerAriOnly).toBe(siteA);
    expect(fromOtherSite).toBe(siteB);
    expect(fromJira).not.toBe(fromOtherSite);
  });
});
