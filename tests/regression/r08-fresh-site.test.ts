import { describe, expect, it } from 'vitest';
import { createLiveHarness, makeLiveCtx, type LiveHarness } from '../integration/helpers.js';
import { freshSiteSetup } from '../unit/engine-setup.test.js';

const coord = makeLiveCtx('inst-1', 'user-coord');

/** Fresh-site setup answered through the normal createRoutine({ setup }) path with real-looking accounts. */
function liveSetup(overrides: Parameters<typeof freshSiteSetup>[0] = {}) {
  const base = freshSiteSetup(overrides);
  const map = (id: string) => id.replace(/^acct-/, 'user-');
  return {
    ...base,
    id: 'fresh-live',
    coordinatorId: 'self',
    anchor: { kind: 'JIRA_PROJECT' as const, id: 'OPS', key: 'OPS', title: 'Operations' },
    sourceProjectKeys: ['OPS'],
    targetProjectKey: 'OPS',
    evaluatorIds: base.evaluatorIds.map(map),
    backupId: map(base.backupId!),
    people: base.people.map((p) => ({ ...p, actorId: p.actorId === 'acct-coord' ? 'self' : map(p.actorId), backupFor: p.backupFor.map((b) => (b === 'acct-coord' ? 'self' : map(b))) })),
    groups: base.groups.map((g) => ({ ...g, ownerId: map(g.ownerId), originConfirmedBy: g.originConfirmedBy ? map(g.originConfirmedBy) : undefined })),
    outputs: base.outputs.map((o) => ({ ...o, ownerId: 'self', recipientActorId: map(o.recipientActorId) })),
    alternatives: {
      history: base.alternatives.history ? { ...base.alternatives.history, ownerId: 'self' } : null,
      snapshot: base.alternatives.snapshot ? { ...base.alternatives.snapshot, ownerId: 'self' } : null,
    },
    close: base.close ? { ...base.close, recipientActorId: map(base.close.recipientActorId) } : null,
  };
}

/** Creates through the normal setup path, then each group owner answers their own origin question. */
async function create(h: LiveHarness, setup = liveSetup(), opts: { ownersConfirm?: boolean } = {}) {
  const res = await h.service.createRoutine(coord, { commandId: 'create-fresh', mode: 'LIVE', setup });
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  if (opts.ownersConfirm === false) return res.data;
  let last = res.data;
  for (const g of setup.groups) {
    // The coordinator's proposal was not enough: the group's own producer confirms.
    const head = await h.store.getHead('inst-1', setup.id);
    const r = await h.service.confirmOrigin(makeLiveCtx('inst-1', g.ownerId), { commandId: `ori-${g.id}`, expectedRevision: head!.revision, reviewId: setup.id, mode: 'LIVE', sourceRuleId: `rule-date-${g.id}`, origin: g.dateOrigin });
    if (!r.ok) throw new Error(`${g.id}: ${r.error.message}`);
    last = r.data;
  }
  return last;
}

