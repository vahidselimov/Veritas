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

  for (const language of ['en', 'az', 'ru'])
    for (const width of [1280, 1600]) {
      test(`keeps the document bar and the reranker choice whole in ${language} at ${width}px`, async ({ page, request }) => {
        const upload = await request.post('/api/v1/documents/upload-batch', {
          multipart: {
            files: {
              name: `bar-${Date.now()}.md`,
              mimeType: 'text/markdown',
              buffer: Buffer.from(`# Bar ${Date.now()}\n\nA short note that gives the canvas a document of its own.`),
            },
          },
        });
        const { document } = (await upload.json()).results[0];
        try {
          await page.setViewportSize({ width, height: 900 });
          await page.goto('/');
          await page.getByTestId('language-select').selectOption(language);
          await page.getByText(document.name).first().click();
          const name = page.getByTestId('canvas-document-name');
          await expect(name).toHaveText(document.name);
          await expect(page.getByTestId('canvas-mode')).toBeVisible();

          const bar = await name.evaluate((el) => {
            const title = el.parentElement!;
            const controls = title.nextElementSibling!.getBoundingClientRect();
            const shown = [...title.children].filter((c) => c.getClientRects().length > 0).map((c) => c.getBoundingClientRect());
            const sameRow = controls.top < title.getBoundingClientRect().bottom;
            return {
              nameWidth: el.getBoundingClientRect().width,
              overlap: sameRow ? Math.max(...shown.map((r) => r.right)) - controls.left : 0,
            };
          });
          expect(bar.nameWidth).toBeGreaterThan(60);
          expect(bar.overlap).toBeLessThanOrEqual(0);

          const overflow = await page.getByTestId('reranker-select').evaluate(
            (el) => el.getBoundingClientRect().right - el.closest('aside')!.getBoundingClientRect().right
          );
          expect(overflow).toBeLessThanOrEqual(-8);
        } finally {
          await request.delete(`/api/v1/documents/${document.id}`);
        }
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
