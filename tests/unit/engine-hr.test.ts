import { describe, expect, it } from 'vitest';
import { choose, compile, evaluateCandidate, replay, score } from '@subtract/engine';
import { buildHrBundle } from '@subtract/fixtures';
import { buildHrReference } from '@subtract/fixtures/hr-reference';

describe('HR transfer case (same engine, zero campaign/regional/Friday assumptions)', () => {
  it('contains no campaign IDs, regional keys, or Friday constants', () => {
    const hr = buildHrBundle();
    const text = JSON.stringify(hr.config);
    expect(text).not.toMatch(/harbor|maple|beacon|PROJ-10|friday/i);
    expect(hr.config.dayOfWeek).toBe(1); // Monday start date
    expect(hr.config.domain).toBe('HR');
  });

  it('drops Hire B proof when manager checklist is removed; shipping alone never proves delivery', () => {
    const hr = buildHrBundle();
    const compiled = compile(hr.config, hr.periods[0]!);
    if (!compiled.ok) throw new Error('compile failed');
    const model = compiled.model;

    const dropAll = evaluateCandidate(model, {
      'hr-manager-check': 'drop-checklist',
      'hr-ack-a': 'skip',
      'hr-ack-b': 'skip',
      'hr-signoff': 'keep-signoff',
      'hr-delivery': 'review',
    });
    expect(dropAll.feasible).toBe(false);
    expect(dropAll.coverage.uncoveredRequirements.map((g) => g.requirementId)).toEqual(['hr-req-receipt-b']);

    // Replay without Hire B reply: Hire A is confirmed, Hire B is flagged unconfirmed even though both have identical shipping status!
    const rep = replay(dropAll, model, hr.baseline, hr.events, [], hr.periods);
    const p = rep.periods[0]!;
    expect(p.finalState['ONB-201']?.fields.shipping?.value).toBe('InTransitDelivered');
    expect(p.finalState['ONB-202']?.fields.shipping?.value).toBe('InTransitDelivered');
    expect(p.predictedByObligation['unconfirmed-receipt']).toEqual(['ONB-202']);
    expect(p.coverageSatisfied).toBe(false);
  });

  it('selects direct employee acknowledgment for Hire B (25 min) while preserving mandatory sign-off', () => {
    const hr = buildHrBundle();
    const ref = buildHrReference();
    const compiled = compile(hr.config, hr.periods[0]!);
    if (!compiled.ok) throw new Error('compile failed');
    const res = choose(compiled.model);

    expect(res.proofStatus).toBe('OPTIMAL');
    expect(res.baselinePlan.recurringMinutes).toBe(60); // 40 checklist + 10 signoff + 10 review
    expect(res.chosenPlan?.recurringMinutes).toBe(25); // 5 ask-b + 10 signoff + 10 review
    expect(res.chosenPlan?.modeByScope['hire-a']).toBe('SKIP');
    expect(res.chosenPlan?.modeByScope['hire-b']).toBe('CHECK');
    expect(res.chosenPlan?.retainedStepIds).toContain('hr-step-it-signoff');

    const rep = replay(res.chosenPlan!, compiled.model, hr.baseline, hr.events, hr.responses, hr.periods);
    const comp = score(rep.periods, ref);
    expect(comp.allOverallPass).toBe(true);
  });

  it('approving independent delivery confirmation removes ONLY Hire B request; mandatory sign-off stays binding', () => {
    const hr = buildHrBundle({ approveIndependentDeliveryConfirmation: true });
    const compiled = compile(hr.config, hr.periods[0]!);
    if (!compiled.ok) throw new Error('compile failed');
    const res = choose(compiled.model);

    expect(res.proofStatus).toBe('OPTIMAL');
    expect(res.chosenPlan?.recurringMinutes).toBe(20); // 10 signoff + 10 review (Hire B ask disappears!)
    expect(res.chosenPlan?.modeByScope['hire-a']).toBe('SKIP');
    expect(res.chosenPlan?.modeByScope['hire-b']).toBe('SKIP');
    expect(res.chosenPlan?.retainedStepIds).toContain('hr-step-it-signoff');
  });
});
