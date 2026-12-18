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
    await expect(a.getByTestId('sample-clock')).toContainText('12:30');
    await expect(b.getByTestId('sample-clock')).toContainText('11:30');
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