describe('Fresh-site scenario through the live createRoutine({ setup }) path', () => {
  it('creates a multi-owner routine: 210 original, 35 ordinary, 295 over three ordinary dates and one close', async () => {
    const h = await createLiveHarness();
    // Before the owners answer, nothing may be skipped: a proposal is not an answer.
    const unconfirmed = await create(h, liveSetup(), { ownersConfirm: false });
    expect(unconfirmed.config.sourceRules.filter((r) => r.field === 'duedate').every((r) => r.origin === 'UNKNOWN' && !r.confirmed)).toBe(true);
    expect(unconfirmed.planResult.chosenPlan?.recurringMinutes).toBe(55);
    const view = (await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'fresh-live' }));
    if (!view.ok) throw new Error('open');
    const owners = await (async () => {
      let last = view.data;
      for (const g of liveSetup().groups) {
        const head = await h.store.getHead('inst-1', 'fresh-live');
        const r = await h.service.confirmOrigin(makeLiveCtx('inst-1', g.ownerId), { commandId: `ori-${g.id}`, expectedRevision: head!.revision, reviewId: 'fresh-live', mode: 'LIVE', sourceRuleId: `rule-date-${g.id}`, origin: g.dateOrigin });
        if (!r.ok) throw new Error(r.error.message);
        last = r.data;
      }
      return last;
    })();
    expect(owners.config.scopes.map((s) => s.ownerId)).toEqual(['user-amber', 'user-indigo', 'user-jade']);
    expect(owners.config.coordinatorId).toBe('user-coord');
    expect(owners.planResult.baselinePlan.recurringMinutes).toBe(210);
    expect(owners.planResult.chosenPlan?.recurringMinutes).toBe(35);
    // Dec 4, 11, 18 are ordinary; Dec 25 is the last Friday of the month (close).
    expect(owners.savedCalendarPricing.periods.map((p) => p.proposedMinutes)).toEqual([35, 35, 35, 190]);
    expect(owners.savedCalendarPricing.proposedTotalMinutes).toBe(295);
    // Each producer only sees their own group in the raw payload.
    const jade = await h.service.openReview(makeLiveCtx('inst-1', 'user-jade'), { mode: 'LIVE', reviewId: 'fresh-live' });
    if (!jade.ok) throw new Error(jade.error.message);
    expect(Object.keys(jade.data.instructions)).toEqual(['jade']);
  });

  it('rejects people who are not active Atlassian accounts', async () => {
    const h = await createLiveHarness();
    h.jira.accounts.set('user-indigo', { displayName: 'Former colleague', active: false });
    const res = await h.service.createRoutine(coord, { commandId: 'c-bad', mode: 'LIVE', setup: liveSetup() });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('VALIDATION_ERROR');
  });

  it('saves, lists and resumes setup drafts scoped to the account', async () => {
    const h = await createLiveHarness();
    const saved = await h.service.saveSetupDraft(coord, { mode: 'LIVE', step: 2, draft: { title: 'Half done' } });
    if (!saved.ok) throw new Error(saved.error.message);
    const mine = await h.service.listSetupDrafts(coord, { mode: 'LIVE' });
    expect(mine.ok && mine.data.drafts.map((d) => d.draftId)).toEqual([saved.data.draftId]);
    const theirs = await h.service.listSetupDrafts(makeLiveCtx('inst-1', 'user-amber'), { mode: 'LIVE' });
    expect(theirs.ok && theirs.data.drafts).toEqual([]);
    await h.service.createRoutine(coord, { commandId: 'c-draft', mode: 'LIVE', setup: liveSetup(), draftId: saved.data.draftId });
    const after = await h.service.listSetupDrafts(coord, { mode: 'LIVE' });
    expect(after.ok && after.data.drafts).toEqual([]);
  });
});

