import { test, expect } from '@playwright/test';

test.describe('API protection', () => {
  test('refuses a write sent from another site', async ({ request }) => {
    const res = await request.post('/api/v1/hybridsearch', {
      headers: { Origin: 'https://evil.example' },
      data: { query: 'memory' },
    });
    expect(res.status()).toBe(403);
  });

  test('does not let a document id reach another upstream path', async ({ request }) => {
    for (const id of ['..%2F..%2F..%2Fhealth', '..%2Fdocuments%2Fsummary']) {
      const res = await request.get(`/api/v1/documents/${id}`);
      expect(res.status()).toBe(400);
    }
  });

  test('answers 404 for a document that does not exist', async ({ request }) => {
    const res = await request.get('/api/v1/documents/00000000-0000-4000-8000-000000000000');
    expect(res.status()).toBe(404);
  });

  test('refuses an oversized search query', async ({ request }) => {
    const res = await request.post('/api/v1/hybridsearch', { data: { query: 'a '.repeat(2000) } });
    expect(res.status()).toBe(400);
    expect((await res.json()).code).toBe('QUERY_TOO_LONG');
  });

  test('keeps server paths out of responses', async ({ request }) => {
    const upload = await request.post('/api/v1/documents/upload-batch', {
      multipart: { files: { name: 'paths.md', mimeType: 'text/markdown', buffer: Buffer.from(`Path check ${Date.now()}.`) } },
    });
    const id = (await upload.json()).results[0].document.id as string;
    try {
      for (const url of ['/api/v1/documents', '/api/v1/documents/summary', `/api/v1/documents/${id}`])
        expect(await (await request.get(url)).text()).not.toMatch(/[A-Z]:\\\\|\/(?:tmp|home|app)\//);
      expect(await upload.text()).not.toMatch(/[A-Z]:\\\\|\/(?:tmp|home|app)\//);
    } finally {
      await request.delete(`/api/v1/documents/${id}`);
    }
  });

  test('accepts a file larger than ten megabytes whole', async ({ request }) => {
    const buffer = Buffer.from(`Large ${Date.now()}.\n\n${'\n'.repeat(12 * 1024 * 1024)}Last words.`);
    const upload = await request.post('/api/v1/documents/upload-batch', {
      multipart: { files: { name: 'large.txt', mimeType: 'text/plain', buffer } },
    });
    const document = (await upload.json()).results[0].document;
    await request.delete(`/api/v1/documents/${document.id}`);
    expect(document.fileSizeBytes).toBe(buffer.length);
  });

  test('sends a content security policy that the app itself satisfies', async ({ page }) => {
    const violations: string[] = [];
    page.on('console', (message) => {
      if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
    });
    const res = await page.goto('/');
    const policy = res!.headers()['content-security-policy'] ?? '';
    for (const rule of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'"])
      expect(policy).toContain(rule);
    await expect(page.locator('body')).toHaveCSS('font-family', /^"IBM Plex Sans"/);
    await page.waitForLoadState('networkidle');
    expect(violations).toEqual([]);
  });

  test('does not publish the API documentation in production', async ({ request }) => {
    expect((await request.get('/swagger/v1/swagger.json')).status()).toBe(404);
  });
});
