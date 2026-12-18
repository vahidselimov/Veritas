import { test, expect } from '@playwright/test';
import { answerWith, uploadNote } from './helpers';

test.describe('Modern AI Studio & Auth Flow', () => {
  test('supports quick AI prompt chips, export controls, and register/login/logout flow', async ({ page }) => {
    const email = `studio-${Date.now()}@veritas.test`;
    const password = 'StudioPassword123!';

    await answerWith(page, 'The key finding [1].');
    // The quick question needs something to find, also in an empty library
    const id = await uploadNote(page, `findings-${Date.now()}.md`, `The key findings of run ${Date.now()} are short.`);
    await page.goto('/');

    // 1. Register new account via AuthModal
    await page.getByTestId('auth-open-button').click();
    await expect(page.getByTestId('auth-modal')).toBeVisible();
    await page.getByTestId('auth-mode-switch').click();
    await page.getByTestId('auth-name-input').fill('Huseyn Test');
    await page.getByTestId('auth-email-input').fill(email);
    await page.getByTestId('auth-password-input').fill(password);
    await page.getByTestId('auth-submit-button').click();

    await expect(page.getByTestId('auth-user-badge')).toBeVisible();
    await expect(page.getByTestId('auth-user-badge')).toContainText('HT');

    // Reload and confirm session persists
    await page.reload();
    await expect(page.getByTestId('auth-user-badge')).toBeVisible();

    // Sign out and sign back in
    await page.getByTestId('auth-logout-button').click();
    await expect(page.getByTestId('auth-open-button')).toBeVisible();
    await page.getByTestId('auth-open-button').click();
    await page.getByTestId('auth-email-input').fill(email);
    await page.getByTestId('auth-password-input').fill(password);
    await page.getByTestId('auth-submit-button').click();
    await expect(page.getByTestId('auth-user-badge')).toBeVisible();

    // 2. Quick AI Prompt triggers live search and shows Export controls
    const searchPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/hybridsearch') && res.request().method() === 'POST'
    );
    await page.getByTestId('quick-prompt-0').click();
    const res = await searchPromise;
    expect(res.status()).toBe(200);
    await expect(page.getByTestId('export-answer-md')).toBeVisible();
    await expect(page.getByTestId('export-answer-json')).toBeVisible();

    await page.request.delete(`/api/v1/documents/${id}`);
  });
});
