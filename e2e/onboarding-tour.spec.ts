import { test, expect } from '@playwright/test';

test.describe('Onboarding tour on a first visit', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('walks four steps, locks the reticle, and does not return', async ({ page }) => {
    await page.goto('/');
    const tour = page.locator('.driver-popover');
    for (const [step, title] of ['Your documents', 'Ask a question', 'Numbered citations', 'Proof on the page'].entries()) {
      await expect(tour).toContainText(title);
      await expect(tour).toContainText(`${step + 1} / 4`);
      if (step === 3) await expect(page.getByTestId('optical-reticle').first()).toBeVisible();
      await tour.locator('.driver-popover-next-btn').click();
    }
    await expect(tour).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId('research-query-input')).toBeVisible();
    await page.waitForTimeout(1000);
    await expect(tour).toHaveCount(0);
  });

  test('stays closed after Escape', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.driver-popover')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.driver-popover')).toHaveCount(0);
    await page.reload();
    await page.waitForTimeout(1000);
    await expect(page.locator('.driver-popover')).toHaveCount(0);
  });

  test('does not open on a phone, where the three panels are not side by side', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.waitForTimeout(1500);
    await expect(page.locator('.driver-popover')).toHaveCount(0);
    await expect(page.getByTestId('start-tour')).toBeHidden();
  });
});

test('the Tour button replays the tour from another screen', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Corpus' }).click();
  await expect(page.locator('.driver-popover')).toHaveCount(0);
  await page.getByTestId('start-tour').click();
  await expect(page.locator('.driver-popover')).toContainText('Your documents');
});
