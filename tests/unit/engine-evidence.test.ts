import { describe, expect, it } from 'vitest';
import { choose, compile, prioritizeQuestions, replay, score } from '@subtract/engine';
import { buildCommercialBundle } from '@subtract/fixtures';
import { buildCommercialReference } from '@subtract/fixtures/reference';
import type { TargetedResponse } from '@subtract/contracts';

describe('Evidence validation, equal-totals check, and question ranking', () => {
  it('fails listsEqual when totals match (1 vs 1) but customer IDs differ', () => {
    const bundle = buildCommercialBundle();
    const compiled = compile(bundle.config, bundle.periods[0]!);
    if (!compiled.ok) throw new Error('compile failed');
    const plan = choose(compiled.model).chosenPlan!;
    const rep = replay(plan, compiled.model, bundle.baseline, bundle.events, bundle.responses, bundle.periods);

    const swappedRef = buildCommercialReference({
      idMap: { 'PROJ-104': 'PROJ-999' }, // Dec 4 expects 1 moved item (PROJ-999), predicted is 1 (PROJ-104)
    });
    const comp = score(rep.periods, swappedRef);
    const dec4 = comp.periods.find((p) => p.periodKey === '2026-12-04')!;
    expect(dec4.byObligation.moved?.predicted).toHaveLength(1);
    expect(dec4.byObligation.moved?.expected).toHaveLength(1);
    expect(dec4.byObligation.moved?.listsEqual).toBe(false);
    expect(dec4.byObligation.moved?.missing).toEqual(['PROJ-999']);
    expect(dec4.byObligation.moved?.extra).toEqual(['PROJ-104']);
  });

  it('distinguishes explicit NONE from PENDING, CANNOT_VERIFY, late, stale, backdated, wrong-respondent, and cross-scope replies', () => {
    const bundle = buildCommercialBundle();
    const compiled = compile(bundle.config, bundle.periods[0]!);
    if (!compiled.ok) throw new Error('compile failed');
    const plan = choose(compiled.model).chosenPlan!; // requires West reply

    const testCase = (patch: Partial<TargetedResponse>, expectedCode: string) => {
      const responses = bundle.responses.map((r) =>
        r.periodKey === '2026-10-16' && r.scope === 'west' ? { ...r, ...patch } : r,
      );
      const rep = replay(plan, compiled.model, bundle.baseline, bundle.events, responses, [bundle.periods[0]!]);
      expect(rep.periods[0]?.evidenceComplete).toBe(false);
      expect(rep.periods[0]?.replyIssues.some((i) => i.code === expectedCode)).toBe(true);
    };

    testCase({ kind: 'PENDING', submittedAt: null, submittedBy: null }, 'REPLY_PENDING');
    testCase({ kind: 'CANNOT_VERIFY' }, 'CANNOT_VERIFY');
    testCase({ submittedAt: '2026-10-16T18:00:00Z' }, 'LATE_REPLY');
    testCase({ coveredThrough: '2026-10-16T12:00:00Z' }, 'STALE_COVERAGE');
    testCase({ sourceEvidenceAt: '2026-10-16T14:00:00Z' }, 'BACKDATED_EVIDENCE');
    testCase({ submittedBy: 'sample:actor:lead-north' }, 'WRONG_RESPONDENT');
    testCase({ kind: 'ITEMS', subjectIds: ['PROJ-101'] }, 'INVALID_SUBJECT_SCOPE'); // North subject in West reply

    // Explicit NONE passes!
    const repOk = replay(plan, compiled.model, bundle.baseline, bundle.events, bundle.responses, [bundle.periods[0]!]);
    expect(repOk.periods[0]?.evidenceComplete).toBe(true);
  });

  it('ignores skipped region replies even if present in input', () => {
    const bundle = buildCommercialBundle();
    const compiled = compile(bundle.config, bundle.periods[0]!);
    if (!compiled.ok) throw new Error('compile failed');
    const plan = choose(compiled.model).chosenPlan!; // North is SKIP
    const poisoned = bundle.responses.map((r) =>
      r.periodKey === '2026-10-16' && r.scope === 'north' ? { ...r, kind: 'ITEMS' as const, subjectIds: ['PROJ-101'] } : r,
    );
    const rep = replay(plan, compiled.model, bundle.baseline, bundle.events, poisoned, [bundle.periods[0]!]);
    expect(rep.periods[0]?.predictedByObligation.moved).toEqual([]);
  });

  it('marks period incomplete on missing/inaccessible subject IDs or unconfirmed population', () => {
    const bundle = buildCommercialBundle();
    const compiled = compile(bundle.config, bundle.periods[0]!);
    if (!compiled.ok) throw new Error('compile failed');
    const plan = choose(compiled.model).chosenPlan!;
    const spec = { ...bundle.periodSpecs[0]!, missingSubjectIds: ['PROJ-101'] };
    const rep = replay(plan, compiled.model, bundle.baseline, bundle.events, bundle.responses, [bundle.periods[0]!], { periodSpecs: [spec] });
    expect(rep.periods[0]?.evidenceComplete).toBe(false);

    const specUnconf = { ...bundle.periodSpecs[0]!, populationConfirmed: false };
    const rep2 = replay(plan, compiled.model, bundle.baseline, bundle.events, bundle.responses, [bundle.periods[0]!], { periodSpecs: [specUnconf] });
    expect(rep2.periods[0]?.evidenceComplete).toBe(false);
  });

  it('rejects backdated events occurring after cutoff from earlier period', () => {
    const bundle = buildCommercialBundle({ dependentDateRegions: [] });
    const compiled = compile(bundle.config, bundle.periods[0]!);
    if (!compiled.ok) throw new Error('compile failed');
    const plan = choose(compiled.model).chosenPlan!;
    const lateEvent = {
      id: 'ev-backdated',
      subjectId: 'PROJ-101',
      source: 'jira',
      sourceRevision: 'late',
      entryPosition: 0,
      field: 'promised',
      oldValue: '2026-12-10',
      newValue: '2026-12-20',
      occurredAt: '2026-10-15T10:00:00Z',
      observableAt: '2026-10-16T14:00:00Z', // after 13:00 cutoff!
      recordedAt: '2026-10-16T14:00:00Z',
      sourceSequence: 99,
      isIndependentAbsoluteObservation: false,
    };
    const rep = replay(plan, compiled.model, bundle.baseline, [...bundle.events, lateEvent], bundle.responses, [bundle.periods[0]!]);
    expect(rep.periods[0]?.predictedByObligation.moved).toEqual([]);
  });

  it('ranks unresolved questions by action-change first, then effort delta, without suppressing mandatory ties', () => {
    const bundle = buildCommercialBundle({ unknownDateRegions: ['east', 'north'] });
    const qs = prioritizeQuestions(bundle.config, bundle.periods[0]!);
    expect(qs.length).toBeGreaterThanOrEqual(2);
    expect(qs.every((q) => q.mandatory)).toBe(true);
    expect(qs[0]!.effortDeltaMinutes).toBeGreaterThanOrEqual(qs[1]!.effortDeltaMinutes);
  });
});
