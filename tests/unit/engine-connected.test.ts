import { describe, expect, it } from 'vitest';
import {
  buildPeriodWindow,
  choose,
  compile,
  detectChanges,
  findPassageMatches,
  isWithinLocalWorkingHours,
  previewWordingChange,
  retirementReport,
  unionCost,
} from '@subtract/engine';
import { buildCommercialBundle } from '@subtract/fixtures';

const FINANCE = ['north', 'south', 'east', 'west', 'central'].map((r) => `req-finance-pack-${r}`);
const ordinary = buildPeriodWindow('2026-11-06', '2026-10-30', { zone: 'UTC', cutoff: '13:00', delivery: '17:00' });

describe('Confluence wording (§12)', () => {
  it('lists every occurrence of a repeated phrase with context, including the fourth', () => {
    const text = 'a every Friday b. c every Friday d. e every Friday f. g every Friday h.';
    const m = findPassageMatches(text, 'every Friday', 5);
    expect(m).toHaveLength(4);
    expect(m[3]!.occurrenceIndex).toBe(3);
    expect(m[3]!.before).toContain('g');
    expect(new Set(m.map((x) => x.start)).size).toBe(4);
  });

  it('“month-end” → “every Friday” adds 250 on Nov 6, 13 and 20; Nov 27 is unchanged; 490 → 1,240', () => {
    const { config } = buildCommercialBundle();
    const p = previewWordingChange({ config, requirementIds: FINANCE, to: { kind: 'EVERY_OCCURRENCE', dates: [], exceptDates: [] }, startDate: '2026-11-06' });
    if ('clarification' in p) throw new Error(p.clarification);
    expect(p.rows.map((r) => r.deltaMinutes)).toEqual([250, 250, 250, 0]);
    expect(p.changedDates).toEqual(['2026-11-06', '2026-11-13', '2026-11-20']);
    expect(p.baseTotalMinutes).toBe(490);
    expect(p.proposedTotalMinutes).toBe(1240);
    expect(p.returningWork.length).toBeGreaterThan(0);
    const packs = p.returningWork.filter((w) => w.stepId.startsWith('step-full-'));
    expect(packs).toHaveLength(5);
    expect(packs.every((w) => w.controls.length === 1 && w.dates.length === 3 && w.minutes === 60)).toBe(true);
    expect(packs.map((w) => w.ownerName)).toContain('Maya (West Lead)');
    expect(p.narrowerWording?.text).toMatch(/reviewed exceptions list every occurrence/i);
    expect(p.narrowerWording?.text).toMatch(/month-end/);
  });

  it('limits the change to the selected requirements and reports a true zero difference', () => {
    const { config } = buildCommercialBundle();
    // Only West's close pack changes weekly: West returns on ordinary dates (60-15 check ... cost goes up), others stay.
    const west = previewWordingChange({ config, requirementIds: ['req-finance-pack-west'], to: { kind: 'EVERY_OCCURRENCE', dates: [], exceptDates: [] }, startDate: '2026-11-06' });
    if ('clarification' in west) throw new Error('clarify');
    expect(west.affectedRequirementIds).toEqual(['req-finance-pack-west']);
    expect(west.rows[3]!.deltaMinutes).toBe(0);
    expect(west.rows[0]!.deltaMinutes).toBeGreaterThan(0);

    // A schedule identical to today's is a genuine zero.
    const zero = previewWordingChange({ config, requirementIds: FINANCE, to: { kind: 'CLOSE_ONLY', dates: [], exceptDates: [] }, startDate: '2026-11-06' });
    if ('clarification' in zero) throw new Error('clarify');
    expect(zero.zeroDifference).toBe(true);
    expect(zero.deltaTotalMinutes).toBe(0);
    expect(zero.narrowerWording).toBeNull();

    // Missing requirement selection asks instead of guessing.
    const none = previewWordingChange({ config, requirementIds: [], to: { kind: 'EVERY_OCCURRENCE', dates: [], exceptDates: [] }, startDate: '2026-11-06' });
    expect('clarification' in none).toBe(true);
  });

  it('a partial Graph discovery lowers confidence', () => {
    const { config } = buildCommercialBundle();
    const p = previewWordingChange({ config, requirementIds: FINANCE, to: { kind: 'EVERY_OCCURRENCE', dates: [], exceptDates: [] }, startDate: '2026-11-06', partialDiscovery: true });
    if ('clarification' in p) throw new Error('clarify');
    expect(p.confidence).toBe('PARTIAL');
  });
});

