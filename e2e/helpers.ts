import type { Page } from '@playwright/test';

/** The settings and scores of a search are folded away under its answer. */
export async function openDetails(page: Page) {
  const toggle = page.getByTestId('retrieval-trace-toggle');
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
}

export async function ask(page: Page, question: string) {
  await page.getByTestId('research-query-input').fill(question);
  await page.getByTestId('run-query-button').click();
}

/** Uploads one note straight to the API and returns its id. */
export async function uploadNote(page: Page, name: string, text: string): Promise<string> {
  const res = await page.request.post('/api/v1/documents/upload-batch', {
    multipart: { files: { name, mimeType: 'text/markdown', buffer: Buffer.from(text) } },
  });
  return (await res.json()).results[0].document.id;
}

/** Answers every question with the same text, so a test does not wait for a model. */
export const answerWith = (page: Page, body: string) =>
  page.route('**/api/v1/answer', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ contentType: 'text/plain', body }) : route.continue()
  );

export const fitsScreen = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
