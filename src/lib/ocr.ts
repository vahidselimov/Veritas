/**
 * Reads scanned PDFs. Poppler draws each page, Tesseract writes a PDF that holds only the recognized words at their
 * places, and the usual parser reads that file, so scans get the same boxes and reading order as other PDFs.
 * Both tools are optional. Keep the settings in step with OcrService.cs.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { extractPdfWithNodeParser } from '@/lib/node-pdf-parser';

const run = promisify(execFile);

const MAX_PAGES = 50;
/** Long side in pixels: 300 dpi on A4, and a fixed ceiling for pages of any claimed size. */
const PAGE_PIXELS = 3508;
const TIMEOUT_MS = 4 * 60_000;

/** Tesseract keeps several cores busy, so documents take turns. */
let turn: Promise<unknown> = Promise.resolve();

type Extraction = Awaited<ReturnType<typeof extractPdfWithNodeParser>>;

/** The recognized layout, or null when the tools are missing, fail, or the document is too long. */
export function recognizeScannedPdf(pdf: Buffer, pageCount: number, documentId: string): Promise<Extraction | null> {
  if (pageCount > MAX_PAGES) {
    console.warn(`[ocr] skipped ${documentId}: ${pageCount} pages, limit ${MAX_PAGES}`);
    return Promise.resolve(null);
  }
  const result = turn.then(() => recognize(pdf, documentId));
  turn = result;
  return result;
}

async function recognize(pdf: Buffer, documentId: string): Promise<Extraction | null> {
  let workDir: string | undefined;
  try {
    workDir = await mkdtemp(path.join(os.tmpdir(), 'veritas-ocr-'));
    const options = { signal: AbortSignal.timeout(TIMEOUT_MS), windowsHide: true };
    const input = path.join(workDir, 'input.pdf');
    await writeFile(input, pdf);
    await run(
      'pdftoppm',
      ['-png', '-gray', '-cropbox', '-scale-to', String(PAGE_PIXELS), input, path.join(workDir, 'page')],
      options
    );

    // pdftoppm pads the page numbers, so names sort in page order
    const pages = (await readdir(workDir)).filter((f) => f.endsWith('.png')).sort();
    const list = path.join(workDir, 'pages.txt');
    await writeFile(list, pages.map((f) => path.join(workDir!, f)).join('\n') + '\n');

    const output = path.join(workDir, 'text');
    const languages = process.env.OCR_LANGUAGES || 'eng+aze+rus';
    await run('tesseract', [list, output, '-l', languages, '-c', 'textonly_pdf=1', 'pdf'], options);

    return await extractPdfWithNodeParser(await readFile(`${output}.pdf`), documentId);
  } catch (error) {
    console.warn(`[ocr] failed for ${documentId}:`, error instanceof Error ? error.message : error);
    return null;
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
