import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import YAML from 'yaml';
import { assertSubtractIsolation } from './lib/isolation-guard.mjs';

assertSubtractIsolation();

const require = createRequire(import.meta.url);
const PLACEHOLDER_ID = 'ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000000';

function checkManifestFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const doc = YAML.parse(raw);
  const errors = [];

  if (doc?.app?.runtime?.name !== 'nodejs24.x') {
    errors.push('Expected app.runtime.name = nodejs24.x');
  }
  if (doc?.permissions?.external) {
    errors.push('Unexpected external egress declared in permissions.external');
  }
  if (!doc?.modules?.sql?.some((s) => s.key === 'main' && s.engine === 'mysql')) {
    errors.push('Expected single Forge SQL mysql module "main"');
  }

  // Validate function references and resource paths exist.
  const fnKeys = new Set((doc?.modules?.function ?? []).map((f) => f.key));
  const resKeys = new Set((doc?.resources ?? []).map((r) => r.key));
  const actKeys = new Set((doc?.modules?.action ?? []).map((a) => a.key));

  for (const r of doc?.resources ?? []) {
    if (!fs.existsSync(path.resolve(r.path))) {
      errors.push(`Resource "${r.key}" path does not exist: ${r.path}`);
    }
  }
  for (const modName of ['jira:globalPage', 'jira:issuePanel', 'confluence:contextMenu']) {
    for (const m of doc?.modules?.[modName] ?? []) {
      if (m.resource && !resKeys.has(m.resource)) errors.push(`${modName}.${m.key} references unknown resource ${m.resource}`);
      if (m.resolver?.function && !fnKeys.has(m.resolver.function)) errors.push(`${modName}.${m.key} references unknown function ${m.resolver.function}`);
    }
  }
  for (const a of doc?.modules?.action ?? []) {
    if (a.function && !fnKeys.has(a.function)) errors.push(`action.${a.key} references unknown function ${a.function}`);
  }
  for (const ag of doc?.modules?.['rovo:agent'] ?? []) {
    for (const ak of ag.actions ?? []) {
      if (!actKeys.has(ak)) errors.push(`rovo:agent.${ag.key} references unknown action ${ak}`);
    }
  }
  for (const mcp of doc?.modules?.['rovo:mcp'] ?? []) {
    for (const tk of mcp.tools ?? []) {
      if (!actKeys.has(tk)) errors.push(`rovo:mcp.${mcp.key} references unknown tool ${tk}`);
    }
  }
  for (const ap of doc?.modules?.['automation:actionProvider'] ?? []) {
    for (const ak of ap.actions ?? []) {
      if (!actKeys.has(ak)) errors.push(`automation:actionProvider.${ap.key} references unknown action ${ak}`);
    }
  }
  for (const c of doc?.modules?.consumer ?? []) {
    if (c.function && !fnKeys.has(c.function)) errors.push(`consumer.${c.key} references unknown function ${c.function}`);
    if (c.resolver?.function && !fnKeys.has(c.resolver.function)) errors.push(`consumer.${c.key} references unknown function ${c.resolver.function}`);
  }
  for (const t of [...(doc?.modules?.trigger ?? []), ...(doc?.modules?.scheduledTrigger ?? [])]) {
    if (t.function && !fnKeys.has(t.function)) errors.push(`trigger.${t.key} references unknown function ${t.function}`);
  }

  // Validate `app.rovo` discovery metadata (required by Atlassian before 5 Jan 2027 for rovo:mcp/rovo:skill).
  const hasRovoMcpOrSkill = Boolean(doc?.modules?.['rovo:mcp']?.length || doc?.modules?.['rovo:skill']?.length);
  if (hasRovoMcpOrSkill) {
    const rovo = doc?.app?.rovo;
    if (!rovo || typeof rovo !== 'object') {
      errors.push('app.rovo is required when declaring rovo:mcp or rovo:skill (enforced 5 Jan 2027)');
    } else {
      if (typeof rovo.tag !== 'string' || rovo.tag.length === 0 || rovo.tag.length > 8) {
        errors.push('app.rovo.tag must be a non-empty string of at most 8 characters');
      }
      if (typeof rovo.description !== 'string' || rovo.description.length === 0 || rovo.description.length > 100) {
        errors.push('app.rovo.description must be a non-empty string of at most 100 characters');
      }
      const kws = Array.isArray(rovo.keywords) ? rovo.keywords : [];
      const combinedLen = kws.reduce((sum, k) => sum + String(k).length, 0);
      if (kws.length === 0 || kws.some((k) => typeof k !== 'string' || k.length === 0) || combinedLen > 50) {
        errors.push('app.rovo.keywords must be non-empty strings with combined length <= 50 characters');
      }
    }
  }

  // Validate against the official @forge/manifest JSON schema resolved from this repository's dependencies
  // (portable; no machine-specific paths).
  let schemaPath;
  try {
    // The package restricts deep imports, so locate its root via the main entry and read the schema file.
    const entry = require.resolve('@forge/manifest');
    const root = entry.slice(0, entry.lastIndexOf(`${path.sep}out${path.sep}`) + 1) || path.dirname(entry);
    const candidate = path.join(root, 'out', 'schema', 'manifest-schema.json');
    schemaPath = fs.existsSync(candidate) ? candidate : undefined;
  } catch {
    schemaPath = undefined;
  }
  if (!schemaPath) {
    errors.push('Cannot resolve @forge/manifest/out/schema/manifest-schema.json. Run `npm ci` so the offline schema check can run (this check is never skipped silently).');
  } else {
    const Ajv = require('ajv');
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    const ajv = new Ajv({ allErrors: true, strict: false, logger: false });
  const validate = ajv.compile(schema);
    // Bundled `@forge/manifest` <= 13.11.x omits `app.rovo` from its offline JSON schema while
    // Atlassian's live `forge lint` validator accepts and enforces it; strip only for offline AJV.
    const docForAjv =
      doc?.app?.rovo && !schema?.definitions?.AppSchema?.properties?.rovo
        ? { ...doc, app: Object.fromEntries(Object.entries(doc.app).filter(([k]) => k !== 'rovo')) }
        : doc;
    if (!validate(docForAjv)) {
      for (const e of validate.errors ?? []) {
        errors.push(`Schema ${e.instancePath || '/'}: ${e.message}`);
      }
    }
  }

  if (errors.length > 0) {
    console.error(`Manifest validation failed for ${filePath}:`);
    for (const e of errors) console.error('  -', e);
    process.exit(1);
  }
  return { doc, schemaValidated: Boolean(schemaPath) };
}

