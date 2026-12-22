import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

describe('Subtract brand asset integrity', () => {
  it('keeps canonical SVG, mono SVG, and PNG exports identical to app copies', () => {
    const pairs: Array<[string, string]> = [
      ['brand/subtract-logo.svg', 'static/review/public/subtract-logo.svg'],
      ['brand/subtract-mono.svg', 'static/review/public/subtract-mono.svg'],
      ['brand/subtract-512.png', 'assets/brand/subtract-logo.png'],
    ];
    for (const [src, dst] of pairs) {
      expect(fs.existsSync(src), `Missing master ${src}`).toBe(true);
      expect(fs.existsSync(dst), `Missing copy ${dst}`).toBe(true);
      expect(sha(dst), `${dst} drifted from ${src}`).toBe(sha(src));
    }
  });

  it('preserves required brand colors and eliminates the legacy checkmark SVG', () => {
    const svg = fs.readFileSync('static/review/public/subtract-logo.svg', 'utf8');
    expect(svg.toUpperCase()).toContain('#3946E9');
    expect(svg.toUpperCase()).toContain('#23D5B1');
    expect(svg.toUpperCase()).toContain('#FFFFFF');
    expect(svg).not.toContain('linearGradient');
    expect(svg).not.toContain('m22 41');
    expect(svg).toContain('Subtract');
  });

  it('uses Subtract casing on Forge human-readable labels while keeping machine keys intact', () => {
    for (const file of ['manifest.yml', 'manifest.template.yml']) {
      const doc = YAML.parse(fs.readFileSync(file, 'utf8'));
      expect(doc.modules['jira:globalPage'][0].title).toBe('Subtract');
      expect(doc.modules['jira:globalPage'][0].icon).toBe('resource:review-ui;subtract-logo.svg');
      expect(doc.modules['jira:issuePanel'][0].title).toBe('Subtract Review');
      expect(doc.modules['jira:issuePanel'][0].icon).toBe('resource:review-ui;subtract-logo.svg');
      expect(doc.modules['rovo:agent'][0].name).toBe('Subtract Reviewer');
      expect(doc.modules['rovo:agent'][0].icon).toBe('resource:review-ui;subtract-logo.svg');
      expect(doc.modules['rovo:mcp'][0].name).toBe('Subtract Pricing MCP');
      const autoAction = doc.modules.action.find((a: { key: string }) => a.key === 'subtract-automation-mode');
      expect(autoAction.name).toBe('Check Subtract cycle mode');
      // Machine keys & compatibility invariants
      expect(doc.modules['jira:globalPage'][0].key).toBe('subtract-global-page');
      expect(doc.modules['jira:issuePanel'][0].key).toBe('subtract-issue-panel');
      expect(doc.modules['rovo:agent'][0].key).toBe('subtract-reviewer-agent');
      expect(doc.modules['rovo:mcp'][0].key).toBe('subtract-mcp');
      expect(doc.app.rovo.tag).toBe('subtract');
    }
  });

  it('keeps static/review/index.html title and favicon consistent', () => {
    const html = fs.readFileSync(path.resolve('static/review/index.html'), 'utf8');
    expect(html).toContain('<title>Subtract — Review Recurring Work</title>');
    expect(html).toContain('href="./subtract-logo.svg"');
  });
});
