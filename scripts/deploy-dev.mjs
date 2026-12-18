import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import YAML from 'yaml';

const PLACEHOLDER_ID = 'ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000000';
const site = process.env.ATLASSIAN_TEST_SITE?.trim();
const allowlist = (process.env.ATLASSIAN_TEST_ALLOWLIST ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

if (!site) {
  console.error('BLOCKED: Set ATLASSIAN_TEST_SITE to an approved development site before deploying.');
  process.exit(2);
}
if (allowlist.length === 0 || !allowlist.includes(site)) {
  console.error(`BLOCKED: "${site}" is not in ATLASSIAN_TEST_ALLOWLIST. Refusing deployment.`);
  process.exit(2);
}
const manifest = YAML.parse(fs.readFileSync('manifest.yml', 'utf8'));
if (!manifest?.app?.id || manifest.app.id === PLACEHOLDER_ID) {
  console.error('BLOCKED: manifest.yml still holds the placeholder app ID. Run `forge register` in this SUBTRACT workspace first.');
  process.exit(2);
}

execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
execFileSync('forge', ['lint'], { stdio: 'inherit' });
execFileSync('forge', ['deploy', '--environment', 'development', '--non-interactive'], { stdio: 'inherit' });
console.log(`Deployed ${manifest.app.id} to development. Install explicitly on ${site} using docs/INSTALL.md.`);
