import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import YAML from 'yaml';

export const APPROVED_PROJECT_ROOT = '/Users/varunkashyap/Desktop/SUBTRACT';
export const APPROVED_REPOSITORY_SLUG = 'vkk28/subtract';
export const APPROVED_REMOTES = new Set([
  'https://github.com/vkk28/subtract.git',
  'https://github.com/vkk28/subtract',
  'git@github.com:vkk28/subtract.git',
  'git@github.com:vkk28/subtract',
]);
export const APPROVED_APP_ID = 'ari:cloud:ecosystem::app/c536ed79-b9a3-4dd6-b896-e4dc56377519';
export const APPROVED_PROOF_SITE = 'subtract-proof-2811.atlassian.net';

function fail(message) {
  throw new Error(`ISOLATION GUARD FAILED: ${message}`);
}

/**
 * Reusable fail-closed isolation guard for all SUBTRACT scripts, CI, and deployment tools.
 * Positively asserts project root, Git root, both remote directions, manifest app ID,
 * and (when requested) the exact dedicated Atlassian proof site.
 */
export function assertSubtractIsolation(options = {}) {
  const { requireSite = false, expectedSite = APPROVED_PROOF_SITE, allowPlaceholderManifest = false } = options;
  const cwd = fs.realpathSync(process.cwd());
  const isCi = process.env.GITHUB_ACTIONS === 'true';

  if (isCi) {
    const repo = (process.env.GITHUB_REPOSITORY ?? '').trim();
    if (repo !== APPROVED_REPOSITORY_SLUG) {
      fail(`CI GITHUB_REPOSITORY "${repo}" does not match "${APPROVED_REPOSITORY_SLUG}".`);
    }
  } else {
    let expectedRoot = APPROVED_PROJECT_ROOT;
    try {
      expectedRoot = fs.realpathSync(APPROVED_PROJECT_ROOT);
    } catch {
      fail(`Approved project root does not exist: ${APPROVED_PROJECT_ROOT}`);
    }
    if (cwd !== expectedRoot) {
      fail(`Physical working directory "${cwd}" does not match "${expectedRoot}".`);
    }
  }

  let gitRoot = '';
  try {
    gitRoot = fs.realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim());
  } catch (err) {
    fail(`Unable to verify git root: ${err?.message ?? err}`);
  }
  if (gitRoot !== cwd) {
    fail(`Git root "${gitRoot}" does not match physical cwd "${cwd}".`);
  }

  const checkRemote = (direction) => {
    const args = direction === 'push' ? ['remote', 'get-url', '--push', 'origin'] : ['remote', 'get-url', 'origin'];
    let url = '';
    try {
      url = execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    } catch (err) {
      fail(`Unable to read origin ${direction} URL: ${err?.message ?? err}`);
    }
    if (!APPROVED_REMOTES.has(url)) {
      fail(`Origin ${direction} URL "${url}" is not an approved SUBTRACT remote.`);
    }
    return url;
  };

  const fetchUrl = isCi ? `https://github.com/${APPROVED_REPOSITORY_SLUG}.git` : checkRemote('fetch');
  const pushUrl = isCi ? `https://github.com/${APPROVED_REPOSITORY_SLUG}.git` : checkRemote('push');

  const manifestPath = path.join(cwd, 'manifest.yml');
  if (!fs.existsSync(manifestPath)) {
    fail(`Missing manifest.yml at ${manifestPath}`);
  }
  const manifest = YAML.parse(fs.readFileSync(manifestPath, 'utf8'));
  const appId = manifest?.app?.id;
  const placeholderId = 'ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000000';
  if (appId !== APPROVED_APP_ID && !(allowPlaceholderManifest && appId === placeholderId)) {
    fail(`manifest.yml app.id "${appId}" does not match approved "${APPROVED_APP_ID}".`);
  }

  if (requireSite) {
    const site = (process.env.ATLASSIAN_TEST_SITE ?? '').trim();
    const allowlist = (process.env.ATLASSIAN_TEST_ALLOWLIST ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!site) {
      fail('ATLASSIAN_TEST_SITE is not set.');
    }
    if (site !== expectedSite) {
      fail(`ATLASSIAN_TEST_SITE "${site}" does not match dedicated proof site "${expectedSite}".`);
    }
    if (!allowlist.includes(site)) {
      fail(`ATLASSIAN_TEST_SITE "${site}" is not present in ATLASSIAN_TEST_ALLOWLIST.`);
    }
  }

  return { cwd, gitRoot, fetchUrl, pushUrl, appId, site: process.env.ATLASSIAN_TEST_SITE?.trim() || null };
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  try {
    const requireSite = process.argv.includes('--require-site');
    const info = assertSubtractIsolation({ requireSite });
    console.log(
      `Isolation guard passed: root=${info.cwd} appId=${info.appId} fetch=${info.fetchUrl} push=${info.pushUrl}${info.site ? ` site=${info.site}` : ''}`,
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  }
}
