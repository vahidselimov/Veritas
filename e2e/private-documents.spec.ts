import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { answerWith, ask, fitsScreen, uploadNote } from './helpers';

const PASSWORD = 'PrivatePassword123!';

async function signIn(page: Page, email: string, isNew = false) {
  await page.getByTestId('auth-open-button').click();
  if (isNew) {
    await page.getByTestId('auth-mode-switch').click();
    await page.getByTestId('auth-name-input').fill('Private Test');
  }
  await page.getByTestId('auth-email-input').fill(email);
  await page.getByTestId('auth-password-input').fill(PASSWORD);
  await page.getByTestId('auth-submit-button').click();
  await expect(page.getByTestId('auth-user-badge')).toBeVisible();
}

/** A browser of its own with a new account, signed in without the window. */
async function newUser(browser: Browser, label: string) {
  const context = await browser.newContext();
  const res = await context.request.post('/api/v1/auth/register', {
    data: { name: label, email: `${label}-${Date.now()}@veritas.test`, password: PASSWORD },
  });
  expect(res.status()).toBe(201);
  return { context, id: (await res.json()).user.id as string };
}

const card = (page: Page, name: string) => page.getByTestId('document-card').filter({ hasText: name });

test('every route keeps a private document from other users and guests', async ({ browser }) => {
  const owner = await newUser(browser, 'owner');
  const stranger = await newUser(browser, 'stranger');
  const guest = await browser.newContext();
  const token = `axolotl${Date.now()}`;
  const upload = async (request: APIRequestContext) => {
    const res = await request.post('/api/v1/documents/upload-batch', {
      multipart: { files: { name: `${token}.md`, mimeType: 'text/markdown', buffer: Buffer.from(`The ${token} pays in silver.`) } },
    });
    return (await res.json()).results[0] as { status: string; document: { id: string; isPrivate: boolean } };
  };
  const search = async (request: APIRequestContext, documentIds: string[] | null) => {
    const res = await request.post('/api/v1/hybridsearch', { data: { query: `${token} silver`, documentIds } });
    return ((await res.json()).candidates as Array<{ chunk: { documentId: string } }>).map((c) => c.chunk.documentId);
  };

  const { document } = await upload(owner.context.request);
  const { id } = document;
  expect(document.isPrivate).toBe(true);
  try {
    const opened = await owner.context.request.get(`/api/v1/documents/${id}`);
    expect(opened.status()).toBe(200);
    expect(opened.headers()['cache-control']).toContain('no-store');
    expect(await opened.text()).not.toContain(owner.id);
    expect(await search(owner.context.request, null)).toContain(id);

    const claimed = await browser.newContext({ extraHTTPHeaders: { 'X-Veritas-User': owner.id } });
    for (const { request } of [stranger.context, guest, claimed]) {
      for (const route of ['', '/chunks', '/coordinates', '/coordinates?pageNumber=1'])
        expect((await request.get(`/api/v1/documents/${id}${route}`)).status(), route).toBe(404);
      expect((await request.post(`/api/v1/documents/${id}/reparse`)).status()).toBe(404);
      expect((await request.delete(`/api/v1/documents/${id}`)).status()).toBe(404);
      for (const list of ['documents', 'documents/summary'])
        expect(await (await request.get(`/api/v1/${list}`)).text()).not.toContain(id);
      expect(await search(request, null)).not.toContain(id);
      expect(await search(request, [id])).toEqual([]);
    }

    const copy = await upload(stranger.context.request);
    expect(copy.status).toBe('indexed');
    expect(copy.document.id).not.toBe(id);
    expect((await upload(owner.context.request)).status).toBe('duplicate');
    expect((await stranger.context.request.delete(`/api/v1/documents/${copy.document.id}`)).status()).toBe(200);
  } finally {
    expect((await owner.context.request.delete(`/api/v1/documents/${id}`)).status()).toBe(200);
  }
});

