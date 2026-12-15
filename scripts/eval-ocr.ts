/**
 * Measures how well scanned pages are read: 48 paragraphs of known text and position, in three languages.
 * Uploads them to the running app and deletes them afterwards. Needs an app with OCR, such as the Docker package.
 * Usage: tsx scripts/eval-ocr.ts   (APP_URL defaults to http://localhost:3000)
 */
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { coverage, iou, type Box } from './lib/bbox-metrics';
import { characterAccuracy } from './lib/text-accuracy';
import { SCAN_TEXTS, scanPage, type ScannedPage } from './lib/scanned-pages';

const APP = process.env.APP_URL || 'http://localhost:3000';
const OUT = 'evals/ocr-results.json';

interface Chunk {
  content: string;
  lineBboxes?: Array<Box & { charStart: number; charEnd: number }>;
}

async function readPage(scan: ScannedPage) {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(scan.pdf)], { type: 'application/pdf' }), `ocr-${Date.now()}-${scan.name}.pdf`);
  const startedAt = performance.now();
  const res = await fetch(`${APP}/api/v1/documents/upload-batch`, { method: 'POST', body: form });
  const seconds = (performance.now() - startedAt) / 1000;
  const { results } = (await res.json()) as { results: Array<{ status: string; document?: { id: string } }> };
  const { status, document } = results[0];
  if (!document) throw new Error(`Upload failed: ${JSON.stringify(results[0])}`);
  try {
    if (status !== 'indexed') throw new Error(`${scan.name} was not read (${status}). Does this app have OCR?`);
    const chunks = (await (await fetch(`${APP}/api/v1/documents/${document.id}/chunks`)).json()) as Chunk[];
    const lines = chunks.flatMap(({ content, lineBboxes = [] }) =>
      lineBboxes.map((l) => ({ ...l, text: content.slice(l.charStart - lineBboxes[0].charStart, l.charEnd - lineBboxes[0].charStart) }))
    );
    return scan.paragraphs.map(({ text, truth }) => {
      // Only text found where the paragraph really is counts as read.
      const own = lines.filter((l) => {
        const [cx, cy] = [l.x + l.w / 2, l.y + l.h / 2];
        return cx > truth.x && cx < truth.x + truth.w && cy > truth.y && cy < truth.y + truth.h;
      });
      const x = Math.min(...own.map((l) => l.x));
      const y = Math.min(...own.map((l) => l.y));
      const box = { x, y, w: Math.max(...own.map((l) => l.x + l.w)) - x, h: Math.max(...own.map((l) => l.y + l.h)) - y };
      const read = own.map((l) => l.text).join(' ');
      return {
        page: scan.name,
        seconds: Number(seconds.toFixed(1)),
        accuracy: Number(characterAccuracy(text, read).toFixed(3)),
        iou: own.length ? Number(iou(truth, box).toFixed(3)) : 0,
        coverage: own.length ? Number(coverage(truth, box).toFixed(3)) : 0,
        text,
        read,
      };
    });
  } finally {
    await fetch(`${APP}/api/v1/documents/${document.id}`, { method: 'DELETE' });
  }
}

type Row = Awaited<ReturnType<typeof readPage>>[number];

function summarize(rows: Row[]) {
  const mean = (pick: (r: Row) => number) => Number((rows.reduce((s, r) => s + pick(r), 0) / rows.length).toFixed(3));
  return {
    paragraphs: rows.length,
    characterAccuracy: mean((r) => r.accuracy),
    meanIou: mean((r) => r.iou),
    meanCoverage: mean((r) => r.coverage),
    secondsPerPage: mean((r) => r.seconds),
  };
}

async function main() {
  const health = (await (await fetch(`${APP}/health`)).json()) as { framework?: string };
  const engine = health.framework ? '.NET 9 PdfPig' : 'Node.js pdfjs-dist';
  const browser = await chromium.launch();
  const rows: Row[] = [];
  try {
    for (const language of Object.keys(SCAN_TEXTS) as Array<keyof typeof SCAN_TEXTS>)
      for (const columns of [1, 2] as const)
        for (const quality of ['clean', 'poor'] as const) rows.push(...(await readPage(await scanPage(browser, language, columns, quality))));
  } finally {
    await browser.close();
  }

  const groups = ['en-', 'az-', 'ru-', '-clean', '-poor', '-1col-', '-2col-'];
  const by = Object.fromEntries(groups.map((g) => [g.replace(/-/g, ''), summarize(rows.filter((r) => r.page.includes(g)))]));
  console.log(engine, summarize(rows));
  console.table(by);

  // Each run measures one engine and keeps the other engine's last result.
  const earlier = await readFile(OUT, 'utf8').then((t) => JSON.parse(t).engines as Array<{ engine: string }>, () => []);
  const engines = [...earlier.filter((e) => e.engine !== engine), { engine, measuredAt: new Date().toISOString().slice(0, 10), summary: summarize(rows), by, rows }];
  engines.sort((a, b) => a.engine.localeCompare(b.engine));
  await writeFile(OUT, `${JSON.stringify({ engines }, null, 1)}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
