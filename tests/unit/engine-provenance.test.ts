import { describe, expect, it } from 'vitest';
import {
  compile,
  evaluateCandidate,
  evaluateStaticCoverage,
  filterSupportedEvents,
  replay,
} from '@subtract/engine';
import { buildCommercialBundle } from '@subtract/fixtures';
import type { EvidenceRoute, EventRecord, Requirement, SourceRule, Subject, WorkStep } from '@subtract/contracts';

describe('Provenance and masking invariants', () => {
  it('removes a dependent edit, its copied comment, and a summary derived only from it while keeping independent alternative', () => {
    const subjects = new Map<string, Subject>([
      ['S1', { id: 'S1', key: 'S1', label: 'Acme', scope: 'west', permittedReference: 'S1', metadata: {} }],
    ]);
    const rules: SourceRule[] = [
      { id: 'r-dep', field: 'promised', scope: 'west', origin: 'REQUIRES_STEP', requiredStepIds: ['prep'], owner: 'u1', sourceReference: '', rationale: '', confirmed: true, isPrivateSource: false },
      { id: 'r-ind', field: 'promised', scope: 'west', origin: 'INDEPENDENT', requiredStepIds: [], owner: 'u2', sourceReference: '', rationale: '', confirmed: true, isPrivateSource: false },
    ];
    const events: EventRecord[] = [
      { id: 'e-base', subjectId: 'S1', source: 'jira', sourceRevision: '1', entryPosition: 0, field: 'promised', oldValue: '2026-12-01', newValue: '2026-12-08', observableAt: '2026-12-02T10:00:00Z', recordedAt: '2026-12-02T10:00:00Z', sourceRuleId: 'r-dep', sourceSequence: 1, isIndependentAbsoluteObservation: false },
      { id: 'e-copy-comment', subjectId: 'S1', source: 'jira-comment', sourceRevision: '2', entryPosition: 0, field: 'comment', oldValue: null, newValue: 'Copied: 2026-12-08', observableAt: '2026-12-02T10:05:00Z', recordedAt: '2026-12-02T10:05:00Z', derivedFromEventId: 'e-base', sourceSequence: 2, isIndependentAbsoluteObservation: false },
      { id: 'e-summary', subjectId: 'S1', source: 'digest', sourceRevision: '3', entryPosition: 0, field: 'summary', oldValue: null, newValue: 'Digest mentions S1', observableAt: '2026-12-02T11:00:00Z', recordedAt: '2026-12-02T11:00:00Z', derivedFromEventId: 'e-copy-comment', sourceSequence: 3, isIndependentAbsoluteObservation: false },
      { id: 'e-second-copy', subjectId: 'S1', source: 'slack', sourceRevision: '4', entryPosition: 0, field: 'note', oldValue: null, newValue: 'Same erased edit', observableAt: '2026-12-02T11:10:00Z', recordedAt: '2026-12-02T11:10:00Z', derivedFromEventId: 'e-base', sourceSequence: 4, isIndependentAbsoluteObservation: false },
      { id: 'e-independent', subjectId: 'S1', source: 'crm', sourceRevision: '5', entryPosition: 0, field: 'promised', oldValue: '2026-12-01', newValue: '2026-12-09', observableAt: '2026-12-02T12:00:00Z', recordedAt: '2026-12-02T12:00:00Z', sourceRuleId: 'r-ind', sourceSequence: 5, isIndependentAbsoluteObservation: true },
    ];

    const res = filterSupportedEvents({
      events,
      subjects,
      sourceRules: rules,
      retainedStepIds: new Set(), // prep removed!
      assumeAllIndependent: false,
    });

    expect(res.supportedEvents.map((e) => e.id)).toEqual(['e-independent']);
    expect(res.maskedEvents.map((m) => m.eventId).sort()).toEqual(['e-base', 'e-copy-comment', 'e-second-copy', 'e-summary']);
    // No hidden value leaked on MaskedEventInfo.
    for (const m of res.maskedEvents) {
      expect(m.hiddenValueRedacted).toBe(true);
      expect(JSON.stringify(m)).not.toContain('2026-12-08');
    }
  });

  it('rejects a cycle of derived events or static routes with no independent input', () => {
    const subjects = new Map<string, Subject>([
      ['S1', { id: 'S1', key: 'S1', label: 'A', scope: 'w', permittedReference: 'S1', metadata: {} }],
    ]);
    const cyclicEvents: EventRecord[] = [
      { id: 'c1', subjectId: 'S1', source: 'x', sourceRevision: '1', entryPosition: 0, field: 'f', oldValue: null, newValue: 'v', observableAt: '2026-12-02T10:00:00Z', recordedAt: '2026-12-02T10:00:00Z', derivedFromEventId: 'c2', sourceSequence: 1, isIndependentAbsoluteObservation: false },
      { id: 'c2', subjectId: 'S1', source: 'y', sourceRevision: '2', entryPosition: 0, field: 'f', oldValue: null, newValue: 'v', observableAt: '2026-12-02T10:00:00Z', recordedAt: '2026-12-02T10:00:00Z', derivedFromEventId: 'c1', sourceSequence: 2, isIndependentAbsoluteObservation: false },
    ];
    const evRes = filterSupportedEvents({ events: cyclicEvents, subjects, sourceRules: [], retainedStepIds: new Set(), assumeAllIndependent: false });
    expect(evRes.supportedEvents).toHaveLength(0);
    expect(evRes.maskedEvents).toHaveLength(2);
    expect(evRes.maskedEvents[0]?.reason).toMatch(/cycle/i);

    const steps = new Map<string, WorkStep>();
    const routes: EvidenceRoute[] = [
      { id: 'ra', label: 'A->B', outputFactKey: 'B', prerequisiteFactKeys: ['A'], requiredStepIds: [], requiredSourceRuleIds: [], scope: 'w', allowedAudiences: ['ops'], evidenceClass: 'HISTORY_EVENT', confirmed: true, requiresOwnerConfirmation: false, disclosureLevel: 'SHARED_SUMMARY', requiresReplyForScope: false, sourceCondition: 'ANY', periodFilter: 'ALL' },
      { id: 'rb', label: 'B->A', outputFactKey: 'A', prerequisiteFactKeys: ['B'], requiredStepIds: [], requiredSourceRuleIds: [], scope: 'w', allowedAudiences: ['ops'], evidenceClass: 'HISTORY_EVENT', confirmed: true, requiresOwnerConfirmation: false, disclosureLevel: 'SHARED_SUMMARY', requiresReplyForScope: false, sourceCondition: 'ANY', periodFilter: 'ALL' },
    ];
    const reqs: Requirement[] = [
      { id: 'req1', label: 'Need A', recipientRole: 'RECIPIENT', audience: 'ops', use: 'test', scope: 'w', predicate: 'a', requiredFactKey: 'A', cadence: 'WEEKLY', closeOnly: false, ordinaryOnly: false, requiredEvidenceClasses: [], hardControl: true, permittedAudiences: ['ops'], confirmed: true, active: true },
    ];
    const cov = evaluateStaticCoverage({ retainedStepIds: new Set(), steps, routes, sourceRuleMap: new Map(), requirements: reqs, isClose: false, assumeAllIndependent: false, allowUnconfirmedRoutes: false });
    expect(cov.coverageSatisfied).toBe(false);
    expect(cov.rejectedRoutes.every((r) => r.code === 'MISSING_PREREQUISITE')).toBe(true);
  });

  it('a later event recorded oldValue cannot disclose an erased date', () => {
    const bundle = buildCommercialBundle();
    const compiled = compile(bundle.config, bundle.periods[0]!);
    if (!compiled.ok) throw new Error('compile failed');
    const model = compiled.model;
    // Drop West full pack so Dec 2 edit (2026-12-11 -> 2026-12-18) is masked.
    const naive = evaluateCandidate(model, {
      delivery: 'history',
      'scope:north': 'skip',
      'scope:south': 'skip',
      'scope:east': 'skip',
      'scope:west': 'skip',
      'scope:central': 'skip',
    });

    // Add a later independent rule for Dec 3 event whose oldValue mentions '2026-12-18' (the erased date!).
    const laterNonAbsolute: EventRecord = {
      id: 'ev-later-conflict',
      subjectId: 'PROJ-104',
      source: 'jira',
      sourceRevision: 'rev-later',
      entryPosition: 0,
      field: 'promised',
      oldValue: '2026-12-18', // erased value!
      newValue: '2026-12-22',
      observableAt: '2026-12-03T10:00:00Z',
      recordedAt: '2026-12-03T10:00:00Z',
      sourceRuleId: 'rule-status-west', // pretend independent rule fired on this event
      sourceSequence: 500,
      isIndependentAbsoluteObservation: false,
    };

    const rep1 = replay(naive, model, bundle.baseline, [...bundle.events, laterNonAbsolute], [], bundle.periods);
    const dec4a = rep1.periods.find((p) => p.periodKey === '2026-12-04')!;
    expect(dec4a.unresolvedTransitions.length).toBeGreaterThan(0);
    expect(dec4a.evidenceComplete).toBe(false);
    expect(dec4a.finalState['PROJ-104']?.fields.promised?.known).toBe(false);
    expect(JSON.stringify(dec4a)).not.toContain('2026-12-18');

    // With isIndependentAbsoluteObservation: current state accepted as 2026-12-22, still never discloses 2026-12-18, transition unresolved.
    const laterAbsolute: EventRecord = { ...laterNonAbsolute, id: 'ev-later-abs', isIndependentAbsoluteObservation: true };
    const rep2 = replay(naive, model, bundle.baseline, [...bundle.events, laterAbsolute], [], bundle.periods);
    const dec4b = rep2.periods.find((p) => p.periodKey === '2026-12-04')!;
    expect(dec4b.finalState['PROJ-104']?.fields.promised?.known).toBe(true);
    expect(dec4b.finalState['PROJ-104']?.fields.promised?.value).toBe('2026-12-22');
    expect(dec4b.unresolvedTransitions.length).toBeGreaterThan(0);
    expect(JSON.stringify(dec4b)).not.toContain('2026-12-18');
  });
});
