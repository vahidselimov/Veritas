import { test, expect, type Page } from '@playwright/test';
import { answerWith, ask, uploadNote } from './helpers';

const passages = (stamp: string) =>
  `# Leases ${stamp}\n\nA lease ${stamp} expires after thirty seconds without a heartbeat.\n\nThe owner renews the lease before it expires.\n`;

const finished = (page: Page) => expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'done');

async function register(page: Page, email: string) {
  await page.getByTestId('auth-open-button').click();
  await page.getByTestId('auth-mode-switch').click();
  await page.getByTestId('auth-name-input').fill('History Test');
  await page.getByTestId('auth-email-input').fill(email);
  await page.getByTestId('auth-password-input').fill('HistoryPassword123!');
  await page.getByTestId('auth-submit-button').click();
  await expect(page.getByTestId('auth-user-badge')).toBeVisible();
}

test.describe('Question history, quotes, folders and copying', () => {
  let stamp: string;
  let name: string;
  let id: string;

  test.beforeEach(async ({ page }) => {
    stamp = `lease${Date.now()}`;
    name = `${stamp}.md`;
    id = await uploadNote(page, name, passages(stamp));
    await answerWith(page, 'After thirty seconds [1].');
  });
  test.afterEach(async ({ page }) => {
    await page.request.delete(`/api/v1/documents/${id}`);
  });

  test('a question and its answer survive a reload, and the conversation goes on', async ({ page }) => {
    await page.goto('/');
    await ask(page, `when does ${stamp} expire`);
    await finished(page);
    const address = page.url();

    await page.reload();
    await finished(page);
    await expect(page.getByTestId('active-query-heading')).toHaveText(`when does ${stamp} expire`);
    await expect(page.getByTestId('grounded-answer')).toContainText('After thirty seconds');
    await expect(page.getByTestId('canvas-document-name')).toHaveText(name);
    await expect(page.locator('[data-chunk-id][data-selected="true"]')).toHaveCount(1);

    await ask(page, 'who renews the lease');
    await expect(page.getByTestId('chat-turn')).toHaveCount(1);
    await finished(page);
    expect(page.url()).toBe(address);

    await page.goto('/#history');
    const item = page.getByTestId('history-item');
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('questions: 2');
    await page.getByTestId('history-search').fill('nothing like this');
    await expect(item).toHaveCount(0);
    await page.getByTestId('history-search').fill('renews');
    await item.getByRole('button').click();
    await expect(page.getByText('You have not asked anything yet.')).toHaveCount(0);
    await page.getByTestId('history-search').fill('');
    await expect(page.getByText('You have not asked anything yet.')).toBeVisible();
    await page.reload();
    await expect(page.getByText('You have not asked anything yet.')).toBeVisible();
  });

  test('a retry that fails keeps the answer that was there', async ({ page }) => {
    await page.goto('/');
    await ask(page, `when does ${stamp} expire`);
    await finished(page);
    await page.unroute('**/api/v1/answer');
    await page.route('**/api/v1/answer', (route) => route.fulfill({ status: 503, json: {} }));
    await page.getByTestId('answer-retry').click();
    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'unavailable');
    await page.reload();
    await expect(page.getByTestId('grounded-answer')).toContainText('After thirty seconds');
  });

  test('a question without an answer is kept and can be answered later', async ({ page }) => {
    await page.unroute('**/api/v1/answer');
    await page.route('**/api/v1/answer', (route) => route.fulfill({ status: 503, json: {} }));
    await page.goto('/');
    await ask(page, `when does ${stamp} expire`);
    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'unavailable');
    await page.reload();
    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'stopped');
    await page.unroute('**/api/v1/answer');
    await answerWith(page, 'Now it works [1].');
    await page.getByTestId('answer-retry').click();
    await expect(page.getByTestId('grounded-answer')).toContainText('Now it works');
    await expect(page.getByTestId('chat-turn')).toHaveCount(0);
  });

  test('a passage is saved with a note and opens on its page', async ({ page }) => {
    await page.goto(`/#document/${id}/1`);
    await page.locator('[data-chunk-id]', { hasText: 'thirty seconds' }).click();
    await page.getByTestId('canvas-save-quote').click();
    await page.getByTestId('quote-note').fill('Use this in the report');
    await page.getByTestId('quote-save').click();
    await expect(page.getByTestId('canvas-save-quote')).toHaveText('Change the note');

    await page.goto('/#history');
    await page.reload();
    const quote = page.getByTestId('saved-quote');
    await expect(quote).toContainText('thirty seconds');
    await expect(quote).toContainText(name);
    await expect(page.getByTestId('saved-quote-note')).toHaveText('Use this in the report');

    await page.getByTestId('quote-edit').click();
    await page.getByTestId('quote-note').fill('Second thought');
    await page.getByTestId('quote-save').click();
    await expect(page.getByTestId('saved-quote-note')).toHaveText('Second thought');

    const download = page.waitForEvent('download');
    await page.getByTestId('quotes-download').click();
    expect((await download).suggestedFilename()).toBe('veritas-quotes.md');

    await page.getByTestId('quote-open').click();
    await expect(page.locator('[data-chunk-id][data-selected="true"]')).toContainText('thirty seconds');

    await page.goto('/#history');
    await page.getByTestId('quote-remove').click();
    await expect(quote).toHaveCount(0);
  });

  test('a saved answer leads back to its conversation', async ({ page }) => {
    await page.goto('/');
    await ask(page, `when does ${stamp} expire`);
    await finished(page);
    await page.getByTestId('answer-save').click();
    await expect(page.getByTestId('answer-save')).toHaveText('Saved');
    await page.goto('/#history');
    await expect(page.getByTestId('saved-quote')).toContainText('After thirty seconds');
    await page.getByTestId('quote-open').click();
    await expect(page.getByTestId('active-query-heading')).toHaveText(`when does ${stamp} expire`);
    await page.getByTestId('answer-save').click();
    await expect(page.getByTestId('answer-save')).toHaveText('Save answer');
  });

  test('asking about a passage sends it as the question', async ({ page }) => {
    await page.goto(`/#document/${id}/1`);
    await page.locator('[data-chunk-id]', { hasText: 'thirty seconds' }).click();
    await page.getByTestId('canvas-ask-selection').click();
    await expect(page.getByTestId('active-query-heading')).toContainText('Explain this passage: "');
    await expect(page.getByTestId('active-query-heading')).toContainText('thirty seconds');
    await finished(page);
  });

  test('a folder limits the question to its documents and forgets a deleted one', async ({ page }) => {
    const other = await uploadNote(page, `${stamp}-other.md`, `# Other\n\nAnother ${stamp} note about the lease.`);
    try {
      await page.goto('/#library');
      await page.getByTestId(`corpus-select-${id}`).check();
      await page.getByTestId('selection-add-to-folder').click();
      await page.getByTestId('folder-name').fill('Contracts');
      await page.getByTestId('folder-create').click();
      await expect(page.getByTestId('document-card')).toHaveCount(1);

      await page.getByTestId('folder-ask').click();
      await expect(page.getByTestId('search-scope-toggle')).toHaveText('Contracts');
      const searched = page.waitForRequest((r) => r.url().includes('/api/v1/hybridsearch'));
      await ask(page, `${stamp} lease`);
      expect((await searched).postDataJSON().documentIds).toEqual([id]);
      await expect(page.getByTestId('scope-line')).toHaveText('Searched in: Contracts');

      await page.goto('/#library');
      await page.reload();
      await page.getByTestId('folder').filter({ hasText: 'Contracts' }).click();
      await expect(page.getByTestId('document-card')).toHaveCount(1);
      await page.getByTestId(`corpus-select-${id}`).check();
      await page.getByTestId('folder-take-out').click();
      await expect(page.getByTestId('document-card')).toHaveCount(0);
      await page.getByTestId('folder-all').click();
      await page.getByTestId(`corpus-select-${other}`).check();
      await page.getByTestId('selection-add-to-folder').click();
      await page.getByTestId('folder-dialog').getByRole('button', { name: 'Contracts' }).click();
      await page.getByTestId(`corpus-select-${other}`).check();
      await page.getByTestId('corpus-delete-selected').click();
      await page.getByTestId('corpus-delete-confirm').click();
      await expect(page.getByTestId('folder-ask')).toBeDisabled();

      await page.getByTestId('folder-remove').click();
      await expect(page.getByTestId('folder')).toHaveCount(0);
      await expect(page.getByTestId(`corpus-select-${id}`)).toBeVisible();
    } finally {
      await page.request.delete(`/api/v1/documents/${other}`);
    }
  });

  test('an answer is copied together with the sources it cites', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await ask(page, `when does ${stamp} expire`);
    await finished(page);
    await page.getByTestId('answer-copy').click();
    await expect(page.getByTestId('answer-copy')).toHaveText('Copied');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain('After thirty seconds [1].');
    expect(copied).toMatch(new RegExp(`\\[1\\] ${stamp}.*\\.md, page 1`));
    expect(copied).not.toContain('[2]');
  });

  test('signing in takes the history along, and signing out leaves none of it behind', async ({ page, browser }) => {
    const email = `history-${Date.now()}@veritas.test`;
    await page.goto('/');
    await ask(page, `when does ${stamp} expire`);
    await finished(page);
    await register(page, email);
    await page.goto('/#history');
    await expect(page.getByTestId('history-item')).toHaveCount(1);

    const elsewhere = await browser.newPage();
    await elsewhere.goto('/');
    await elsewhere.getByTestId('auth-open-button').click();
    await elsewhere.getByTestId('auth-email-input').fill(email);
    await elsewhere.getByTestId('auth-password-input').fill('HistoryPassword123!');
    await elsewhere.getByTestId('auth-submit-button').click();
    await expect(elsewhere.getByTestId('auth-user-badge')).toBeVisible();
    await elsewhere.goto('/#history');
    await expect(elsewhere.getByTestId('history-item')).toContainText(`when does ${stamp} expire`);
    await elsewhere.close();

    await page.getByTestId('auth-logout-button').click();
    await expect(page.getByTestId('auth-open-button')).toBeVisible();
    await page.goto('/#history');
    await expect(page.getByTestId('history-item')).toHaveCount(0);
  });

  test('the library is closed to a visitor who is not signed in', async ({ request }) => {
    expect((await request.get('/api/v1/library')).status()).toBe(401);
    expect((await request.post('/api/v1/library', { data: { changes: [] } })).status()).toBe(401);
  });

  test('an address of an unknown conversation or a deleted document is handled', async ({ page }) => {
    await page.goto('/#answer/doesnotexist');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Ask your documents');
    await page.goto('/#document/00000000-0000-4000-8000-000000000000/1');
    await expect(page.getByTestId('canvas-empty')).toHaveText('This document is no longer in the library.');
  });
});
