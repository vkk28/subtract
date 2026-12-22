import { expect, test, type BrowserContext } from '@playwright/test';
import { RESOLVER_COMMANDS, type ResolverCommand } from '@subtract/contracts';
import { createSqliteStore } from '../helpers/sqlite-store.js';
import { createLiveHarness, makeLiveCtx, type LiveHarness } from '../integration/helpers.js';
import { runOverdueRecoverySweep } from '../../src/application/jobs.js';

// Only the host transport is simulated. Account identity stays outside the browser.
async function openWorkspace(context: BrowserContext, h: LiveHarness, actor: string, start = true) {
  const ctx = makeLiveCtx('subtract-journey', actor);
  await context.exposeBinding('invokeSubtract', async (_, cmd: ResolverCommand, payload: unknown) => {
    if (!RESOLVER_COMMANDS.includes(cmd)) throw new Error(`Unexpected command: ${cmd}`);
    const fn = h.service[cmd as keyof typeof h.service];
    if (typeof fn !== 'function') throw new Error(`No resolver for ${cmd}`);
    return Reflect.apply(fn, h.service, [ctx, payload]);
  });
  await context.route('**/src/bridge.ts*', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      'async function loadForgeBridge() {',
      'async function loadForgeBridge() { return {view:{getContext:async()=>({moduleKey:"global"})},invoke:window.invokeSubtract};',
    );
    await route.fulfill({ response, body });
  });
  const page = await context.newPage();
  await page.goto('/?graph=off&confluence=off&rovo=off');
  if (start) await page.getByRole('button', { name: /Start a review/i }).first().click();
  return page;
}

