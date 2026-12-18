import fs from 'node:fs';
import YAML from 'yaml';

const PLACEHOLDER_ID = 'ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000000';
const site = process.env.ATLASSIAN_TEST_SITE?.trim();
const allowlist = (process.env.ATLASSIAN_TEST_ALLOWLIST ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const projectKey = process.env.SUBTRACT_TEST_PROJECT_KEY?.trim();

if (!site) {
  console.error('BLOCKED: ATLASSIAN_TEST_SITE is not set. Set an approved non-production site hostname (see .env.example).');
  process.exit(2);
}
if (allowlist.length === 0 || !allowlist.includes(site)) {
  console.error(`BLOCKED: "${site}" is not in ATLASSIAN_TEST_ALLOWLIST (${allowlist.join(', ') || 'empty'}). Refusing to touch an unapproved tenant.`);
  process.exit(2);
}
if (!projectKey) {
  console.error('BLOCKED: SUBTRACT_TEST_PROJECT_KEY is not set. Specify a disposable Jira test project.');
  process.exit(2);
}

const manifest = YAML.parse(fs.readFileSync('manifest.yml', 'utf8'));
if (!manifest?.app?.id || manifest.app.id === PLACEHOLDER_ID) {
  console.error('BLOCKED: manifest.yml still uses the unregistered placeholder app ID. Run `forge register` first.');
  process.exit(2);
}

console.log(`Site guard passed: site=${site}, project=${projectKey}, appId=${manifest.app.id}`);
console.log('Follow docs/TESTING.md §Clean-site verification checklist against this approved disposable project.');
