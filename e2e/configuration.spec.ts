import { expect, test, type Page } from '@playwright/test';
import { openDetails } from './helpers';

const openConfiguration = (page: Page) => page.getByRole('link', { name: 'Configuration' }).click();
const openHome = (page: Page) => page.getByRole('link', { name: 'Home' }).click();

const STATUS = {
  engine: 'node',
  database: false,
  embedding: { model: 'bge-m3', state: 'ready', pending: 0 },
  passwordProtected: false,
};

test('search settings reach the next search, its details and the next visit', async ({ page }) => {
  await page.route('**/api/v1/answer', (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto('/');
  await openConfiguration(page);

  await page.getByTestId('config-dense-weight').fill('30');
  await page.getByTestId('config-rrf-k').fill('25');
  await page.getByTestId('config-top-k').selectOption('20');
  await page.getByTestId('config-reranker').selectOption('off');

  await openHome(page);
  const sent = page.waitForRequest((req) => req.url().includes('/api/v1/hybridsearch') && req.method() === 'POST');
  const answered = page.waitForResponse((res) => res.url().includes('/api/v1/hybridsearch'));
  await page.getByTestId('research-query-input').fill('pinned memory');
  await page.getByTestId('run-query-button').click();
  expect((await sent).postDataJSON()).toMatchObject({ denseWeight: 30, topK: 20, rrfK: 25, enableRerank: false });
  expect(await (await answered).json()).toMatchObject({ rrfK: 25, topK: 20, reranked: false });

  await openDetails(page);
  await expect(page.getByTestId('hybrid-balance-slider')).toHaveValue('30');
  await expect(page.getByTestId('topk-select')).toHaveValue('20');
  await expect(page.getByTestId('reranker-select')).toHaveValue('off');

  await openHome(page);
  await page.reload();
  await openConfiguration(page);
  await expect(page.getByTestId('config-dense-weight-value')).toHaveText('30%');
  await expect(page.getByTestId('config-rrf-k')).toHaveValue('25');

  await page.getByTestId('config-reset').click();
  await expect(page.getByTestId('config-dense-weight-value')).toHaveText('65%');
  await expect(page.getByTestId('config-rrf-k')).toHaveValue('60');
  await expect(page.getByTestId('config-top-k')).toHaveValue('40');
  await expect(page.getByTestId('config-reranker')).toHaveValue('on');
});

test('a k outside the range is not applied', async ({ page }) => {
  await page.goto('/');
  await openConfiguration(page);
  await page.getByTestId('config-rrf-k').fill('5');
  await page.getByTestId('config-rrf-k').blur();
  await expect(page.getByTestId('config-rrf-k')).toHaveValue('60');
});

test('the answer model is chosen from what the server offers and stays chosen', async ({ page }) => {
  await page.route('**/api/v1/answer', (route) =>
    route.fulfill({ json: { available: true, model: 'small', models: ['small', 'large'] } })
  );
  await page.goto('/');
  await openConfiguration(page);
  await expect(page.getByTestId('config-answer-model')).toHaveValue('small');
  await page.getByTestId('config-answer-model').selectOption('large');

  await page.reload();
  await openConfiguration(page);
  await expect(page.getByTestId('config-answer-model')).toHaveValue('large');
});

test('the screen explains each state of the embedding model', async ({ page }) => {
  let embedding = { ...STATUS.embedding };
  await page.route('**/api/v1/system', (route) => route.fulfill({ json: { ...STATUS, embedding } }));
  await page.goto('/');

  const cases: Array<[typeof embedding, RegExp]> = [
    [{ model: 'bge-m3', state: 'ready', pending: 0 }, /by meaning/],
    [{ model: 'bge-m3', state: 'indexing', pending: 12 }, /^12 passages/],
    [{ model: 'bge-m3', state: 'missing', pending: 0 }, /ollama pull bge-m3/],
    [{ model: 'bge-m3', state: 'offline', pending: 0 }, /words only/],
    [{ model: 'bge-m3', state: 'mismatch', pending: 0 }, /different models/],
    [{ model: 'deterministic-fnv1a-1536d', state: 'builtin', pending: 0 }, /match words, not meaning/],
  ];
  for (const [next, text] of cases) {
    embedding = next;
    await openHome(page);
    await openConfiguration(page);
    await expect(page.getByTestId('config-embedding-model')).toHaveText(next.model);
    await expect(page.getByTestId('config-embedding-state')).toHaveText(text);
  }
});

test('an unreadable server status is said, not hidden', async ({ page }) => {
  await page.route('**/api/v1/system', (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto('/');
  await openConfiguration(page);
  await expect(page.getByText('The server status could not be read.').first()).toBeVisible();
});

test('the server status gives away no address, key or password', async ({ page, request }) => {
  const res = await request.get('/api/v1/system');
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(Object.keys(body).sort()).toEqual(['database', 'embedding', 'engine', 'passwordProtected']);
  expect(JSON.stringify(body)).not.toMatch(/:\/\/|password":"|localhost/);

  await page.goto('/');
  await openConfiguration(page);
  await expect(page.getByTestId('config-engine')).toHaveText(body.engine === 'dotnet' ? '.NET 9' : /Node\.js/);
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
});

for (const language of ['az', 'ru']) {
  test(`the screen fits a phone in ${language}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript((lang) => localStorage.setItem('veritas.lang', lang), language);
    await page.goto('/');
    await page.getByRole('link', { name: language === 'az' ? 'Ayarlar' : 'Настройки' }).click();
    await expect(page.getByTestId('config-engine')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
