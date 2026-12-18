import { expect, test } from '@playwright/test';
import { openDetails } from './helpers';

const NOTICES = {
  en: ['New passages are still being indexed by meaning', 'Embedding model offline: searching by words only'],
  az: ['Yeni abzaslar hələ mənaya görə indekslənir', 'Embedding modeli cavab vermir: yalnız sözlərə görə axtarılır'],
  ru: ['Новые фрагменты ещё индексируются по смыслу', 'Модель эмбеддингов недоступна: поиск только по словам'],
};

test('the workspace says when a search could not use the meaning of every passage', async ({ page }) => {
  let status = 'ready';
  await page.route('**/api/v1/answer', (route) => route.fulfill({ status: 503, json: { code: 'MODEL_UNAVAILABLE' } }));
  await page.route('**/api/v1/hybridsearch', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), semanticStatus: status } });
  });
  await page.goto('/');

  const search = async (next: string) => {
    status = next;
    await page.getByTestId('research-query-input').fill(`pinned memory ${next}`);
    await page.getByTestId('run-query-button').click();
    await expect(page.getByTestId('active-query-heading')).toHaveText(`pinned memory ${next}`);
  };

  await search('ready');
  await openDetails(page);
  await expect(page.getByTestId('search-engine-badge')).toBeVisible();
  await expect(page.getByTestId('semantic-status')).toHaveCount(0);

  for (const [language, [indexing, unavailable]] of Object.entries(NOTICES)) {
    await page.evaluate((lang) => localStorage.setItem('veritas.lang', lang), language);
    await page.reload();
    await search('indexing');
    await expect(page.getByTestId('semantic-status')).toHaveText(indexing);
    await search('unavailable');
    await expect(page.getByTestId('semantic-status')).toHaveText(unavailable);
  }
});

test('a search names its engine and the state of its vectors', async ({ request }) => {
  const res = await request.post('/api/v1/hybridsearch', { data: { query: 'pinned memory' } });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(['ready', 'indexing', 'unavailable']).toContain(body.semanticStatus);
  expect(body.engine).toMatch(/\(.+\)$/);
});