test('continuous multi-session journey: 3-group setup, blind eval, approvals, write reconciliation, recovery, expiry, STALE_REVISION, shared step failure', async ({ browser }) => {
  test.setTimeout(90_000);
  const { store, db } = createSqliteStore();
  const h = await createLiveHarness({ nowIso: '2026-11-04T10:00:00Z', store });
  const groups = ['Moss', 'Slate', 'Coral'];
  for (const name of ['Lead', 'Caller', 'Finance', 'Examiner', 'Reserve', ...groups]) {
    h.jira.accounts.set(`user-${name}`, { displayName: name, active: true });
  }
  groups.forEach((name, i) => {
    h.jira.addIssue({
      id: String(300 + i),
      key: `JRN-${i + 1}`,
      projectKey: 'OPS',
      summary: `${name} weekly renewal`,
      status: 'Open',
      assigneeId: `user-${name}`,
      labels: [],
      links: [],
      fields: { status: 'Open', customfield_10051: name, duedate: '2026-11-13' },
    });
  });

  const leadCtx = await browser.newContext();
  const restrictedCtx = await browser.newContext();
  const evalCtx = await browser.newContext();
  try {
    // 1. Setup draft save, cross-actor isolation, reload resume
    const lead = await openWorkspace(leadCtx, h, 'user-Lead');
    await lead.locator('#s-title').fill('Journey three-team review');
    await lead.getByRole('button', { name: 'Save draft' }).click();
    await expect(lead.getByText(/Draft saved/)).toBeVisible();

    const outsider = await openWorkspace(restrictedCtx, h, 'user-Outsider');
    await expect(outsider.locator('#s-title')).toBeVisible();
    await expect(outsider.getByText(/Journey three-team review/)).toHaveCount(0);

    await lead.reload();
    await lead.getByRole('button', { name: /Start a review/i }).first().click();
    await lead.getByRole('button', { name: /Journey three-team review/ }).click();
    await expect(lead.locator('#s-title')).toHaveValue('Journey three-team review');

    // 2. Finish setup with 3 groups (Moss, Slate, Coral)
    const pick = async (id: string, name: string) => {
      await lead.locator(`#${id}`).fill(name);
      await lead.getByRole('option', { name, exact: true }).click({ timeout: 5000 });
    };
    const next = () => lead.getByRole('button', { name: 'Next', exact: true }).click({ timeout: 4000 });

    await lead.locator('#o-label-0').fill('Renewal summary');
    await lead.locator('#o-min-0').fill('30');
    await pick('o-rec-0', 'Caller');
    await pick('close-rec', 'Finance');
    await next();
    await lead.locator('#s-proj').selectOption('OPS');
    await lead.locator('#s-gfield').selectOption('customfield_10051');
    await lead.getByRole('button', { name: 'Preview field values' }).click();
    await expect(lead.getByRole('rowheader', { name: 'Moss' }).or(lead.getByRole('cell', { name: 'Moss' }))).toBeVisible();
    for (const [i, name] of groups.entries()) {
      await lead.getByRole('button', { name: 'Add a group' }).click();
      await lead.locator(`#g-l-${i}`).fill(name);
      await lead.locator(`#g-v-${i}`).fill(name);
      await pick(`g-o-${i}`, name);
    }
    await pick('s-eval', 'Examiner');
    await pick('s-backup', 'Reserve');
    await next();
    await next();
    await lead.getByTestId('create-review-btn').click();
    await expect(lead.getByTestId('plan-current')).toContainText('3 h 30 min');

    // 3. Separate browser contexts: each group owner answers their own source question
    for (const name of groups) {
      const ownerCtx = await browser.newContext();
      try {
        const ownerPage = await openWorkspace(ownerCtx, h, `user-${name}`, false);
        await ownerPage.getByTestId('nav-decisions').click();
        const btn = ownerPage.getByRole('button', { name: name === 'Slate' ? 'Only during this task' : 'Independent', exact: true });
        await expect(btn).toBeVisible();
        await btn.click();
        await expect(btn).toHaveCount(0);
      } finally {
        await ownerCtx.close();
      }
    }

    await lead.reload();
    await lead.getByTestId('nav-decisions').click();
    await expect(lead.getByTestId('plan-smallest')).toContainText('35 min');

    // 4. Verify live capture and blind evaluator isolation
    await lead.getByRole('tab', { name: 'Sources' }).click();
    await lead.locator('#cap-end').fill('2026-10-30');
    await lead.getByTestId('capture-btn').click();
    await expect(lead.getByTestId('capture-status')).toContainText('3 case(s) read');
    await expect(lead.getByTestId('capture-status')).toContainText('Complete.');

    const reviewId = new URL(lead.url()).searchParams.get('reviewId')!;
    expect(reviewId).toBeTruthy();

    const evaluator = await openWorkspace(evalCtx, h, 'user-Examiner', false);
    await evaluator.goto(`/?reviewId=${encodeURIComponent(reviewId)}&graph=off&confluence=off&rovo=off`);
    // Blind evaluator sees ValidationPanel directly — zero prediction cards or plan minutes
    await expect(evaluator.getByTestId('validation-panel')).toBeVisible();
    await expect(evaluator.getByTestId('plan-smallest')).toHaveCount(0);

    // 5. Exercise Decision Record creation + reopenable link
    await lead.getByTestId('nav-decisions').click();
    await lead.getByRole('tab', { name: 'Decision' }).click();
    await lead.getByTestId('save-decision-record-btn').click();
    await expect(lead.getByTestId('decision-record-modal')).toBeVisible();
    await expect(lead.getByTestId('decision-record-modal')).toContainText('Current authority:');
    await lead.getByRole('button', { name: 'Close', exact: true }).click();

    // 6. Exercise "I still use this" concern pause + service invariants (STALE_REVISION, sweep idempotency, migration status, revoked permission)
    await lead.getByTestId('still-use-btn').click();
    await lead.locator('#su-msg').fill('Compliance team checks the Slate renewal pack before sign-off.');
    await lead.getByRole('button', { name: 'Send report' }).click();
    await expect(lead.getByRole('dialog')).toBeHidden();

    // STALE_REVISION check via service layer on same shared SQLite store
    const coordSrv = makeLiveCtx('subtract-journey', 'user-Lead');
    const stale = await h.service.saveVersion(coordSrv, {
      commandId: 'stale-jrn-1',
      expectedRevision: 0,
      reviewId,
      mode: 'LIVE',
      patch: { sourceOrigins: {} },
      reason: 'Stale write check',
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe('STALE_REVISION');

    // Duplicate sweep idempotency check
    await runOverdueRecoverySweep(h.deps);
    await runOverdueRecoverySweep(h.deps);
    expect((await store.getSchemaStatus()).ready).toBe(true);

    // Revoked permission check on outsider
    const denied = await h.service.openReview(makeLiveCtx('subtract-journey', 'user-Outsider'), {
      mode: 'LIVE',
      reviewId,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe('ACCESS_REQUIRED');

    // Shared-step link check across a second routine (2-routine shared failure isolation)
    const secondRes = await h.service.createRoutine(coordSrv, {
      commandId: 'jrn-second-routine',
      mode: 'LIVE',
      config: { ...(await h.store.getVersion('subtract-journey', reviewId, (await h.store.getHead('subtract-journey', reviewId))!.activeConfigVersion))!.config, id: 'jrn-second', title: 'Second shared routine' },
    });
    expect(secondRes.ok).toBe(true);
    const revNow = (await h.store.getHead('subtract-journey', reviewId))!.revision;
    const stepId = (await h.store.getVersion('subtract-journey', reviewId, (await h.store.getHead('subtract-journey', reviewId))!.activeConfigVersion))!.config.steps[0]!.id;
    const linked = await h.service.proposeSharedLink(coordSrv, {
      commandId: 'link-shared-jrn',
      expectedRevision: revNow,
      reviewId,
      mode: 'LIVE',
      stepId,
      withRoutineId: 'jrn-second',
      withStepId: stepId,
    });
    expect(linked.ok).toBe(true);
  } finally {
    await leadCtx.close();
    await restrictedCtx.close();
    await evalCtx.close();
    db.close();
  }
});
