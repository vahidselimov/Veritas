import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import type { RetrievalEvalReport } from '../src/types/retrieval-eval';

test.describe('VERITAS // CORPUS — Swiss Grid Research Workspace E2E', () => {
  // The search and answer tests need passages to find, also on a new installation with an empty corpus
  let notesId: string;
  test.beforeAll(async ({ request }) => {
    const notes = [
      'A memory buffer is reserved once and reused, so allocation does not repeat for every request.',
      'The cache keeps recent pages in memory and drops the oldest page when the buffer is full.',
      'Buffer allocation fails early when free memory falls under the limit set for the cache.',
    ];
    const res = await request.post('/api/v1/documents/upload-batch', {
      multipart: {
        files: {
          name: `buffers-${Date.now()}.md`,
          mimeType: 'text/markdown',
          buffer: Buffer.from(`# Buffers ${Date.now()}\n\n${notes.join('\n\n')}\n`),
        },
      },
    });
    notesId = (await res.json()).results[0].document.id;
  });
  test.afterAll(async ({ request }) => {
    await request.delete(`/api/v1/documents/${notesId}`);
  });

  test('should load workspace with 3-panel layout and system telemetry', async ({ page }) => {
    await page.goto('/');

    // 1. Header Telemetriyasının yoxlanması
    const banner = page.getByRole('banner');
    await expect(banner).toContainText('VERITAS');
    await expect(banner).toContainText('CORPUS');
    await expect(banner).toContainText('Coordinates synced');
    await expect(page.getByTestId('header-chunk-count')).toHaveText(/^[\d,]+$/);
    await expect(page.locator('body')).toHaveCSS('font-family', /^"IBM Plex Sans"/);

    // 2. Sol Sənəd Paneli
    const sidebar = page.getByRole('complementary');
    await expect(sidebar.getByText('Indexed Documents')).toBeVisible();
    await expect(sidebar.getByText(/\.(pdf|md)$/).first()).toBeVisible();
    await expect(sidebar.getByText('Hybrid balance')).toBeVisible();

    // 3. Orta Araşdırma Çat Paneli
    await expect(page.getByText('Active Session')).toBeVisible();
    await expect(page.getByText('Synthesized Response')).toBeVisible();
    await expect(page.getByText('Retrieval Trace')).toBeVisible();

    // 4. Sağ Kağız Evidence Canvas (#F8F7F4)
    await expect(page.getByText('Zero-Copy Asynchronous Pinned Allocations')).toBeVisible();
    await expect(page.getByText('MIT CSAIL Technical Report')).toBeVisible();
  });

  test('should interactively highlight PDF bounding box when citation button is clicked', async ({ page }) => {
    await page.goto('/');

    // Sitat [2] düyməsini tap və kliklə
    const citation2 = page.getByRole('button', { name: '[2]' });
    await expect(citation2).toBeVisible();
    await citation2.click();

    // Citation [2] aktiv stilini və BBox Reticle nişangahını yoxla
    await expect(citation2).toHaveClass(/bg-accent/);
    await expect(page.getByText('[Ref 2]')).toBeVisible();
    await expect(page.getByText('Y: 280.1, X: 48.0, W: 540')).toBeVisible();
  });

  test('should expand and collapse Retrieval & Rerank Trace drawer', async ({ page }) => {
    await page.goto('/');

    const traceHeader = page.getByText('Retrieval Trace');
    await expect(traceHeader).toBeVisible();

    // Trace açılsın
    await traceHeader.click();
    await expect(page.getByText('BM25: 18.4')).toBeVisible();
    await expect(page.getByText('Cosine: 0.941')).toBeVisible();
    await expect(page.getByText('CHUNK #112')).toBeVisible();
  });

  test('should seamlessly switch between WORKSPACE, CORPUS, EVALS, and CONFIG views', async ({ page }) => {
    await page.goto('/');

    // Corpus tabına keçid
    await page.getByRole('button', { name: 'Corpus' }).click();
    await expect(page.getByText('CORPUS MANAGEMENT & CHUNK COORDINATE INSPECTOR')).toBeVisible();
    await expect(page.getByTestId('corpus-total-storage')).toBeVisible();

    // Benchmarks tabına keçid
    await page.getByRole('button', { name: 'Benchmarks' }).click();
    await expect(page.getByText('GROUNDING ACCURACY & RETRIEVAL BENCHMARKS')).toBeVisible();
    await expect(page.getByTestId('eval-recall')).toBeVisible();

    // Configuration tabına keçid
    await page.getByRole('button', { name: 'Configuration' }).click();
    await expect(page.getByText('SYSTEM ENGINE CONFIGURATION & HYPERPARAMETERS')).toBeVisible();
    await expect(page.getByText('HYBRID RETRIEVAL & RRF PARAMETERS')).toBeVisible();

    // Workspace-ə qayıdış
    await page.getByRole('button', { name: 'Workspace' }).click();
    await expect(page.getByText('Indexed Documents')).toBeVisible();
  });

  test('should inspect live chunk offsets, XY-Cut columns, and coordinate cache in Corpus Inspector', async ({ page }) => {
    await page.goto('/');

    // Corpus bölməsinə keçid və BBox + Char Offset inspektorunu açmaq
    await page.getByRole('button', { name: 'Corpus' }).click();
    await expect(page.getByText('XY-Cut').first()).toBeVisible();

    const inspectBtn = page.getByRole('button', { name: 'INSPECT BBOX' }).first();
    await expect(inspectBtn).toBeVisible();
    await inspectBtn.click();

    await expect(page.getByText(/COORDINATE & OFFSET INSPECTOR:/)).toBeVisible();
    await expect(page.getByText(/CACHE: (HIT|MISS)/)).toBeVisible();
    await expect(page.getByText(/CHARS: 0\.\./)).toBeVisible();
  });

  test('should validate multi-document batch ingestion, SHA-256 deduplication, and invalid PDF rejection', async ({ page }) => {
    await page.goto('/');

    const uniqueToken = `e2e-batch-${Date.now()}`;
    const validMd = Buffer.from(`# Batch Test\n\nDeterministic verification content ${uniqueToken} with enough text for indexing.`, 'utf8');
    const fakePdf = Buffer.from('NOT A REAL PDF BINARY HEADER', 'utf8');

    const batchResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/documents/upload-batch') && res.request().method() === 'POST'
    );

    const fileInput = page.getByRole('complementary').locator('input[type="file"]');
    await fileInput.setInputFiles([
      { name: `${uniqueToken}-a.md`, mimeType: 'text/markdown', buffer: validMd },
      { name: `${uniqueToken}-dup.md`, mimeType: 'text/markdown', buffer: validMd },
      { name: `${uniqueToken}-invalid.pdf`, mimeType: 'application/pdf', buffer: fakePdf },
    ]);

    const batchRes = await batchResPromise;
    expect(batchRes.status()).toBe(200);
    const body = await batchRes.json();

    expect(body.totalFiles).toBe(3);
    expect(body.indexedCount).toBe(1);
    expect(body.duplicateCount).toBe(1);
    expect(body.rejectedCount).toBe(1);

    await expect(page.getByText(/BATCH \(3\): 1 new • 1 dup • 1 err/)).toBeVisible();

    // Clean up uploaded E2E test document so corpus stays clean
    const createdId = body.results?.[0]?.document?.id;
    if (createdId) {
      await page.request.delete(`/api/v1/documents/${createdId}`);
    }
  });

  test('should support optical reticle corners and zoom mechanics (60%-200% & Reset)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // Toolbar filename must not be squeezed to zero at 1440px
    const docBadge = page.getByTestId('canvas-document-name');
    await expect(docBadge).toBeVisible();
    const badgeBox = await docBadge.boundingBox();
    expect(badgeBox?.width ?? 0).toBeGreaterThan(40);

    // 4-corner Swiss optical reticle must appear on locked citation
    await expect(page.getByTestId('optical-reticle')).toBeVisible();

    const resetBtn = page.getByRole('button', { name: 'Reset zoom' });
    await expect(resetBtn).toHaveText('100%');

    const zoomIn = page.getByRole('button', { name: 'Zoom in' });
    const zoomOut = page.getByRole('button', { name: 'Zoom out' });

    await zoomIn.click();
    await zoomIn.click();
    await expect(resetBtn).toHaveText('120%');

    await resetBtn.click();
    await expect(resetBtn).toHaveText('100%');

    await zoomOut.click();
    await zoomOut.click();
    await expect(resetBtn).toHaveText('80%');

    await resetBtn.click();
    await expect(resetBtn).toHaveText('100%');
  });

  test('should adapt workspace cleanly for mobile viewports (390x844) without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    const hasNoHorizontalOverflow = async () =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

    expect(await hasNoHorizontalOverflow()).toBe(true);

    // Mobile switcher bar is visible and Chat is default
    await expect(page.getByTestId('mobile-pane-chat')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Synthesized Response')).toBeVisible();

    // Switch to Sources tab on mobile
    await page.getByTestId('mobile-pane-sources').click();
    await expect(page.getByText('Indexed Documents')).toBeVisible();
    expect(await hasNoHorizontalOverflow()).toBe(true);

    // Switch back to Chat and click citation [2] -> should auto-switch to Paper + show optical reticle
    await page.getByTestId('mobile-pane-chat').click();
    await page.getByRole('button', { name: '[2]' }).click();
    await expect(page.getByTestId('mobile-pane-canvas')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('optical-reticle')).toBeVisible();
    await expect(page.getByText('[Ref 2]')).toBeVisible();
    expect(await hasNoHorizontalOverflow()).toBe(true);

    // Verify Corpus, Benchmarks, Configuration tabs also avoid viewport overflow on mobile
    for (const tabName of ['Corpus', 'Benchmarks', 'Configuration']) {
      await page.getByRole('button', { name: tabName }).click();
      expect(await hasNoHorizontalOverflow()).toBe(true);
    }
  });

  test('should support tablet viewport (768x1024) split view and Sources slide-over drawer', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/');

    // Chat and Paper panes sit side-by-side on tablet
    await expect(page.getByText('Synthesized Response')).toBeVisible();
    await expect(page.getByText('Zero-Copy Asynchronous Pinned Allocations')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Slide-over Sources drawer opens & closes cleanly (280px drawer width, not full 768px)
    await page.getByTestId('tablet-sources-toggle').click();
    await expect(page.getByText('Indexed Documents')).toBeVisible();
    const drawerBox = await page.getByRole('complementary').boundingBox();
    expect(drawerBox?.width ?? 0).toBeGreaterThan(200);
    expect(drawerBox?.width ?? 0).toBeLessThanOrEqual(300);
    await page.getByRole('button', { name: 'Close sources drawer' }).click();
  });

  test('should normalize rotated CropBox PDFs, isolate headers/footers, and classify structural blocks', async ({ page }) => {
    const token = `spatial-${Date.now()}`;
    const p1Stream = [
      'BT',
      `/F1 1 Tf 0 18 -18 0 125 140 Tm (2. Hardware DMA Architecture ${token}) Tj`,
      '0 11 -11 0 210 140 Tm (Gamma(t) = sum(Bk) (4.2)) Tj',
      '0 11 -11 0 270 140 Tm (- Zero copy host ring pool) Tj',
      '0 10 -10 0 582 140 Tm (Page 1 of 2) Tj',
      'ET',
    ].join('\n');

    const p2Stream = [
      'BT',
      '/F1 11 Tf 60 680 Td (Node-01) Tj',
      '1 0 0 1 200 680 Tm (62.8) Tj',
      '1 0 0 1 340 680 Tm (PASS) Tj',
      '1 0 0 1 60 620 Tm (Deterministic sub-pixel bounding boxes map rotated coordinates onto unit square.) Tj',
      '/F1 10 Tf 1 0 0 1 60 22 Tm (Page 2 of 2) Tj',
      'ET',
    ].join('\n');

    const buildPdf = (): Buffer => {
      const objects = [
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /CropBox [50 60 600 800] /Rotate 90 /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
        '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
        `5 0 obj << /Length ${Buffer.byteLength(p1Stream, 'utf8')} >> stream\n${p1Stream}\nendstream endobj`,
        '6 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 7 0 R >> endobj',
        `7 0 obj << /Length ${Buffer.byteLength(p2Stream, 'utf8')} >> stream\n${p2Stream}\nendstream endobj`,
      ];

      let out = '%PDF-1.4\n';
      const offsets: number[] = [0];
      for (const obj of objects) {
        offsets.push(Buffer.byteLength(out, 'utf8'));
        out += obj + '\n';
      }
      const xrefOffset = Buffer.byteLength(out, 'utf8');
      out += `xref\n0 ${objects.length + 1}\n`;
      out += '0000000000 65535 f \n';
      for (let i = 1; i < offsets.length; i++) {
        out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
      }
      out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
      return Buffer.from(out, 'utf8');
    };

    await page.goto('/');

    const uploadResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/documents/upload-batch') && res.request().method() === 'POST'
    );

    const fileName = `${token}-rotated.pdf`;
    await page.getByRole('complementary').locator('input[type="file"]').setInputFiles({
      name: fileName,
      mimeType: 'application/pdf',
      buffer: buildPdf(),
    });

    const uploadRes = await uploadResPromise;
    expect(uploadRes.status()).toBe(200);
    const batchBody = await uploadRes.json();
    expect(batchBody.indexedCount).toBe(1);
    const docId: string = batchBody.results?.[0]?.document?.id;
    expect(docId).toBeTruthy();

    // Assert coordinate normalization & structural classification directly via API contract
    const coordRes = await page.request.get(`/api/v1/documents/${docId}/coordinates`);
    expect(coordRes.ok()).toBe(true);
    const coordData = await coordRes.json();
    expect(coordData.boundsVerified).toBe(true);
    expect(coordData.chunks.length).toBeGreaterThanOrEqual(4);

    for (const chunk of coordData.chunks) {
      expect(chunk.bbox.x).toBeGreaterThanOrEqual(0);
      expect(chunk.bbox.y).toBeGreaterThanOrEqual(0);
      expect(chunk.bbox.x + chunk.bbox.w).toBeLessThanOrEqual(1.0005);
      expect(chunk.bbox.y + chunk.bbox.h).toBeLessThanOrEqual(1.0005);
    }

    const blockTypes = new Set<string>(coordData.chunks.map((c: { blockType: string }) => c.blockType));
    expect(blockTypes.has('heading')).toBe(true);
    expect(blockTypes.has('equation')).toBe(true);
    expect(blockTypes.has('table')).toBe(true);
    expect(blockTypes.has('header_footer')).toBe(true);

    // Rotated CropBox heading should project into the top band of Page 1 (y < 0.28)
    const headingChunk = coordData.chunks.find((c: { blockType: string }) => c.blockType === 'heading');
    expect(headingChunk?.bbox.y).toBeLessThan(0.28);

    // Verify Corpus Inspector shows BOUNDS: 0..1 VERIFIED badge and structural chips
    await page.getByRole('button', { name: 'Corpus' }).click();
    const targetRow = page.locator('tr', { hasText: fileName });
    await expect(targetRow).toBeVisible();
    await targetRow.getByRole('button', { name: 'INSPECT BBOX' }).click();

    await expect(page.getByText('BOUNDS: 0..1 VERIFIED')).toBeVisible();

    if (docId) {
      await page.request.delete(`/api/v1/documents/${docId}`);
    }
  });

  test('should peel spanning headings, protect multi-column benchmark tables, and highlight word spans', async ({ page }) => {
    const token = `e2e-w2d2-${Date.now()}`;

    const escapePdfText = (s: string) =>
      s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

    // Build a PDF stream emitting individual word operators at precise X/Y positions
    // so both PdfPig and pdfjs-dist measure identical word-level bounding boxes.
    const emitLineWords = (
      words: Array<{ text: string; x: number }>,
      y: number,
      fontSize: number
    ) =>
      words
        .map(
          (w) =>
            `BT /F1 ${fontSize} Tf 1 0 0 1 ${w.x} ${y} Tm (${escapePdfText(w.text)}) Tj ET`
        )
        .join('\n');

    const estimateWordWidth = (word: string, fontSize: number) => {
      let total = 0;
      for (const ch of word) {
        if ('il.,:;|!'.includes(ch)) total += fontSize * 0.34;
        else if ('MW'.includes(ch)) total += fontSize * 0.88;
        else if (ch >= 'A' && ch <= 'Z') total += fontSize * 0.72;
        else if (ch >= '0' && ch <= '9') total += fontSize * 0.58;
        else total += fontSize * 0.54;
      }
      return total;
    };

    const emitSentence = (sentence: string, startX: number, y: number, fontSize: number) => {
      let x = startX;
      const placed = sentence.split(' ').map((word) => {
        const entry = { text: word, x: Math.round(x) };
        x += estimateWordWidth(word, fontSize) + fontSize * 0.45;
        return entry;
      });
      return emitLineWords(placed, y, fontSize);
    };

    const contentStream = [
      // Band 1: Full-width heading spanning across the center gutter (x ~ 130..470)
      emitSentence(`VERITAS ${token} Layout`, 130, 765, 14),
      // Band 2: Left column prose (x ~ 48..225) & Right column prose (x ~ 335..520)
      emitSentence('Left column establishes reading.', 48, 705, 9),
      emitSentence('Deterministic bounds keep left.', 48, 687, 9),
      emitSentence('Each subpixel token stays bounded.', 48, 669, 9),
      emitSentence('Right column tracks char offsets.', 335, 705, 9),
      emitSentence('Gutter detection splits columns.', 335, 687, 9),
      emitSentence('Citations lock amber spans.', 335, 669, 9),
      // Band 3: Full-width Table caption + 3-column aligned benchmark table
      emitSentence('Table 1: Dual Engine Spatial Benchmark Summary', 48, 615, 9),
      emitLineWords(
        [
          { text: 'Engine', x: 52 },
          { text: 'Latency', x: 255 },
          { text: 'Status', x: 435 },
        ],
        588,
        9
      ),
      emitLineWords(
        [
          { text: 'PdfPig', x: 52 },
          { text: '4.2ms', x: 255 },
          { text: 'PASS', x: 435 },
        ],
        570,
        9
      ),
      emitLineWords(
        [
          { text: 'PdfJs', x: 52 },
          { text: '5.8ms', x: 255 },
          { text: 'PASS', x: 435 },
        ],
        552,
        9
      ),
    ].join('\n');

    const buildMixedPdf = () => {
      const objects = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj',
        `4 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'utf8')} >>\nstream\n${contentStream}\nendstream\nendobj`,
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
      ];
      let out = '%PDF-1.4\n';
      const offsets: number[] = [0];
      for (const obj of objects) {
        offsets.push(Buffer.byteLength(out, 'utf8'));
        out += obj + '\n';
      }
      const xrefOffset = Buffer.byteLength(out, 'utf8');
      out += `xref\n0 ${objects.length + 1}\n`;
      out += '0000000000 65535 f \n';
      for (let i = 1; i < offsets.length; i++) {
        out += `${String(offsets[i]).padStart(10, '0')} 0000 n \n`;
      }
      out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
      return Buffer.from(out, 'utf8');
    };

    await page.goto('/');

    const uploadResPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/documents/upload-batch') && res.request().method() === 'POST'
    );

    const fileName = `${token}-mixed.pdf`;
    await page.getByRole('complementary').locator('input[type="file"]').setInputFiles({
      name: fileName,
      mimeType: 'application/pdf',
      buffer: buildMixedPdf(),
    });

    const uploadRes = await uploadResPromise;
    expect(uploadRes.status()).toBe(200);
    const batchBody = await uploadRes.json();
    expect(batchBody.indexedCount).toBe(1);
    const docId: string = batchBody.results?.[0]?.document?.id;
    expect(docId).toBeTruthy();

    // Verify mixed-layout XY-Cut invariants & sub-line SpanBoundingBoxes via API
    const coordRes = await page.request.get(`/api/v1/documents/${docId}/coordinates`);
    expect(coordRes.ok()).toBe(true);
    const coordData = await coordRes.json();
    expect(coordData.boundsVerified).toBe(true);
    expect(coordData.columnCount).toBeGreaterThanOrEqual(2);
    expect(coordData.totalSpans).toBeGreaterThan(20);

    type SpanShape = { x: number; y: number; w: number; h: number; charStart: number; charEnd: number };
    type ChunkShape = {
      readingOrder: number;
      columnIndex: number;
      charStartIndex: number;
      charEndIndex: number;
      blockType: string;
      content: string;
      bbox: { x: number; y: number; w: number; h: number };
      lineBboxes: Array<{ x: number; y: number; w: number; h: number; charStart: number; charEnd: number; spans?: SpanShape[] }>;
    };

    const chunks = coordData.chunks as ChunkShape[];
    const headingChunk = chunks.find((c) => c.content.includes('VERITAS'));
    const leftChunk = chunks.find((c) => c.content.includes('subpixel'));
    const rightChunk = chunks.find((c) => c.content.includes('offsets'));
    const captionChunk = chunks.find((c) => c.blockType === 'caption');
    const tableChunk = chunks.find((c) => c.blockType === 'table' && c.content.includes('4.2ms'));

    expect(headingChunk?.blockType).toBe('heading');
    expect(leftChunk).toBeTruthy();
    expect(rightChunk).toBeTruthy();
    expect(captionChunk).toBeTruthy();
    expect(tableChunk).toBeTruthy();

    // Spanning heading precedes left column, which precedes right column, then caption & table
    expect(headingChunk!.readingOrder).toBeLessThan(leftChunk!.readingOrder);
    expect(leftChunk!.readingOrder).toBeLessThan(rightChunk!.readingOrder);
    expect(rightChunk!.readingOrder).toBeLessThan(captionChunk!.readingOrder);
    expect(captionChunk!.readingOrder).toBeLessThan(tableChunk!.readingOrder);
    expect(leftChunk!.columnIndex).toBe(0);
    expect(rightChunk!.columnIndex).toBeGreaterThanOrEqual(1);
    expect(leftChunk!.bbox.x).toBeLessThan(rightChunk!.bbox.x);

    // Table row integrity: cells across all 3 columns remain together in table chunk
    expect(tableChunk!.content).toContain('PdfPig');
    expect(tableChunk!.content).toContain('4.2ms');
    expect(tableChunk!.content).toContain('PASS');

    // Every sub-line SpanBoundingBox is bounded [0..1] and slices the exact word token
    let sawSubpixelSpan = false;
    for (const ch of chunks) {
      for (const lb of ch.lineBboxes) {
        expect(lb.spans?.length ?? 0).toBeGreaterThan(0);
        for (const sp of lb.spans || []) {
          expect(sp.x).toBeGreaterThanOrEqual(0);
          expect(sp.y).toBeGreaterThanOrEqual(0);
          expect(sp.x + sp.w).toBeLessThanOrEqual(1.0005);
          expect(sp.y + sp.h).toBeLessThanOrEqual(1.0005);
          const sliced = ch.content.slice(
            sp.charStart - ch.charStartIndex,
            sp.charEnd - ch.charStartIndex
          );
          expect(sliced.length).toBe(sp.charEnd - sp.charStart);
          if (sliced.toLowerCase() === 'subpixel') {
            sawSubpixelSpan = true;
          }
        }
      }
    }
    expect(sawSubpixelSpan).toBe(true);

    // Inspect in UI: Flow multi-column layout + sub-line span finder + Spatial BBox span overlay
    await page.getByRole('button', { name: 'Corpus' }).click();
    const targetRow = page.locator('tr', { hasText: fileName });
    await expect(targetRow).toBeVisible();
    await targetRow.getByRole('button', { name: 'INSPECT BBOX' }).click();
    await expect(page.getByText(/SPANS:\s*\d+/)).toBeVisible();

    await page.getByRole('button', { name: 'OPEN CANVAS' }).click();
    await expect(page.getByTestId('canvas-document-name')).toHaveText(fileName);
    await expect(page.getByTestId('multi-column-flow-band')).toBeVisible();

    const spanInput = page.getByTestId('span-filter-input');
    await spanInput.fill('subpixel');
    await expect(page.getByTestId('span-match-count')).toContainText('1 span hit');
    await expect(page.getByTestId('flow-span-highlight').first()).toHaveText(/subpixel/i);

    await page.getByRole('button', { name: /Spatial/ }).click();
    await expect(page.getByTestId('spatial-span-highlight')).toHaveCount(1);

    await page.request.delete(`/api/v1/documents/${docId}`);
  });

  test('should expose landscape page metrics, canonicalize ligatures, attach sub/superscripts, filter spatial blocks, and export JSON', async ({ page }) => {
    const token = `d4-${Date.now()}`;
    const cs = [
      'BT /F1 14 Tf 0 1 -1 0 90 90 Tm (1. Landscape Formula Matrix) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 90 Tm (E) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 106 Tm (=) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 120 Tm (x) Tj ET',
      'BT /F1 7 Tf 0 1 -1 0 155 129 Tm (2) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 140 Tm (+) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 154 Tm (B) Tj ET',
      'BT /F1 7 Tf 0 1 -1 0 163 164 Tm (k) Tj ET',
      'BT /F1 11 Tf 0 1 -1 0 225 90 Tm <816E64> Tj ET',
      'BT /F1 11 Tf 0 1 -1 0 225 130 Tm <8D7578> Tj ET',
      'BT /F1 11 Tf 0 1 -1 0 225 170 Tm <636FAD6F7264696E617465> Tj ET',
    ].join('\n');

    const cmap = [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /Adobe-Identity-UCS def',
      '/CMapType 2 def',
      '1 begincodespacerange',
      '<00> <FF>',
      'endcodespacerange',
      '5 beginbfchar',
      '<81> <FB01>',
      '<8D> <FB02>',
      '<8F> <FB03>',
      '<AD> <00AD>',
      '<A0> <00A0>',
      'endbfchar',
      '1 beginbfrange',
      '<20> <7E> <0020>',
      'endbfrange',
      'endcmap',
      'CMapName currentdict /CMap defineresource pop',
      'end',
      'end',
    ].join('\n');

    const objects = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 90 /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj',
      `4 0 obj\n<< /Length ${Buffer.byteLength(cs, 'utf8')} >>\nstream\n${cs}\nendstream\nendobj`,
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [ 129 /fi 141 /fl 143 /ff 173 /sfthyphen ] >> /ToUnicode 6 0 R >>\nendobj',
      `6 0 obj\n<< /Length ${Buffer.byteLength(cmap, 'utf8')} >>\nstream\n${cmap}\nendstream\nendobj`,
    ];
    let pdfRaw = '%PDF-1.4\n';
    const offsets: number[] = [0];
    for (const obj of objects) {
      offsets.push(Buffer.byteLength(pdfRaw, 'utf8'));
      pdfRaw += obj + '\n';
    }
    const xrefOffset = Buffer.byteLength(pdfRaw, 'utf8');
    pdfRaw += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      pdfRaw += `${String(offsets[i]).padStart(10, '0')} 0000 n \n`;
    }
    pdfRaw += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    await page.goto('/');
    const uploadPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/documents/upload-batch') && res.request().method() === 'POST'
    );

    const fileName = `${token}-landscape.pdf`;
    await page.getByRole('complementary').locator('input[type="file"]').setInputFiles({
      name: fileName,
      mimeType: 'application/pdf',
      buffer: Buffer.from(pdfRaw, 'utf8'),
    });

    const uploadRes = await uploadPromise;
    expect(uploadRes.status()).toBe(200);
    const uploadJson = await uploadRes.json();
    const docId: string = uploadJson.results?.[0]?.document?.id;
    expect(docId).toBeTruthy();

    const coordRes = await page.request.get(`/api/v1/documents/${docId}/coordinates`);
    expect(coordRes.ok()).toBe(true);
    const coordData = await coordRes.json();
    expect(coordData.pageMetrics?.[0]?.orientation).toBe('landscape');
    expect(coordData.pageMetrics?.[0]?.rotation).toBe(90);
    expect(coordData.pageMetrics?.[0]?.aspectRatio).toBeGreaterThan(1.3);

    const fullText = (coordData.chunks as Array<{ content: string }>).map((c) => c.content).join(' ');
    expect(fullText).toContain('find');
    expect(fullText).toContain('flux');
    expect(fullText).toContain('coordinate');

    // Open in Workspace Canvas via Corpus Inspector & verify Export JSON + landscape canvas + filters
    await page.getByRole('button', { name: 'Corpus' }).click();
    const targetRow = page.locator('tr', { hasText: fileName });
    await expect(targetRow).toBeVisible();
    await targetRow.getByRole('button', { name: 'INSPECT BBOX' }).click();

    const exportBtn = page.getByTestId('export-coords-json');
    await expect(exportBtn).toBeVisible();
    await exportBtn.click();
    await expect(exportBtn).toContainText('EXPORTED JSON');

    await page.getByRole('button', { name: 'OPEN CANVAS' }).click();
    await expect(page.getByTestId('page-geometry-badge')).toContainText('LANDSCAPE');

    const spanInput = page.getByTestId('span-filter-input');
    await spanInput.fill('find');
    await expect(page.getByTestId('span-match-count')).toContainText('1 span hit');

    await page.getByRole('button', { name: /Spatial/ }).click();
    const spatialCanvas = page.getByTestId('spatial-bbox-canvas');
    await expect(spatialCanvas).toBeVisible();
    const box = await spatialCanvas.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.width).toBeGreaterThan(box!.height);

    await expect(page.getByTestId('spatial-block-filter')).toBeVisible();
    await page.getByTestId('spatial-filter-equation').click();
    await expect(page.getByTestId('spatial-bbox-canvas')).toContainText('E = x');
    await page.getByTestId('spatial-filter-all').click();

    await page.request.delete(`/api/v1/documents/${docId}`);
  });

  test('should switch pages with mixed portrait/landscape geometry in Corpus Inspector and dynamically reshape Spatial BBox canvas', async ({ page }) => {
    const token = `d5-${Date.now()}`;
    const p1Stream = [
      'BT /F1 14 Tf 1 0 0 1 55 760 Tm (Page One Portrait Summary) Tj ET',
      'BT /F1 10 Tf 1 0 0 1 55 710 Tm (Standard portrait page geometry renders vertically.) Tj ET',
    ].join('\n');
    const p2Stream = [
      'BT /F1 14 Tf 0 -1 1 0 500 760 Tm (Page Two Landscape 270) Tj ET',
      'BT /F1 10 Tf 0 -1 1 0 430 760 Tm (LeftCol) Tj ET',
      'BT /F1 10 Tf 0 -1 1 0 412 760 Tm (Telemetry) Tj ET',
      'BT /F1 10 Tf 0 -1 1 0 430 360 Tm (RightCol) Tj ET',
      'BT /F1 10 Tf 0 -1 1 0 412 360 Tm (Benchmark) Tj ET',
    ].join('\n');

    const objects = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj',
      '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate 270 /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj',
      `5 0 obj\n<< /Length ${Buffer.byteLength(p1Stream, 'utf8')} >>\nstream\n${p1Stream}\nendstream\nendobj`,
      `6 0 obj\n<< /Length ${Buffer.byteLength(p2Stream, 'utf8')} >>\nstream\n${p2Stream}\nendstream\nendobj`,
      '7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
    ];
    let pdfRaw = '%PDF-1.4\n';
    const offsets: number[] = [0];
    for (const obj of objects) {
      offsets.push(Buffer.byteLength(pdfRaw, 'utf8'));
      pdfRaw += obj + '\n';
    }
    const xrefOffset = Buffer.byteLength(pdfRaw, 'utf8');
    pdfRaw += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      pdfRaw += `${String(offsets[i]).padStart(10, '0')} 0000 n \n`;
    }
    pdfRaw += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    await page.goto('/');
    const uploadPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/documents/upload-batch') && res.request().method() === 'POST'
    );

    const fileName = `${token}-mixed-pages.pdf`;
    await page.getByRole('complementary').locator('input[type="file"]').setInputFiles({
      name: fileName,
      mimeType: 'application/pdf',
      buffer: Buffer.from(pdfRaw, 'utf8'),
    });

    const uploadRes = await uploadPromise;
    expect(uploadRes.status()).toBe(200);
    const uploadJson = await uploadRes.json();
    const docId: string = uploadJson.results?.[0]?.document?.id;
    expect(docId).toBeTruthy();

    // Verify Corpus Inspector page-level switcher & geometry badges
    await page.getByRole('button', { name: 'Corpus' }).click();
    const row = page.locator('tr', { hasText: fileName });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'INSPECT BBOX' }).click();

    await expect(page.getByTestId('inspector-geometry-badge')).toContainText('2 PAGES');
    await expect(page.getByTestId('inspector-page-filter')).toBeVisible();

    await page.getByTestId('inspector-page-2').click();
    await expect(page.getByTestId('inspector-geometry-badge')).toContainText('LANDSCAPE');
    await expect(page.getByTestId('inspector-geometry-badge')).toContainText('270');

    // Open Page 2 directly in Canvas and switch to Spatial BBox (wide), then flip to Page 1 (tall)
    await page.getByRole('button', { name: 'OPEN CANVAS' }).click();
    await expect(page.getByTestId('page-geometry-badge')).toContainText('LANDSCAPE');
    await expect(page.getByTestId('page-geometry-badge')).toContainText('270');

    await page.getByRole('button', { name: /Spatial/ }).click();
    const canvasBoxP2 = await page.getByTestId('spatial-bbox-canvas').boundingBox();
    expect(canvasBoxP2).toBeTruthy();
    expect(canvasBoxP2!.width).toBeGreaterThan(canvasBoxP2!.height);

    // Flip to Page 1 (Portrait) via Previous page button & verify height > width
    await page.getByRole('button', { name: 'Previous page' }).click();
    await expect(page.getByTestId('page-geometry-badge')).toContainText('PORTRAIT');
    const canvasBoxP1 = await page.getByTestId('spatial-bbox-canvas').boundingBox();
    expect(canvasBoxP1).toBeTruthy();
    expect(canvasBoxP1!.height).toBeGreaterThan(canvasBoxP1!.width);

    await page.request.delete(`/api/v1/documents/${docId}`);
  });

  test('should run live hybrid RRF search from ResearchStream, update Trace scores, re-weight on slider, and jump Canvas to grounded BBox', async ({ page }) => {
    const token = `d2-rrf-${Date.now()}`;
    const p1 = [
      'BT /F1 13 Tf 1 0 0 1 55 760 Tm (1. Optical Quantum Routing) Tj ET',
      'BT /F1 10 Tf 1 0 0 1 55 715 Tm (Quantum photonic waveguide entanglement achieves deterministic routing.) Tj ET',
    ].join('\n');
    const p2 = [
      'BT /F1 13 Tf 1 0 0 1 55 760 Tm (2. Shard Quorum Consensus) Tj ET',
      'BT /F1 10 Tf 1 0 0 1 55 715 Tm (Byzantine consensus ring quorum minimizes tail failover latency cleanly.) Tj ET',
    ].join('\n');

    const objects = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj',
      '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj',
      `5 0 obj\n<< /Length ${Buffer.byteLength(p1, 'utf8')} >>\nstream\n${p1}\nendstream\nendobj`,
      `6 0 obj\n<< /Length ${Buffer.byteLength(p2, 'utf8')} >>\nstream\n${p2}\nendstream\nendobj`,
      '7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
    ];
    let pdfRaw = '%PDF-1.4\n';
    const offsets: number[] = [0];
    for (const obj of objects) {
      offsets.push(Buffer.byteLength(pdfRaw, 'utf8'));
      pdfRaw += obj + '\n';
    }
    const xrefOffset = Buffer.byteLength(pdfRaw, 'utf8');
    pdfRaw += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      pdfRaw += `${String(offsets[i]).padStart(10, '0')} 0000 n \n`;
    }
    pdfRaw += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    await page.goto('/');

    const uploadPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/documents/upload-batch') && res.request().method() === 'POST'
    );
    const fileName = `${token}.pdf`;
    await page.getByRole('complementary').locator('input[type="file"]').setInputFiles({
      name: fileName,
      mimeType: 'application/pdf',
      buffer: Buffer.from(pdfRaw, 'utf8'),
    });
    const uploadRes = await uploadPromise;
    expect(uploadRes.status()).toBe(200);
    const uploadJson = await uploadRes.json();
    const docId: string = uploadJson.results?.[0]?.document?.id;
    expect(docId).toBeTruthy();

    const hybridRequests: string[] = [];
    const failedHybridRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/v1/hybridsearch') && req.method() === 'POST') {
        hybridRequests.push(String(req.postData() || ''));
      }
    });
    page.on('requestfailed', (req) => {
      if (req.url().includes('/api/v1/hybridsearch')) {
        failedHybridRequests.push(`${req.failure()?.errorText ?? 'failed'}:${req.postData() || ''}`);
      }
    });

    // 1. Query Page 2 content -> EvidenceCanvas should automatically jump to Page 2 and lock BBox
    const queryInput = page.getByTestId('research-query-input');
    await queryInput.fill('Byzantine quorum tail failover latency');

    const searchPromise1 = page.waitForResponse(
      (res) => res.url().includes('/api/v1/hybridsearch') && res.request().method() === 'POST'
    );
    await page.getByTestId('run-query-button').click();
    const searchRes1 = await searchPromise1;
    expect(searchRes1.status()).toBe(200);
    const searchJson1 = await searchRes1.json();
    expect(searchJson1.rrfK).toBe(60);
    expect(searchJson1.candidates.length).toBeGreaterThan(0);

    const topCand1 = searchJson1.candidates[0];
    expect(topCand1.chunk.pageNumber).toBe(2);
    await expect(page.getByTestId('live-grounded-passages')).toContainText('Byzantine consensus');
    await expect(page.getByTestId('retrieval-trace-drawer')).toContainText('RRF');
    await expect(page.getByTestId('trace-candidate-0')).toBeVisible();
    await expect(page.getByTestId('canvas-document-name')).toHaveText(fileName);
    await expect(page.locator(`[data-chunk-id="${topCand1.chunk.id}"]`)).toHaveAttribute('data-selected', 'true');
    // Confirm page transition (p.1 -> p.2) does not fire a spurious duplicate hybrid search
    await page.waitForTimeout(260);
    expect(hybridRequests).toHaveLength(1);
    await expect(page.getByTestId('run-query-button')).toBeEnabled();

    // 2. Toggle scope to THIS DOC & immediately query Page 1 -> pending debounce must not abort new query
    await page.getByTestId('search-scope-toggle').click();
    await expect(page.getByTestId('search-scope-toggle')).toContainText('THIS DOC');
    await queryInput.fill('Quantum photonic waveguide deterministic');
    const searchPromise2 = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/hybridsearch') &&
        res.request().method() === 'POST' &&
        String(res.request().postData() || '').includes('Quantum')
    );
    await page.getByTestId('run-query-button').click();
    const searchRes2 = await searchPromise2;
    const searchJson2 = await searchRes2.json();
    const topCand2 = searchJson2.candidates[0];
    expect(topCand2.chunk.pageNumber).toBe(1);
    await expect(page.locator(`[data-chunk-id="${topCand2.chunk.id}"]`)).toHaveAttribute('data-selected', 'true');
    await page.waitForTimeout(260);
    expect(failedHybridRequests).toHaveLength(0);
    expect(hybridRequests).toHaveLength(2);

    // 3. Re-weight via slider -> triggers live hybrid re-scoring (100% dense / 0% sparse)
    const slider = page.getByTestId('hybrid-balance-slider');
    const reweightPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/hybridsearch') &&
        res.request().method() === 'POST' &&
        String(res.request().postData() || '').includes('"denseWeight":100')
    );
    await slider.fill('100');
    const reweightRes = await reweightPromise;
    const reweightJson = await reweightRes.json();
    expect(reweightJson.effectiveDenseWeight).toBe(1);
    expect(reweightJson.effectiveSparseWeight).toBe(0);

    // 4. Reset session restores baseline view cleanly
    await page.getByRole('button', { name: 'Reset research session' }).click();
    await expect(page.getByText('Synthesized Response')).toBeVisible();

    await page.request.delete(`/api/v1/documents/${docId}`);
  });

  test('should filter hybrid search by blockTypes, toggle second-stage reranker, and highlight query hits on Canvas', async ({ page }) => {
    const token = `d3-rerank-${Date.now()}`;
    const p1 = [
      'BT /F1 13 Tf 1 0 0 1 55 760 Tm (1. Kernel Memory Topology) Tj ET',
      'BT /F1 10 Tf 1 0 0 1 55 715 Tm (Standard drivers allocate memory with page faults under load.) Tj ET',
      'BT /F1 10 Tf 1 0 0 1 55 670 Tm (return cudaHostAllocRing(&ringPtr, bytes, cudaHostAllocMapped);) Tj ET',
    ].join('\n');

    const objects = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj',
      `4 0 obj\n<< /Length ${Buffer.byteLength(p1, 'utf8')} >>\nstream\n${p1}\nendstream\nendobj`,
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
    ];
    let pdfRaw = '%PDF-1.4\n';
    const offsets: number[] = [0];
    for (const obj of objects) {
      offsets.push(Buffer.byteLength(pdfRaw, 'utf8'));
      pdfRaw += obj + '\n';
    }
    const xrefOffset = Buffer.byteLength(pdfRaw, 'utf8');
    pdfRaw += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) {
      pdfRaw += `${String(offsets[i]).padStart(10, '0')} 0000 n \n`;
    }
    pdfRaw += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    await page.goto('/');

    const uploadPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/documents/upload-batch') && res.request().method() === 'POST'
    );
    await page.getByRole('complementary').locator('input[type="file"]').setInputFiles({
      name: `${token}.pdf`,
      mimeType: 'application/pdf',
      buffer: Buffer.from(pdfRaw, 'utf8'),
    });
    const uploadRes = await uploadPromise;
    expect(uploadRes.status()).toBe(200);
    const uploadJson = await uploadRes.json();
    const docId: string = uploadJson.results?.[0]?.document?.id;
    expect(docId).toBeTruthy();

    // 1. Run live query -> verify reranker active & query-hit highlight on EvidenceCanvas
    await page.getByTestId('search-scope-toggle').click();
    const queryInput = page.getByTestId('research-query-input');
    await queryInput.fill('cudaHostAllocRing cudaHostAllocMapped');
    const searchPromise1 = page.waitForResponse(
      (res) => res.url().includes('/api/v1/hybridsearch') && res.request().method() === 'POST'
    );
    await page.getByTestId('run-query-button').click();
    const res1 = await searchPromise1;
    expect(res1.status()).toBe(200);
    const json1 = await res1.json();
    expect(json1.reranked).toBe(true);
    expect(json1.rerankerModel).toBe('veritas-cross-proximity-v1');
    await expect(page.getByTestId('rerank-status-badge')).toHaveText('RERANK: ON');
    await expect(page.getByTestId('query-hit-highlight').first()).toBeVisible();

    // 2. Narrow to CODE blocks via block-filter-code
    const filterPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/hybridsearch') &&
        res.request().method() === 'POST' &&
        String(res.request().postData() || '').includes('"code"')
    );
    await page.getByTestId('block-filter-code').click();
    const filterRes = await filterPromise;
    expect(filterRes.status()).toBe(200);
    const filterJson = await filterRes.json();
    expect(filterJson.candidates.length).toBeGreaterThan(0);
    expect(filterJson.candidates.every((c: { chunk: { blockType: string } }) => c.chunk.blockType.toLowerCase() === 'code')).toBe(true);

    // 3. Toggle Reranker OFF -> confirms enableRerank: false & RERANK: OFF badge
    const offPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/hybridsearch') &&
        res.request().method() === 'POST' &&
        String(res.request().postData() || '').includes('"enableRerank":false')
    );
    await page.getByTestId('reranker-select').selectOption('off');
    const offRes = await offPromise;
    expect(offRes.status()).toBe(200);
    const offJson = await offRes.json();
    expect(offJson.reranked).toBe(false);
    await expect(page.getByTestId('rerank-status-badge')).toHaveText('RERANK: OFF');

    await page.request.delete(`/api/v1/documents/${docId}`);
  });

  test('should show measured retrieval benchmarks, switch engines, filter misses, and open a trace', async ({ page }) => {
    const report = JSON.parse(fs.readFileSync('src/data/retrieval-eval.json', 'utf8')) as RetrievalEvalReport;
    const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
    const [first, second] = report.engines;

    await page.goto('/');
    await page.getByRole('button', { name: 'Benchmarks' }).click();

    await expect(page.getByTestId('eval-recall')).toContainText(percent(first.scores.hybridRerank.recallAt5));
    await expect(page.getByTestId('eval-p95')).toContainText(`${first.latency.p95.toFixed(1)} ms`);
    await expect(page.getByTestId('eval-row')).toHaveCount(report.questions);

    await page.getByTestId(`eval-engine-${second.id}`).click();
    await expect(page.getByTestId('eval-recall')).toContainText(percent(second.scores.hybridRerank.recallAt5));

    const misses = second.cases.filter((c) => !c.inSources);
    await page.getByTestId('eval-filter-miss').click();
    await expect(page.getByTestId('eval-row')).toHaveCount(misses.length);

    await page.getByTestId('eval-row').first().getByRole('button').click();
    await expect(page.getByTestId('eval-trace')).toContainText(misses[0].question);
    await expect(page.getByTestId('eval-trace')).toContainText(misses[0].expectedTitle);
  });

  test('should cite at most five deduplicated sources from the live search', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('research-query-input').fill('memory buffer allocation cache');
    const searchPromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/hybridsearch') && res.request().method() === 'POST'
    );
    await page.getByTestId('run-query-button').click();
    const json = await (await searchPromise).json();

    expect(json.sourceChunkIds.length).toBeGreaterThan(0);
    expect(json.sourceChunkIds.length).toBeLessThanOrEqual(5);
    await expect(page.locator('[data-testid^="search-citation-"]')).toHaveCount(json.sourceChunkIds.length);
  });

  test('should bring the trace into view when opened from the bottom of the question table', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Benchmarks' }).click();
    await page.getByTestId('eval-row').last().getByRole('button').click();
    await expect(page.getByTestId('eval-trace')).toBeInViewport();
  });

  test('should keep the same passage selected when the ranking is recomputed', async ({ page }) => {
    await page.goto('/');
    const search = () =>
      page.waitForResponse((res) => res.url().includes('/api/v1/hybridsearch') && res.request().method() === 'POST');
    await page.getByTestId('research-query-input').fill('memory buffer allocation cache');
    let pending = search();
    await page.getByTestId('run-query-button').click();
    const first = await (await pending).json();
    const chosen: string = first.sourceChunkIds[first.sourceChunkIds.length - 1];
    await page.getByTestId(`search-citation-${first.sourceChunkIds.length}`).click();

    await expect(page.locator(`[data-source-id="${chosen}"]`)).toHaveAttribute('data-selected', 'true');

    pending = search();
    await page.getByTestId('hybrid-balance-slider').fill('0');
    const second = await (await pending).json();

    const selected = page.locator('[data-testid="live-grounded-passages"] [data-selected="true"]');
    // Asked of the response: the old list is still on screen for a moment
    const stillCited = second.sourceChunkIds.includes(chosen);
    if (stillCited) await expect(selected).toHaveAttribute('data-source-id', chosen);
    else await expect(selected).toHaveCount(0);
  });

  test('should stream an answer whose citations jump to the cited passage', async ({ page }) => {
    let sent: { question: string; sources: Array<{ content: string }> } | undefined;
    await page.route('**/api/v1/answer', async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({ contentType: 'text/plain', body: 'Pinned buffers avoid page faults [2]. Unknown [9].' });
    });
    await page.goto('/');
    await page.getByTestId('research-query-input').fill('memory buffer allocation cache');
    await page.getByTestId('run-query-button').click();

    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'done');
    await expect(page.getByTestId('grounded-answer')).toContainText('Unknown [9].');
    expect(sent?.question).toBe('memory buffer allocation cache');
    expect(sent?.sources.length).toBeGreaterThan(1);

    await page.getByTestId('answer-citation-2').click();
    await expect(page.locator('[data-testid="live-grounded-passages"] [data-selected="true"]')).toContainText(
      sent!.sources[1].content.slice(0, 40)
    );
  });

  test('should keep the passages usable when no model is reachable', async ({ page }) => {
    await page.route('**/api/v1/answer', (route) => route.fulfill({ status: 503, json: { code: 'MODEL_UNAVAILABLE' } }));
    await page.goto('/');
    await page.getByTestId('research-query-input').fill('memory buffer allocation cache');
    await page.getByTestId('run-query-button').click();

    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'unavailable');
    await expect(page.getByTestId('search-citation-1')).toBeVisible();
  });

  test('should reject an answer request without sources', async ({ request }) => {
    const res = await request.post('/api/v1/answer', { data: { question: 'anything', sources: [] } });
    expect(res.status()).toBe(400);
  });

  const ask = async (page: import('@playwright/test').Page, question: string) => {
    await page.getByTestId('research-query-input').fill(question);
    await page.getByTestId('run-query-button').click();
  };

  test('should keep the conversation and send it with a follow-up question', async ({ page }) => {
    const sent: Array<{ question: string; history: Array<{ question: string; answer: string }>; sources: Array<{ content: string }> }> = [];
    await page.route('**/api/v1/answer', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent.push(route.request().postDataJSON());
      await route.fulfill({ contentType: 'text/plain', body: `Answer ${sent.length} [1].` });
    });
    await page.goto('/');
    await ask(page, 'memory buffer allocation cache');
    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'done');
    await ask(page, 'coordinate bounding box parsing');

    await expect(page.getByTestId('chat-turn')).toHaveCount(1);
    await expect(page.getByTestId('chat-turn')).toContainText('memory buffer allocation cache');
    await expect(page.getByTestId('chat-turn')).toContainText('Answer 1');
    await expect(page.getByTestId('grounded-answer')).toContainText('Answer 2');
    const followUp = sent[sent.length - 1];
    expect(followUp.history).toEqual([{ question: 'memory buffer allocation cache', answer: 'Answer 1 [1].' }]);
    expect(followUp.sources.map((s) => s.content)).toContain(sent[0].sources[0].content);

    // Switching tabs must not lose the conversation or regenerate the answer.
    const requests = sent.length;
    await page.getByRole('button', { name: /Benchmarks/ }).first().click();
    await page.getByRole('button', { name: /Workspace/ }).first().click();
    await expect(page.getByTestId('chat-turn')).toHaveCount(1);
    await expect(page.getByTestId('grounded-answer')).toContainText('Answer 2');
    expect(sent.length).toBe(requests);

    await page.getByRole('button', { name: 'Reset research session' }).click();
    await expect(page.getByTestId('chat-turn')).toHaveCount(0);
  });

  test('should stop a running answer and generate it again on retry', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/v1/answer', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      if (++calls === 1) return; // never answers, like a slow model
      await route.fulfill({ contentType: 'text/plain', body: 'Second try [1].' });
    });
    await page.goto('/');
    await ask(page, 'memory buffer allocation cache');
    await expect.poll(() => calls).toBe(1);
    await page.getByTestId('answer-stop').click();
    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'stopped');
    await page.getByTestId('answer-retry').click();
    await expect(page.getByTestId('grounded-answer')).toContainText('Second try');
  });

  test('should say whether the answer cites a source, and only once it is finished', async ({ page }) => {
    const answers = ['The sources do not say who wrote it.', 'It is reserved once [1].'];
    let release = () => {};
    let calls = 0;
    await page.route('**/api/v1/answer', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      if (calls === 0) await new Promise<void>((resolve) => (release = resolve));
      await route.fulfill({ contentType: 'text/plain', body: answers[Math.min(calls++, 1)] });
    });
    await page.goto('/');
    const status = page.getByTestId('citation-status');
    await expect(status).toHaveCount(0);

    await ask(page, 'memory buffer allocation cache');
    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'waiting');
    await expect(status).toHaveCount(0);
    await expect.poll(() => (release(), calls)).toBe(1);

    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'done');
    await expect(status).toHaveText('No source cited');
    await page.getByTestId('answer-retry').click();
    await expect(status).toHaveText('Source cited');
    await expect(page.getByText('Source verified')).toHaveCount(0);
  });

  test('should offer only the models the server reports and send the chosen one', async ({ page }) => {
    let model = '';
    await page.route('**/api/v1/answer', async (route) => {
      if (route.request().method() !== 'POST') {
        return route.fulfill({ json: { available: true, model: 'alpha:7b', models: ['alpha:7b', 'beta:3b'] } });
      }
      model = route.request().postDataJSON().model;
      await route.fulfill({ contentType: 'text/plain', body: 'Ok [1].' });
    });
    await page.goto('/');
    await expect(page.getByTestId('model-select').locator('option')).toHaveText(['alpha:7b', 'beta:3b']);
    await page.getByTestId('model-select').selectOption('beta:3b');
    await ask(page, 'memory buffer allocation cache');
    await expect(page.getByTestId('grounded-answer')).toHaveAttribute('data-status', 'done');
    expect(model).toBe('beta:3b');
  });

  test('should replay the optical lock on the cited passage', async ({ page }) => {
    await page.route('**/api/v1/answer', (route) => route.fulfill({ contentType: 'text/plain', body: 'Ok [1].' }));
    await page.goto('/');
    await ask(page, 'memory buffer allocation cache');
    await page.getByTestId('answer-citation-1').click();
    await expect(page.getByTestId('optical-reticle').first()).toHaveClass(/animate-reticle-lock/);
  });

  test('should search only the ticked documents', async ({ page }) => {
    await page.route('**/api/v1/answer', (route) => route.fulfill({ status: 503, json: {} }));
    const stamp = `scope${Date.now()}`;
    const ids: string[] = [];
    for (const name of ['first', 'second']) {
      const res = await page.request.post('/api/v1/documents/upload-batch', {
        multipart: {
          files: {
            name: `${stamp}-${name}.md`,
            mimeType: 'text/markdown',
            buffer: Buffer.from(`# Note\n\nThe ${stamp} heartbeat interval is described in the ${name} note.`),
          },
        },
      });
      ids.push((await res.json()).results[0].document.id);
    }

    try {
      await page.goto('/');
      await page.getByTestId(`doc-include-${ids[0]}`).check();
      await expect(page.getByTestId('search-scope-toggle')).toHaveText('SCOPE: 1 DOC');

      const search = () => page.waitForResponse((r) => r.url().includes('/api/v1/hybridsearch'));
      let response = search();
      await page.getByTestId('research-query-input').fill(`${stamp} heartbeat interval`);
      await page.getByTestId('run-query-button').click();
      const found = async () => [
        ...new Set((await (await response).json()).candidates.map((c: { chunk: { documentId: string } }) => c.chunk.documentId)),
      ];
      expect(await found()).toEqual([ids[0]]);

      response = search();
      await page.getByTestId(`doc-include-${ids[1]}`).check();
      expect((await found()).sort()).toEqual([...ids].sort());
      await expect(page.getByTestId('search-scope-toggle')).toHaveText('SCOPE: 2 DOCS');

      await page.getByTestId('search-scope-toggle').click();
      await expect(page.getByTestId(`doc-include-${ids[0]}`)).not.toBeChecked();
      await expect(page.getByTestId('search-scope-toggle')).toHaveText('SCOPE: ALL DOCS');
    } finally {
      for (const id of ids) await page.request.delete(`/api/v1/documents/${id}`);
    }
  });

  const uploadNotes = async (page: import('@playwright/test').Page, names: string[]) => {
    const stamp = `corpus${Date.now()}`;
    const ids: string[] = [];
    for (const name of names) {
      const res = await page.request.post('/api/v1/documents/upload-batch', {
        multipart: {
          files: {
            name: `${stamp}-${name}.md`,
            mimeType: 'text/markdown',
            buffer: Buffer.from(`# Note\n\nThe ${stamp} ${name} note describes a lease renewal.`),
          },
        },
      });
      ids.push((await res.json()).results[0].document.id);
    }
    return ids;
  };

  const summaries = async (page: import('@playwright/test').Page) =>
    (await (await page.request.get('/api/v1/documents/summary')).json()) as Array<{
      id: string;
      chunkCount: number;
      fileSizeBytes: number;
    }>;

  test('should delete the selected documents only after confirmation', async ({ page }) => {
    const ids = await uploadNotes(page, ['one', 'two']);
    try {
      await page.goto('/');
      await page.getByRole('button', { name: 'Corpus' }).click();
      for (const id of ids) await page.getByTestId(`corpus-select-${id}`).check();

      await page.getByTestId('corpus-delete-selected').click();
      await page.getByTestId('corpus-delete-cancel').click();
      expect((await summaries(page)).filter((d) => ids.includes(d.id))).toHaveLength(2);

      await page.getByTestId('corpus-delete-selected').click();
      await page.getByTestId('corpus-delete-confirm').click();
      for (const id of ids) await expect(page.getByTestId(`corpus-select-${id}`)).toHaveCount(0);
      expect((await summaries(page)).filter((d) => ids.includes(d.id))).toHaveLength(0);
    } finally {
      for (const id of ids) await page.request.delete(`/api/v1/documents/${id}`);
    }
  });

  test('should search the documents selected in the Corpus screen', async ({ page }) => {
    const ids = await uploadNotes(page, ['picked']);
    try {
      await page.goto('/');
      await page.getByRole('button', { name: 'Corpus' }).click();
      await page.getByTestId(`corpus-select-${ids[0]}`).check();
      await page.getByTestId('corpus-search-selected').click();

      await expect(page.getByTestId('search-scope-toggle')).toHaveText('SCOPE: 1 DOC');
      await expect(page.getByTestId(`doc-include-${ids[0]}`)).toBeChecked();
    } finally {
      for (const id of ids) await page.request.delete(`/api/v1/documents/${id}`);
    }
  });

  test('should show the real corpus size in the header and Corpus screen', async ({ page }) => {
    const ids = await uploadNotes(page, ['counted']);
    try {
      const docs = await summaries(page);
      const chunks = docs.reduce((sum, d) => sum + d.chunkCount, 0);
      const megabytes = docs.reduce((sum, d) => sum + d.fileSizeBytes, 0) / (1024 * 1024);
      await page.goto('/');
      await expect(page.getByTestId('header-chunk-count')).toHaveText(chunks.toLocaleString('en-US'));
      await expect(page.getByTestId('corpus-tab-count')).toHaveText(String(docs.length));
      await page.getByRole('button', { name: 'Corpus' }).click();
      await expect(page.getByTestId('corpus-total-storage')).toHaveText(`TOTAL STORAGE: ${megabytes.toFixed(2)} MB`);
    } finally {
      for (const id of ids) await page.request.delete(`/api/v1/documents/${id}`);
    }
  });
});