describe('Shared work (§13)', () => {
  it('removing the slide saves 15 because the digest still needs every pack; the digest names what blocks retirement', () => {
    const { config } = buildCommercialBundle();
    const slide = retirementReport(config, ordinary, 'step-orig-slide')!;
    expect(slide.feasible).toBe(true);
    expect(slide.baselineMinutes).toBe(330);
    expect(slide.savingsMinutes).toBeGreaterThanOrEqual(15);
    expect(slide.coordinatedChanges.length).toBeGreaterThan(0);
    const pack = retirementReport(config, ordinary, 'step-full-west')!;
    expect(pack.consumers.length).toBeGreaterThan(0);
  });

  it('charges a confirmed shared task once across two routines', () => {
    const a = buildCommercialBundle({ routineId: 'a' }).config;
    const b = buildCommercialBundle({ routineId: 'b' }).config;
    const plan = (c: typeof a) => {
      const m = compile(c, ordinary);
      if (!m.ok) throw new Error('compile');
      return choose(m.model).chosenPlan!;
    };
    const pa = plan(a);
    const pb = plan(b);
    const sep = unionCost([{ config: a, plan: pa }, { config: b, plan: pb }], []);
    expect(sep.unionMinutes).toBe(120);
    const shared = unionCost([{ config: a, plan: pa }, { config: b, plan: pb }], [{ taskKey: 'west-pack', occurrences: [{ routineId: 'a', stepId: 'step-delivery-history' }, { routineId: 'b', stepId: 'step-delivery-history' }] }]);
    expect(shared.unionMinutes).toBe(120 - 45);
    expect(shared.incrementalSavings).toBe(45);
    expect(shared.chargedOnce).toEqual(['west-pack']);
  });
});