describe('R08 · Editable costs, specific downstream requirements, consequential changes and ties', () => {
  it('a discovered Finance page must be mapped to specific requirements; confirming it weekly changes the four-week total', async () => {
    const h = await createLiveHarness();
    await create(h);
    h.graph.linkedPages.set('brief-1', [
      {
        id: 'disc-fin',
        sourceSystem: 'TEAMWORK_GRAPH',
        queryName: 'confluencePageLinkedConfluencePages',
        fromAri: 'ari:cloud:confluence:cloud-inst-1:page/brief-1',
        toAri: 'ari:cloud:confluence:cloud-inst-1:page/fin-9',
        toType: 'CONFLUENCE_PAGE',
        toTitle: 'Close checklist',
        relationship: 'links_to',
        status: 'SUGGESTED',
        disclosureLevel: 'SHARED_SUMMARY',
      },
    ]);
    h.graph.pageOwners.set('fin-9', [{ actorId: 'user-fin', displayName: 'Jordan' }]);
    const disc = await h.service.discoverUses(coord, { reviewId: 'fresh-live', mode: 'LIVE', briefPageId: 'brief-1' });
    if (!disc.ok) throw new Error(disc.error.message);
    const fin = makeLiveCtx('inst-1', 'user-fin');
    let head = await h.store.getHead('inst-1', 'fresh-live');
    // Without a mapping nothing is selected by category.
    const unmapped = await h.service.confirmUse(fin, { commandId: 'u1', expectedRevision: head!.revision, reviewId: 'fresh-live', mode: 'LIVE', discoveryLinkId: 'disc-fin', decision: 'BINDING_WEEKLY' });
    expect(unmapped.ok).toBe(false);
    if (!unmapped.ok) expect(unmapped.error.code).toBe('VALIDATION_ERROR');

    // Consequential: the page requires full Jade detail every week.
    head = await h.store.getHead('inst-1', 'fresh-live');
    const weekly = await h.service.confirmUse(fin, {
      commandId: 'u2', expectedRevision: head!.revision, reviewId: 'fresh-live', mode: 'LIVE', discoveryLinkId: 'disc-fin', decision: 'BINDING_WEEKLY', mapToRequirementIds: ['req-close-pack-jade'],
    });
    if (!weekly.ok) throw new Error(weekly.error.message);
    // Ordinary weeks now need the full Jade pack: history (20) + Jade pack (60) = 80; close unchanged at 190.
    expect(weekly.data.savedCalendarPricing.periods.map((p) => p.proposedMinutes)).toEqual([80, 80, 80, 190]);
    expect(weekly.data.savedCalendarPricing.proposedTotalMinutes).toBe(430);
    expect(weekly.data.config.requirements.find((r) => r.id === 'req-close-pack-amber')?.schedule?.kind).toBe('CLOSE_ONLY');
  });

  it('editing a cost changes the recommendation, and a genuine tie is explained with both outcomes', async () => {
    const h = await createLiveHarness();
    await create(h, liveSetup({ jadeOrigin: 'UNKNOWN' }));
    let head = await h.store.getHead('inst-1', 'fresh-live');
    // The unknown Jade origin is the highest-value question and changes the action.
    const v = await h.service.openReview(coord, { mode: 'LIVE', reviewId: 'fresh-live' });
    if (!v.ok) throw new Error(v.error.message);
    const q = v.data.questions.find((x) => x.targetId === 'rule-date-jade')!;
    expect(q.changesRequiredAction).toBe(true);
    expect(q.explanation).toMatch(/20 min/);
    expect(q.explanation).toMatch(/35 min/);

    // Editable cost: price the Jade check at 0 -> a genuine tie between the two answers, explained.
    const edited = await h.service.saveVersion(coord, { commandId: 's-tie', expectedRevision: head!.revision, reviewId: 'fresh-live', mode: 'LIVE', patch: { stepMinutes: { 'step-check-jade': 0 } }, reason: 'Jade check is part of an existing call' });
    if (!edited.ok) throw new Error(edited.error.message);
    const tie = edited.data.questions.find((x) => x.targetId === 'rule-date-jade')!;
    expect(tie.effortDeltaMinutes).toBe(0);
    expect(tie.explanation).toMatch(/same/i);
    head = await h.store.getHead('inst-1', 'fresh-live');
    expect(head!.revision).toBeGreaterThan(1);
  });
});

describe('Fresh-site follow-through (live path)', () => {
  it('Jade’s owner changing the answer to independent gives 20; a coordinator cannot answer for the owner', async () => {
    const h = await createLiveHarness();
    await create(h);
    let head = await h.store.getHead('inst-1', 'fresh-live');
    const imp = await h.service.confirmOrigin(coord, { commandId: 'imp', expectedRevision: head!.revision, reviewId: 'fresh-live', mode: 'LIVE', sourceRuleId: 'rule-date-jade', origin: 'INDEPENDENT' });
    expect(imp.ok).toBe(false);
    if (!imp.ok) expect(imp.error.code).toBe('ACCESS_REQUIRED');
    head = await h.store.getHead('inst-1', 'fresh-live');
    const jade = await h.service.confirmOrigin(makeLiveCtx('inst-1', 'user-jade'), { commandId: 'jade', expectedRevision: head!.revision, reviewId: 'fresh-live', mode: 'LIVE', sourceRuleId: 'rule-date-jade', origin: 'INDEPENDENT' });
    if (!jade.ok) throw new Error(jade.error.message);
    expect(jade.data.planResult.chosenPlan?.recurringMinutes).toBe(20);
    expect(jade.data.savedCalendarPricing.proposedTotalMinutes).toBe(3 * 20 + 190);
  });
});