const main = checkManifestFile('manifest.yml');
console.log(`manifest.yml valid (${main.doc.permissions.scopes.length} scopes; offline @forge/manifest schema checked).`);
if (fs.existsSync('manifest.reduced.yml')) {
  const red = checkManifestFile('manifest.reduced.yml');
  console.log(`manifest.reduced.yml valid (${red.doc.permissions.scopes.length} scopes; Graph omitted).`);
}

// Authenticated validation is separate and explicit: `npm run manifest:forge-lint` (needs a registered app and a Forge login).
// A skipped validator is reported as SKIPPED, never as passing.
if (process.argv.includes('--forge')) {
  if (main.doc.app.id === PLACEHOLDER_ID) {
    console.error('FORGE LINT NOT RUN: manifest.yml holds the placeholder app ID. Register the app first.');
    process.exit(2);
  }
  try {
    execFileSync('forge', ['lint', '--non-interactive'], { stdio: 'inherit' });
    console.log('forge lint: completed with no errors.');
  } catch (err) {
    // `forge lint` exits non-zero for an informational "approval" (e.g. a major-version upgrade after a scope change).
    const out = String(err?.stdout ?? '');
    console.error(`forge lint exited with status ${err?.status ?? 'unknown'}. Review the output above; an approval notice means the next deploy is a major version upgrade that administrators must approve.`);
    if (!/approval/i.test(out) && process.env.SUBTRACT_FORGE_LINT_ALLOW_APPROVAL !== '1') process.exit(err?.status || 1);
    process.exit(err?.status || 1);
  }
} else {
  console.log('SKIPPED: authenticated `forge lint` (run `npm run manifest:forge-lint` with Forge credentials).');
}