describe('Change detection (§14)', () => {
  it('detects new recipients, group changes, wording changes, clusters and permission loss; a pattern only suggests', () => {
    const { config, events, periods } = buildCommercialBundle({ dependentDateRegions: [] });
    const current = {
      ...config,
      requirements: [...config.requirements, { ...config.requirements[0]!, id: 'req-new', label: 'New leadership ask', audience: 'board' }],
      subjects: config.subjects.map((s, i) => (i === 0 ? { ...s, scope: 'south' } : s)),
      confluenceBindings: [
        {
          id: 'b1', pageId: 'p1', pageVersion: 3, pageTitle: 'Brief', selectedText: 'month end', contextBefore: '', contextAfter: '', occurrenceIndex: 0,
          textFingerprint: 'fp', requirementIds: [], status: 'CONFIRMED' as const, agreementVersion: 1, history: [], boundBy: 'u', boundAt: '2026-10-01T00:00:00Z', needsReconfirmation: false, disclosureLevel: 'SHARED_SUMMARY' as const,
        },
      ],
    };
    const changes = detectChanges({ approved: config, current, events, periods, pageVersions: { p1: 4 }, accessLostActorIds: ['user-x'], nowIso: '2026-12-01T00:00:00Z', missingEvidenceScopes: ['west'] });
    const kinds = changes.map((c) => c.kind);
    expect(kinds).toEqual(expect.arrayContaining(['NEW_RECIPIENT', 'GROUP_MEMBERSHIP_CHANGED', 'WORDING_CHANGED', 'PERMISSION_LOSS', 'MISSING_EVIDENCE']));
    expect(changes.find((c) => c.kind === 'MISSING_EVIDENCE')?.urgency).toBe('URGENT');
    // Keys are stable, so the same change dedupes.
    const again = detectChanges({ approved: config, current, events, periods, pageVersions: { p1: 4 }, accessLostActorIds: ['user-x'], nowIso: '2026-12-01T00:00:00Z', missingEvidenceScopes: ['west'] });
    expect(again.map((c) => c.changeKey).sort()).toEqual(changes.map((c) => c.changeKey).sort());
    expect(changes.every((c) => c.kind !== 'EDITS_CLUSTERED_AROUND_PREPARATION' || c.suggestsDependency)).toBe(true);
  });

  it('flags edits clustered just before the cutoff as a suggested dependency, never a confirmed one', () => {
    const { config, periods } = buildCommercialBundle({ dependentDateRegions: [] });
    const west = config.sourceRules.find((r) => r.id === 'rule-promised-west')!;
    expect(west.origin).toBe('INDEPENDENT');
    const westIds = config.subjects.filter((s) => s.scope === 'west').map((s) => s.id);
    const events = periods.slice(0, 4).map((p, i) => ({
      id: `cl${i}`, subjectId: westIds[0]!, source: 'jira', sourceRevision: `r${i}`, entryPosition: 0, field: 'promised', oldValue: null, newValue: `2027-01-0${i + 1}`,
      observableAt: new Date(Date.parse(p.cutoff) - 3_600_000).toISOString(), recordedAt: p.cutoff, sourceSequence: i, isIndependentAbsoluteObservation: false,
    }));
    const changes = detectChanges({ approved: config, current: config, events, periods, nowIso: '2026-12-01T00:00:00Z' });
    const cluster = changes.find((c) => c.kind === 'EDITS_CLUSTERED_AROUND_PREPARATION' && c.scope === 'west');
    expect(cluster?.suggestsDependency).toBe(true);
    expect(cluster?.smallestQuestion).toMatch(/independently/);
    expect(config.sourceRules.find((r) => r.id === 'rule-promised-west')?.origin).toBe('INDEPENDENT');
  });

  it('routine reminders wait for local working hours', () => {
    expect(isWithinLocalWorkingHours('2026-12-04T03:00:00Z', 'America/Los_Angeles')).toBe(false);
    expect(isWithinLocalWorkingHours('2026-12-04T18:00:00Z', 'America/Los_Angeles')).toBe(true);
  });
});

describe('Recurring-work discovery (§6)', () => {
  it('clusters repeated creation with an explainable cadence and ignores sparse titles', async () => {
    const { clusterRecurringWork, normalizeRecurringTitle } = await import('@subtract/engine');
    expect(normalizeRecurringTitle('West campaign report - Nov 6 2026 (W45)')).toBe('west campaign report');
    const mk = (n: number, d: string, t = 'West campaign report') => ({ id: `i${n}`, key: `P-${n}`, summary: `${t} ${d}`, createdAt: `${d}T09:00:00Z`, assigneeId: 'maya' });
    const items = [mk(1, '2026-10-16'), mk(2, '2026-10-23'), mk(3, '2026-10-30'), mk(4, '2026-11-06'), { id: 'x', key: 'P-9', summary: 'One-off audit', createdAt: '2026-11-01T00:00:00Z' }];
    const c = clusterRecurringWork(items);
    expect(c).toHaveLength(1);
    expect(c[0]!.cadence).toBe('WEEKLY');
    expect(c[0]!.occurrences.map((o) => o.key)).toEqual(['P-1', 'P-2', 'P-3', 'P-4']);
    expect(c[0]!.reason).toMatch(/every 7 days/);
    expect(clusterRecurringWork(items.slice(0, 2))).toEqual([]);
  });
});
