import { expect, test } from '@playwright/test';
import { scanPage } from '../scripts/lib/scanned-pages';

test('a scanned page is read and its text can be found', async ({ browser, request, page }) => {
  test.setTimeout(120_000);
  const scan = await scanPage(browser, 'en', 1, 'clean');
  const name = `scan-${Date.now()}.pdf`;
  const upload = await request.post('/api/v1/documents/upload-batch', {
    multipart: { files: { name, mimeType: 'application/pdf', buffer: scan.pdf } },
    timeout: 100_000,
  });
  const { results } = await upload.json();
  const { status, document } = results[0];
  try {
    // Poppler and Tesseract are part of the Docker package and optional elsewhere.
    test.skip(status === 'ocr_required', 'The OCR tools are not installed on this server');
    expect(status).toBe('indexed');

    const search = await request.post('/api/v1/hybridsearch', {
      data: { query: 'page-locked host buffers', topK: 10, documentIds: [document.id] },
    });
    const { candidates } = await search.json();
    expect(candidates[0].chunk.content).toContain('Page-locked host buffers');

    await page.goto('/');
    await expect(page.getByText(name).first()).toBeVisible();
  } finally {
    await request.delete(`/api/v1/documents/${document.id}`);
  }
});
