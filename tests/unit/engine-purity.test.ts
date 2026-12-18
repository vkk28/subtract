import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const engineDir = path.resolve('packages/engine/src');

describe('Engine purity and anti-leakage guardrails', () => {
  it('contains no fixture names, IDs, dates, Forge SDK imports, Node imports, or wall-clock calls', () => {
    const files = fs.readdirSync(engineDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(5);
    const forbidden = [
      /harbor/i,
      /maple/i,
      /beacon/i,
      /PROJ-10/,
      /2026-12-04/,
      /2026-10-16/,
      /@forge\//,
      /from ['"]node:/,
      /from ['"]@subtract\/fixtures/,
      /commercial-reference/,
      /Date\.now\s*\(/,
      /new Date\s*\(\s*\)/,
      /\bwindow\.(location|localStorage|sessionStorage|document|fetch|addEventListener|setTimeout)\b/,
      /\bdocument\.(querySelector|getElementById|body|documentElement|cookie)\b/,
    ];
    for (const file of files) {
      const content = fs.readFileSync(path.join(engineDir, file), 'utf8');
      for (const re of forbidden) {
        expect(re.test(content), `Forbidden pattern ${re} found in packages/engine/src/${file}`).toBe(false);
      }
    }
  });
});
