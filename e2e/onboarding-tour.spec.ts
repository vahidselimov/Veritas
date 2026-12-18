import { test, expect } from '@playwright/test';

const tourIn = (page: import('@playwright/test').Page) => page.locator('.driver-popover');

test('the tour walks four steps over the example answer and marks the cited passage', async ({ page }) => {
  await page.goto('/#library');
  await page.getByTestId('start-tour').click();
  const tour = tourIn(page);
  for (const [step, title] of ['Where to search', 'Ask a question', 'Numbered citations', 'Proof on the page'].entries()) {
    await expect(tour).toContainText(title);
    await expect(tour).toContainText(`${step + 1} / 4`);
    if (step === 3) await expect(page.getByTestId('optical-reticle').first()).toBeVisible();
    await tour.locator('.driver-popover-next-btn').click();
  }
  await expect(tour).toHaveCount(0);
  await expect(page.getByTestId('grounded-answer')).toBeVisible();
});

test('the tour closes with Escape and starts only when asked', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('research-query-input')).toBeVisible();
  await page.waitForTimeout(800);
  await expect(tourIn(page)).toHaveCount(0);

  await page.getByTestId('start-tour').click();
  await expect(tourIn(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tourIn(page)).toHaveCount(0);
});

test('on a phone "How it works" opens the example without the tour', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByTestId('start-tour').click();
  await expect(page.getByTestId('grounded-answer')).toBeVisible();
  await page.waitForTimeout(800);
  await expect(tourIn(page)).toHaveCount(0);
});

test('the example answer is not kept in the history', async ({ page }) => {
  await page.goto('/#answer/example');
  await expect(page.getByTestId('grounded-answer')).toBeVisible();
  await page.goto('/#history');
  await expect(page.getByText('You have not asked anything yet.')).toBeVisible();
});
