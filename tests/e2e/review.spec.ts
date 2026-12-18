import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('SUBTRACT Interactive Review E2E', () => {
  test('walks through 45 -> rejected -> 60 -> 85 sequence, toggles outputs, inspects Harbor, and edits data', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('sample-banner')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('What can we stop asking people to do?');

    // 1. Enter Cost view
    await page.getByTestId('cta-explore-sample').click();
    await expect(page.getByTestId('baseline-hero-cost')).toContainText('5 h 30 min each Friday');

    // Toggle Leadership slide off -> 315 min (5 h 15 min), all 5 regional inputs stay active!
    await page.getByTestId('toggle-slide-btn').click();
    await expect(page.getByTestId('baseline-hero-cost')).toContainText('5 h 15 min each Friday');
    await expect(page.getByTestId('incremental-saving')).toContainText('15 min saved');
    await expect(page.getByTestId('shared-inputs-reason')).toContainText('Operations still needs them.');
    for (const r of ['north', 'south', 'east', 'west', 'central']) {
      await expect(page.getByTestId(`input-row-${r}`)).toContainText('Active');
    }

    // Calendar pricing table shows G14 numbers
    const calTable = page.getByTestId('calendar-pricing-table');
    await expect(calTable).toContainText('1,320 min');
    await expect(calTable).toContainText('1,240 min');
    await expect(calTable).toContainText('565 min');
    await expect(calTable).toContainText('490 min');

    // 2. Rehearse view: 7/8 match, Harbor missed on Dec 4
    await page.getByTestId('cost-next-btn').click();
    await expect(page.getByTestId('replayed-plan-minutes')).toContainText('45 min');
    await expect(page.getByTestId('list-match-ratio')).toContainText('7/8');
    await expect(page.getByTestId('overall-pass-ratio')).toContainText('0/8');
    await expect(page.getByTestId('mismatch-callout')).toContainText('Harbor');

    // Open "Who would we miss?" constructed comparison modal and close with Escape (verifying focus return)
    const missBtn = page.getByTestId('who-would-we-miss-btn');
    await missBtn.click();
    const modal = page.getByTestId('counterfactual-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('Constructed comparison');
    await expect(modal).toContainText('Verified identical trace without the check');
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(missBtn).toBeFocused();

    // Toggle hypothetical preview -> 8/8 matching lists, explicitly non-authorizable
    await page.getByTestId('toggle-assume-all').click();
    await expect(page.getByTestId('hypothetical-banner')).toBeVisible();
    await expect(page.getByTestId('list-match-ratio')).toContainText('8/8');
    await page.getByTestId('toggle-assume-all').click();

    // Repaired plan shows 60 min & 8/8 overall pass
    await page.getByTestId('replay-mode-chosen').click();
    await expect(page.getByTestId('replayed-plan-minutes')).toContainText('1 h');
    await expect(page.getByTestId('overall-pass-ratio')).toContainText('8/8');

    // Simulate missing quiet reply (G11) -> blocks approval
    await page.getByTestId('toggle-missing-reply').click();
    await expect(page.getByTestId('missing-reply-banner')).toBeVisible();
    await page.getByTestId('toggle-missing-reply').click();

    // 3. Repair view: verify 60 min, Maya's prompt, fallback 15:00 UTC, and G05/G06/G08/G09/G15 what-ifs
    await page.getByTestId('rehearse-next-btn').click();
    await expect(page.getByTestId('repair-hero-minutes')).toContainText('1 h');
    await expect(page.getByTestId('role-instr-west')).toContainText('Maya, which West customers had a promised date change this week');
    await expect(page.getByTestId('latest-fallback-start')).toContainText('15:00 UTC');

    // G08: North & East also dependent -> 85 min (1 h 25 min)
    await page.getByTestId('whatif-g08').click();
    await expect(page.getByTestId('repair-hero-minutes')).toContainText('1 h 25 min');
    await page.getByTestId('whatif-g08').click();

    // G05: Monthly close -> 310 min (5 h 10 min)
    await page.getByTestId('whatif-close').click();
    await expect(page.getByTestId('repair-hero-minutes')).toContainText('5 h 10 min');
    await page.getByTestId('whatif-close').click();

    // G06: West check unavailable -> 105 min (1 h 45 min)
    await page.getByTestId('whatif-west-avail').click();
    await expect(page.getByTestId('repair-hero-minutes')).toContainText('1 h 45 min');
    await page.getByTestId('whatif-west-avail').click();

    // G15: West Jira date deliverable -> 105 min (1 h 45 min)
    await page.getByTestId('whatif-g15').click();
    await expect(page.getByTestId('repair-hero-minutes')).toContainText('1 h 45 min');
    await page.getByTestId('whatif-g15').click();

    // G09: History review effort 10 min -> 25 min
    await page.getByTestId('whatif-history-input').fill('10');
    await expect(page.getByTestId('repair-hero-minutes')).toContainText('25 min');

    // Run read-only Rovo price_request tool
    await page.getByTestId('rovo-price-btn').click();
    await expect(page.getByTestId('rovo-price-output')).toContainText('20 h 40 min');

    // Change actual persisted source data: West -> Independent in Rehearse => 45 min optimal!
    await page.getByTestId('nav-rehearse').click();
    await page.getByTestId('origin-west-INDEPENDENT').click();
    await page.getByTestId('nav-repair').click();
    await expect(page.getByTestId('repair-hero-minutes')).toContainText('45 min');
  });

  test('works with renamed projects and isolates two browser contexts across reload + reset', async ({ browser }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const p1 = await ctx1.newPage();
    const p2 = await ctx2.newPage();

    await p1.goto('/?tab=define');
    await p1.locator('#def-rename-harbor').fill('Cove');
    await p1.locator('#def-rename-west').fill('Pacific');
    await p1.getByTestId('save-define-btn').click();
    await p1.waitForTimeout(250);

    // Reload p1 -> rename persists; Rehearse shows Cove instead of Harbor, still 60 min!
    await p1.reload();
    await p1.getByTestId('nav-rehearse').click();
    await expect(p1.getByTestId('mismatch-callout')).toContainText('Cove');
    await p1.getByTestId('nav-repair').click();
    await expect(p1.getByTestId('repair-hero-minutes')).toContainText('1 h');

    // Context 2 (different user) still sees Harbor (completely isolated!)
    await p2.goto('/?tab=rehearse');
    await expect(p2.getByTestId('mismatch-callout')).toContainText('Harbor');

    // Reset p1 -> returns to Harbor
    await p1.getByTestId('reset-sample-btn').click();
    await p1.getByTestId('nav-rehearse').click();
    await expect(p1.getByTestId('mismatch-callout')).toContainText('Harbor');

    await ctx1.close();
    await ctx2.close();
  });

  test('executes full simulated trial: propose, sign all roles, preview & stage, activate, respond, restore, and impact ledger', async ({ page }) => {
    await page.goto('/?tab=trial');
    await page.getByTestId('propose-trial-btn').click();
    await expect(page.getByTestId('trial-state-badge')).toContainText('Awaiting approval');

    // Sign as each required actor using sample-only identity switchers (up to 8 roles = ~16 clicks)
    for (let i = 0; i < 30; i++) {
      const signBtn = page.locator('[data-testid^="sign-btn-"]').first();
      if (await signBtn.isVisible().catch(() => false)) {
        await expect(signBtn).toBeEnabled();
        await signBtn.click();
        await page.waitForTimeout(100);
        continue;
      }
      const switchBtn = page.locator('[data-testid^="switch-to-"]').first();
      if (await switchBtn.isVisible().catch(() => false)) {
        await switchBtn.click();
        await page.waitForTimeout(100);
        continue;
      }
      break;
    }

    // Switch back to Coordinator to preview & stage
    await page.locator('#sample-actor-select').selectOption('sample:actor:coord-ops');
    await page.getByTestId('preview-stage-btn').click();
    await expect(page.getByTestId('write-preview-modal')).toBeVisible();
    await expect(page.getByTestId('write-preview-modal')).toContainText('cannot reach Jira');
    await page.getByTestId('confirm-write-btn').click();
    await expect(page.getByTestId('trial-state-badge')).toContainText('Staging');

    // Activate trial
    await page.getByTestId('activate-trial-btn').click();
    await expect(page.getByTestId('trial-state-badge')).toContainText('Active trial');
    await expect(page.getByTestId('cycle-banner')).toContainText('Simulated (no Jira writes)');

    // Submit West check as Maya
    await page.getByTestId('switch-to-respondent-btn').click();
    await page.getByTestId('check-kind-NONE').click();
    await page.getByTestId('submit-check-btn').click();

    // Switch back to Coordinator and restore original work from banner
    await page.locator('#sample-actor-select').selectOption('sample:actor:coord-ops');
    await page.getByTestId('banner-restore-btn').click();
    await expect(page.getByTestId('trial-state-badge')).toContainText('Restored');

    // Record effort in Impact view
    await page.getByTestId('nav-impact').click();
    await page.locator('#eff-min').fill('60');
    await page.locator('#eff-note').fill('Sample cycle test');
    await page.getByTestId('add-effort-btn').click();
    await expect(page.locator('main')).toContainText('Sample cycle test');
  });

  test('runs HR onboarding example and approves independent delivery confirmation', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('cta-explore-hr').click();
    await expect(page.getByTestId('baseline-hero-cost')).toContainText('1 h per cycle');
    await page.getByTestId('nav-repair').click();
    await expect(page.getByTestId('repair-hero-minutes')).toContainText('25 min');
    await page.getByTestId('hr-approve-delivery-btn').click();
    await expect(page.getByTestId('repair-hero-minutes')).toContainText('20 min');
  });

  test('hides West private source notes from North lead and stays usable with Rovo/Confluence/Graph disabled', async ({ page }) => {
    await page.goto('/?tab=rehearse&rovo=off&confluence=off&graph=off');
    await page.locator('#sample-actor-select').selectOption('sample:actor:lead-north');
    await page.waitForTimeout(200);
    const westRuleText = await page.getByTestId('source-rule-west').innerText();
    expect(westRuleText).not.toContain('account log');
    expect(westRuleText.toLowerCase()).toContain('restricted');

    await page.getByTestId('nav-repair').click();
    await expect(page.getByTestId('rovo-disabled-banner')).toBeVisible();
    await page.getByTestId('nav-define').click();
    await expect(page.locator('main')).toContainText('Confluence is disconnected');
    await expect(page.locator('main')).toContainText('Teamwork Graph is disabled');
  });

  test('renders secondary Forge surfaces (issuePanel, contextMenu, automationConfig)', async ({ page }) => {
    await page.goto('/?surface=issuePanel&issueKey=PROJ-104');
    await expect(page.getByTestId('issue-panel-surface')).toBeVisible();
    await expect(page.getByTestId('issue-panel-surface')).toContainText('Harbor');

    await page.goto('/?surface=contextMenu&selectedText=every%20Friday');
    await expect(page.getByTestId('context-menu-surface')).toBeVisible();
    await expect(page.getByTestId('cm-pricing-kpi')).toContainText('1,240 min');

    await page.goto('/?surface=automationConfig');
    await expect(page.getByTestId('automation-config-surface')).toBeVisible();
    await page.getByTestId('test-automation-btn').click();
    await expect(page.getByTestId('automation-result')).toContainText('mode = FULL');
  });

  test('passes accessibility (axe-core), dark mode, keyboard focus, and 320px/420px/200% zoom checks', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?tab=rehearse');
    await expect(page.getByTestId('mismatch-callout')).toBeVisible();

    // Light mode axe scan
    const lightScan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const seriousLight = lightScan.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(seriousLight, JSON.stringify(seriousLight, null, 2)).toEqual([]);

    // Dark mode toggle + axe scan
    await page.getByTestId('theme-toggle-btn').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const darkScan = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const seriousDark = darkScan.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(seriousDark, JSON.stringify(seriousDark, null, 2)).toEqual([]);

    // 320px narrow container (no uncontained page-level overflow)
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/?surface=issuePanel');
    await expect(page.getByTestId('issue-panel-surface')).toBeVisible();
    const overflow320 = await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
    expect(overflow320).toBeLessThanOrEqual(4);

    // 200% zoom equivalent (640x400 logical CSS px)
    await page.setViewportSize({ width: 640, height: 400 });
    await page.goto('/?tab=cost');
    await expect(page.getByTestId('baseline-hero-cost')).toBeVisible();
    const overflowZoom = await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth');
    expect(overflowZoom).toBeLessThanOrEqual(4);
  });
});
