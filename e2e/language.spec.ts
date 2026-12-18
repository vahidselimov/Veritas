import { test, expect } from '@playwright/test';
import { answerWith, ask, fitsScreen, openDetails, uploadNote } from './helpers';

const SCREENS = ['', 'answer/example', 'library', 'history', 'benchmarks', 'settings'];

test.describe('Language selection', () => {
  test('translates every screen, and survives a reload', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await page.getByTestId('language-select').selectOption('az');
    await expect(page.locator('html')).toHaveAttribute('lang', 'az');
    const nav = page.locator('header nav');
    await expect(nav).toContainText('Kitabxana');

    await page.reload();
    await expect(page.getByTestId('language-select')).toHaveValue('az');
    await expect(nav).toContainText('Kitabxana');

    await page.getByTestId('language-select').selectOption('ru');
    for (const screen of SCREENS) {
      await page.goto(`/#${screen}`);
      await expect(page.getByRole('heading', { level: 1 })).toContainText(/[А-Яа-я]{4,}/);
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
    for (const width of [390, 768, 1024, 1280, 1440]) {
      test(`keeps the header and the question box whole in ${language} at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/');
        await page.getByTestId('language-select').selectOption(language);
        await expect(page.locator('html')).toHaveAttribute('lang', language);

        for (const screen of SCREENS) {
          await page.goto(`/#${screen}`);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          expect(await fitsScreen(page)).toBe(true);
          await expect(page.getByTestId('auth-open-button')).toBeInViewport({ ratio: 1 });
          const headerHeight = await page.getByRole('banner').evaluate((el) => el.getBoundingClientRect().height);
          expect(headerHeight).toBeLessThanOrEqual(80);
        }

        await page.goto('/#answer/example');
        const button = page.getByTestId('run-query-button');
        const overflow = await button.evaluate(
          (el) => el.getBoundingClientRect().right - el.closest('form')!.getBoundingClientRect().right
        );
        expect(overflow).toBeLessThanOrEqual(0);
        await expect(button).toBeInViewport({ ratio: 1 });
      });
    }

  for (const language of ['en', 'az', 'ru'])
    for (const width of [390, 1280, 1600]) {
      test(`keeps the document bar and the reranker choice whole in ${language} at ${width}px`, async ({ page }) => {
        await answerWith(page, 'Ok [1].');
        const name = `bar-${Date.now()}.md`;
        const id = await uploadNote(page, name, `# Bar ${Date.now()}\n\nA short note that gives the page a document of its own.`);
        try {
          await page.setViewportSize({ width, height: 900 });
          await page.addInitScript((lang) => localStorage.setItem('veritas.lang', lang), language);
          await page.goto(`/#document/${id}/1`);
          const title = page.getByTestId('canvas-document-name');
          await expect(title).toHaveText(name);
          await page.getByTestId('view-options-toggle').click();
          await expect(page.getByTestId('canvas-mode')).toBeVisible();
          expect(await title.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(60);
          const outside = await title.evaluate((el) => {
            const panel = el.closest('section')!;
            const edge = panel.getBoundingClientRect().right;
            return [...panel.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().right > edge).length;
          });
          expect(outside).toBe(0);

          if (width < 1024) await page.locator('section[data-tour="evidence"] button').filter({ has: page.locator('svg') }).click();
          await ask(page, 'short note document');
          await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'done');
          await openDetails(page);
          const overflow = await page
            .getByTestId('reranker-select')
            .evaluate((el) => el.getBoundingClientRect().right - el.closest('section')!.getBoundingClientRect().right);
          expect(overflow).toBeLessThanOrEqual(-8);
          expect(await fitsScreen(page)).toBe(true);
        } finally {
          await page.request.delete(`/api/v1/documents/${id}`);
        }
      });
    }
});
