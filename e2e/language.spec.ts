import { test, expect } from '@playwright/test';

test.describe('Language selection', () => {
  test('translates the workspace and every tab, and survives a reload', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await page.getByTestId('language-select').selectOption('az');
    await expect(page.locator('html')).toHaveAttribute('lang', 'az');
    const nav = page.locator('header nav');
    await expect(nav).not.toContainText('Workspace');
    await expect(nav).not.toContainText('Configuration');

    await page.reload();
    await expect(page.getByTestId('language-select')).toHaveValue('az');
    await expect(nav).not.toContainText('Workspace');

    await page.getByTestId('language-select').selectOption('ru');
    for (const tab of await nav.locator('button').all()) {
      await tab.click();
      await expect(page.locator('main, body').first()).toContainText(/[А-Яа-я]{4,}/);
    }
  });

  test('runs the tour in the chosen language', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.getByTestId('language-select').selectOption('ru');
    await page.getByTestId('start-tour').click();
    await expect(page.locator('.driver-popover-title')).toHaveText(/[А-Яа-я]+/);
    await expect(page.locator('.driver-popover-next-btn')).toHaveText(/[А-Яа-я]+/);
  });

  for (const language of ['en', 'az', 'ru'])
    for (const width of [390, 768, 1280, 1440]) {
      test(`keeps the menu and the search bar whole in ${language} at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/');
        await page.getByTestId('language-select').selectOption(language);
        await expect(page.locator('html')).toHaveAttribute('lang', language);

        const clipped = await page.locator('header nav').evaluate((nav) => nav.scrollWidth - nav.clientWidth);
        expect(clipped).toBeLessThanOrEqual(0);

        const button = page.getByTestId('run-query-button');
        const overflow = await button.evaluate((el) => {
          const panel = el.closest('section')!;
          return el.getBoundingClientRect().right - panel.getBoundingClientRect().right;
        });
        expect(overflow).toBeLessThanOrEqual(0);
        await expect(button).toBeInViewport({ ratio: 1 });
      });
    }

  for (const language of ['az', 'ru']) {
    test(`fits a 390px screen in ${language}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/');
      await page.getByTestId('language-select').selectOption(language);
      for (const tab of await page.locator('header nav button').all()) {
        await tab.click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        await expect(page.getByTestId('language-select')).toBeInViewport();
      }
    });
  }
});
