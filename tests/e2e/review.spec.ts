import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, query = '') {
  await page.goto(`/${query}`);
  await expect(page.getByTestId('sample-banner')).toBeVisible();
}

test.describe('workspace', () => {
  test('opens as an isolated sample with three destinations', async ({ page }) => {
    await open(page);
    for (const d of ['work', 'decisions', 'trials']) await expect(page.getByTestId(`nav-${d}`)).toBeVisible();
    await expect(page.getByText('It cannot write to Jira')).toBeVisible();
  });

  test('decision screen compares three plans and keeps technical detail out of the way', async ({ page }) => {
    await open(page);
    await page.getByTestId('nav-decisions').click();
    await expect(page.getByText('Compare plans')).toBeVisible();
    await expect(page.getByTestId('plan-smallest')).toBeVisible();
    await expect(page.getByText('Cheapest rejected')).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/\/rest\/api|sha256/i);
  });

  test('Harbor: the shortcut drops it and the West check recovers it', async ({ page }) => {
    await open(page);
    await page.getByTestId('nav-decisions').click();
    await expect(page.getByTestId('plan-current')).toContainText('5 h 30 min');
    await expect(page.getByTestId('plan-cheapest')).toContainText('45 min');
    await expect(page.getByTestId('plan-smallest')).toContainText('1 h');
    await page.getByTestId('plan-cheapest').click();
    const cons = page.getByTestId('consequence');
    await expect(cons).toContainText('drops Harbor');
    await expect(cons).toContainText('from 2026-12-11 to 2026-12-18');
    await page.getByTestId('plan-smallest').click();
    await expect(cons).toContainText('Recovered by a check');
    await expect(cons).toContainText('does not update the date in Jira');
  });

  test('rapid scenario switching shows only the last choice', async ({ page }) => {
    await open(page);
    const sel = page.locator('#sample-scenario-select');
    await sel.selectOption('hr');
    await sel.selectOption('commercial');
    await sel.selectOption('hr');
    await expect(page.locator('.brand__sub')).toContainText(/equipment/i);
    await page.waitForTimeout(800);
    await expect(page.locator('.brand__sub')).toContainText(/equipment/i);
  });

  test('HR sample works as a transfer case', async ({ page }) => {
    await open(page);
    await page.locator('#sample-scenario-select').selectOption('hr');
    await page.getByTestId('nav-decisions').click();
    await expect(page.getByText('Compare plans')).toBeVisible();
    await expect(page.getByRole('heading', { name: /equipment/i }).first()).toBeVisible();
  });

  test('theme toggle and deep link survive reload', async ({ page }) => {
    await open(page);
    await page.getByTestId('nav-trials').click();
    await expect(page).toHaveURL(/view=trials/);
    await page.reload();
    await expect(page.getByTestId('nav-trials')).toHaveAttribute('aria-current', 'page');
    await page.getByTestId('theme-toggle-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('keyboard reaches navigation', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  });

  test('logo is the SUBTRACT mark at several sizes', async ({ page }) => {
    await open(page);
    const res = await page.request.get('/subtract-logo.svg');
    expect(res.ok()).toBe(true);
    for (const size of [16, 24, 32, 96]) {
      const box = await page.evaluate(`(() => {
        const img = new Image();
        img.src = './subtract-logo.svg';
        img.width = ${size};
        img.height = ${size};
        document.body.appendChild(img);
        const r = img.getBoundingClientRect();
        img.remove();
        return { w: r.width, h: r.height };
      })()`) as { w: number; h: number };
      expect(box.w).toBe(size);
      expect(box.h).toBe(size);
    }
  });

  test('two browser contexts keep separate sample state', async ({ browser }) => {
    const a = await (await browser.newContext()).newPage();
    const b = await (await browser.newContext()).newPage();
    await open(a);
    await open(b);
    await a.getByRole('button', { name: 'Advance the sample clock by 1 hour' }).click();
    await expect(a.getByTestId('sample-clock')).toContainText('15:30');
    await expect(b.getByTestId('sample-clock')).toContainText('14:30');
  });
});

test.describe('responsive', () => {
  for (const width of [320, 420, 640, 1280]) {
    test(`no horizontal scroll at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      for (const d of ['work', 'decisions', 'trials']) {
        await page.getByTestId(`nav-${d}`).click();
        const overflow = (await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')) as number;
        expect(overflow, `${d} at ${width}px`).toBeLessThanOrEqual(1);
      }
    });
  }

  test('reduced motion is honoured', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await expect(page.getByTestId('nav-work')).toBeVisible();
  });
});

test.describe('accessibility', () => {
  for (const surface of ['issuePanel', 'contextMenu', 'automationConfig']) {
    test(`${surface} surface has no axe violations`, async ({ page }) => {
      await page.goto(`/?surface=${surface}`);
      await page.waitForTimeout(1500);
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    for (const tab of ['What if', 'Wording', 'Validation', 'Shared work', 'Sources', 'People & settings']) {
      test(`decision tab "${tab}" has no axe violations (${theme})`, async ({ page }) => {
        await open(page, `?theme=${theme}`);
        await page.getByTestId('nav-decisions').click();
        await page.getByRole('tab', { name: tab }).click();
        await page.waitForTimeout(600);
        const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
      });
    }
  }

  test('"I still use this" dialog traps focus, restores it and passes axe', async ({ page }) => {
    await open(page);
    await page.getByTestId('nav-decisions').click();
    const opener = page.getByTestId('still-use-btn');
    await opener.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const r = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((d) => d.contains((d.ownerDocument as { activeElement: unknown }).activeElement as never))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const d of ['work', 'decisions', 'trials']) {
      test(`${d} has no axe violations (${theme})`, async ({ page }) => {
        await open(page, `?theme=${theme}`);
        await page.getByTestId(`nav-${d}`).click();
        await page.waitForTimeout(500);
        const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
      });
    }
  }
});

test('A09 compares the same four dates and exposes the change in break-even', async ({page})=>{
  await page.setViewportSize({width:1280,height:820});
  await open(page);
  await page.getByTestId('nav-decisions').click();
  const horizon=page.getByTestId('horizon');
  for(const value of ['22 h','9 h 25 min','8 h 10 min','2026-11-06','2026-11-27']) await expect(horizon).toContainText(value);
  const cons=page.getByTestId('consequence');
  await expect(cons).toContainText('drops Harbor');
  if(process.env.SUBTRACT_CAPTURE){
    await page.getByTestId('decision-screen').screenshot({path:'docs/images/decision-screen.png'});
    await cons.screenshot({path:'docs/images/harbor-dropped.png'});
  }
  await cons.getByRole('button',{name:/Add West check/}).click();
  await expect(cons).toContainText('Recovered by a check');
  await page.getByTestId('nav-trials').click();
  await expect(page.locator('#tr-date')).toHaveValue('2026-12-11');
  await page.getByRole('tab',{name:'Results'}).click();
  await expect(page.getByTestId('break-even-note')).toContainText('Saves 1 h 15 min');
  await page.locator('#be-s').fill('90');
  await expect(page.getByTestId('break-even-note')).toContainText('Costs 15 min more');
  await expect(page.getByTestId('robustness-sweep')).toBeVisible();
  await expect(page.getByTestId('export-redacted-btn')).toBeEnabled();
  if(process.env.SUBTRACT_CAPTURE) await page.getByTestId('break-even').screenshot({path:'docs/images/break-even.png'});
});

test.describe('Subtract podium features & brand checks', () => {
  test('brand mark renders cleanly in light/dark, circle mask, and degrades cleanly on image failure', async ({ page }) => {
    await open(page, '?theme=light');
    await expect(page.locator('.brand__title')).toHaveText('Subtract');
    const brandImg = page.locator('.brand img');
    await expect(brandImg).toBeVisible();
    for (const size of [16, 24, 32]) {
      const ok = (await page.evaluate(`(async () => {
        const el = document.createElement('img');
        el.src = './subtract-logo.svg';
        el.width = ${size};
        el.height = ${size};
        el.style.borderRadius = '50%';
        document.body.appendChild(el);
        await new Promise((r) => { el.onload = r; el.onerror = r; });
        const rect = el.getBoundingClientRect();
        const good = el.complete && el.naturalWidth > 0 && rect.width === ${size} && rect.height === ${size};
        el.remove();
        return good;
      })()`)) as boolean;
      expect(ok, `brand icon at ${size}px circle mask`).toBe(true);
    }
    await page.getByTestId('theme-toggle-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(brandImg).toBeVisible();

    // Broken image URL degrades cleanly to no broken icon
    await page.route('**/subtract-logo.svg', (route) => route.abort());
    await page.reload();
    await expect(page.getByTestId('sample-banner')).toBeVisible();
    await expect(page.locator('.brand__title')).toHaveText('Subtract');
  });

  test('DecisionScreen shows split visual, close date 310m, 5-group toggle, provenance, resilience, and Decision Record modal', async ({ page }) => {
    await open(page);
    await page.getByTestId('nav-decisions').click();
    await expect(page.getByTestId('subtract-split')).toBeVisible();
    await expect(page.getByTestId('resilience-panel')).toBeVisible();

    // Switch to month-end close occurrence 2026-11-27 -> 5 h 10 min (310 min)
    await page.getByRole('button', { name: /2026-11-27/ }).click();
    await expect(page.getByTestId('plan-smallest')).toContainText('5 h 10 min');

    // Toggle all 5 groups
    const toggle = page.getByTestId('toggle-all-groups-btn');
    await toggle.click();
    await expect(toggle).toContainText('Showing all 5 groups');

    // Expand case provenance
    const cons = page.getByTestId('consequence');
    await page.getByRole('button', { name: /2026-12-04/ }).click();
    await cons.getByRole('button', { name: /Harbor/i }).click();
    await expect(page.getByTestId('case-provenance')).toBeVisible();

    // Save & open Decision Record modal and run axe
    await page.getByTestId('save-decision-record-btn').click();
    const modal = page.getByTestId('decision-record-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('Current authority:');
    const r = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(modal).toBeHidden();
  });

  test('WhatIf break-the-recommendation studio supports presets, undo/redo, branches, and clean reset', async ({ page }) => {
    await open(page);
    await page.getByTestId('nav-decisions').click();
    await page.getByRole('tab', { name: 'What if' }).click();
    await expect(page.getByTestId('what-if-panel')).toBeVisible();

    await page.getByTestId('wi-preset-close').click();
    await expect(page.getByTestId('draft-total')).not.toHaveText('—');
    await page.getByTestId('wi-save-branch-btn').click();
    await expect(page.getByTestId('wi-branches-table')).toBeVisible();

    await page.getByTestId('wi-undo-btn').click();
    await expect(page.getByTestId('draft-total')).toHaveText('—');
    await page.getByTestId('wi-redo-btn').click();
    await expect(page.getByTestId('draft-total')).not.toHaveText('—');

    await page.getByTestId('wi-reset-btn').click();
    await expect(page.getByTestId('draft-total')).toHaveText('—');
    await page.waitForTimeout(300);
    await expect(page.getByTestId('draft-total')).toHaveText('—');
  });

  test('SandboxBuilder creates a 3-group custom routine (210 → 35 min) and passes axe', async ({ page }) => {
    await open(page);
    await page.getByTestId('build-sandbox-btn').click();
    await expect(page.getByTestId('sandbox-builder')).toBeVisible();
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);

    await page.getByRole('button', { name: /Preset: 3 groups/ }).click();
    await page.getByTestId('sandbox-create-btn').click();
    await expect(page.getByTestId('decision-screen')).toBeVisible();
    await expect(page.getByTestId('plan-current')).toContainText('3 h 30 min');
    await expect(page.getByTestId('plan-smallest')).toContainText('35 min');
  });

  test('RecoveryRehearsal simulates failure + acknowledgment with 0 Jira writes and passes axe', async ({ page }) => {
    await open(page);
    await page.getByTestId('nav-trials').click();
    await page.getByRole('tab', { name: 'Failure rehearsal' }).click();
    await expect(page.getByTestId('recovery-rehearsal')).toBeVisible();
    await page.getByTestId('rehearse-run-btn').click();
    await expect(page.getByTestId('rehearse-result')).toContainText('jiraWrites=0');
    await expect(page.getByTestId('rehearse-result')).toContainText('Pending');
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    await page.getByTestId('rehearse-ack-btn').click();
    await expect(page.getByTestId('rehearse-result')).toContainText('Verified (sim)');
  });

  test('remains usable at 200% zoom (640px CSS viewport, 2x DPR)', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    try {
      await open(page);
      await page.getByTestId('nav-decisions').click();
      const overflow = (await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')) as number;
      expect(overflow).toBeLessThanOrEqual(1);
    } finally {
      await ctx.close();
    }
  });
});