test('a reader sees who a document is for, and signing out takes the private ones away', async ({ page }) => {
  const stamp = Date.now();
  const email = `reader-${stamp}@veritas.test`;
  await answerWith(page, 'In silver [1].');
  const sharedId = await uploadNote(page, `shared-${stamp}.md`, `A shared note ${stamp} about copper.`);
  let privateId = '';
  try {
    await page.goto('/#library');
    await expect(page.getByTestId('upload-audience')).toHaveText('Everyone who uses this site will see the files you upload.');
    await signIn(page, email, true);
    await expect(page.getByTestId('upload-audience')).toHaveText('Only you will see the files you upload.');

    const name = `secret-${stamp}.md`;
    await page.getByTestId('upload-input').setInputFiles({
      name,
      mimeType: 'text/markdown',
      buffer: Buffer.from(`The private ledger ${stamp} pays in silver.`),
    });
    await expect(card(page, name).getByTestId('document-private')).toHaveText('Only you');
    await expect(card(page, `shared-${stamp}.md`).getByTestId('document-private')).toHaveCount(0);

    await page.goto('/');
    await ask(page, `private ledger ${stamp}`);
    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'done');
    await expect(page.getByTestId('canvas-document-name')).toHaveText(name);

    await page.goto('/#library');
    await card(page, name).getByRole('link').click();
    await expect(page.getByTestId('canvas-document-name')).toHaveText(name);
    const address = page.url();
    privateId = address.match(/#document\/([\w-]+)/)![1];

    // Signing out with the document open, then Back
    await page.getByTestId('auth-logout-button').click();
    await expect(page.getByTestId('auth-open-button')).toBeVisible();
    await page.goto(address);
    await expect(page.getByTestId('canvas-empty')).toHaveText('This document is no longer in the library.');
    await expect(page.locator('body')).not.toContainText('pays in silver');
    await page.goto('/#library');
    await expect(card(page, `shared-${stamp}.md`)).toHaveCount(1);
    await expect(card(page, name)).toHaveCount(0);

    // The owner signs in on the document's address, and it opens without a reload
    await page.goto(address);
    await expect(page.getByTestId('canvas-empty')).toBeVisible();
    await signIn(page, email);
    await expect(page.getByTestId('canvas-document-name')).toHaveText(name);
    await expect(page.locator('[data-chunk-id]').first()).toContainText('pays in silver');
  } finally {
    await page.request.delete(`/api/v1/documents/${sharedId}`);
    if (privateId) expect((await page.request.delete(`/api/v1/documents/${privateId}`)).status()).toBe(200);
  }
});

test('the label and the note fit a phone in every language', async ({ browser }) => {
  const owner = await newUser(browser, 'phone');
  const page = await owner.context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await uploadNote(page, `phone-${Date.now()}.md`, `A private phone note ${Date.now()}.`);
  try {
    await page.goto('/#library');
    for (const [language, label, note] of [
      ['en', 'Only you', 'Only you will see'],
      ['az', 'Yalnız siz', 'yalnız siz görəcəksiniz'],
      ['ru', 'Только вы', 'увидите только вы'],
    ]) {
      await page.getByTestId('language-select').selectOption(language);
      const tag = page.getByTestId('document-private').first();
      await expect(tag).toHaveText(label);
      await expect(page.getByTestId('upload-audience')).toContainText(note);
      const cut = await tag.evaluate((el) => {
        const cover = el.closest('a')!;
        return cover.scrollHeight > cover.clientHeight || cover.scrollWidth > cover.clientWidth;
      });
      expect(cut).toBe(false);
      expect(await fitsScreen(page)).toBe(true);
    }
  } finally {
    await page.request.delete(`/api/v1/documents/${id}`);
  }
});

test('a private file is not uploaded as a shared one after the session has ended', async ({ page }) => {
  const stamp = Date.now();
  const name = `ended-${stamp}.md`;
  const file = { name, mimeType: 'text/markdown', buffer: Buffer.from(`The ended session ${stamp} pays in silver.`) };
  await page.goto('/#library');
  await signIn(page, `ended-${stamp}@veritas.test`, true);
  await expect(page.getByTestId('upload-audience')).toContainText('Only you');

  await page.context().clearCookies();
  await page.getByTestId('upload-input').setInputFiles(file);
  await expect(page.getByTestId('upload-report')).toContainText('nothing was uploaded');
  await expect(page.getByTestId('upload-audience')).toContainText('Everyone who uses this site');
  await expect(page.getByTestId('auth-open-button')).toBeVisible();
  expect(await (await page.request.get('/api/v1/documents/summary')).text()).not.toContain(name);
});

test('guessing passwords is stopped after twenty tries a minute', async ({ playwright, baseURL }) => {
  // An address of its own, so the other tests can still sign in
  const request = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { 'X-Forwarded-For': `203.0.113.${Date.now() % 250}` } });
  const tryOnce = async () =>
    (await request.post('/api/v1/auth/login', { data: { email: 'nobody@veritas.test', password: 'wrong-password' } })).status();
  for (let i = 0; i < 20; i++) expect(await tryOnce()).toBe(401);
  expect(await tryOnce()).toBe(429);
});
