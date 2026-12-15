import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePdf } from '@/lib/cloud-ingestion';
import { characterAccuracy } from '../lib/text-accuracy';
import { buildPdfBuffer, emitSentenceWords } from '../lib/pdf-fixture';

test('character accuracy counts edits per expected character', () => {
  assert.equal(characterAccuracy('scanned  page', 'scanned page'), 1);
  assert.equal(characterAccuracy('abcd', 'abxd'), 0.75);
  assert.equal(characterAccuracy('abcd', ''), 0);
});

test('a PDF with text never goes through OCR', async () => {
  const sentence = 'This page already holds enough text for the parser to read it without any recognition step.';
  const pdf = buildPdfBuffer([{ mediaBox: [0, 0, 595, 842], contentStream: emitSentenceWords(sentence, 50, 700, 9) }]);
  const parsed = await parsePdf(pdf, 'doc', 'text.pdf');
  assert.equal(parsed.status, 'indexed');
  assert.equal(parsed.usedOcr, false);
});

test('a scan that cannot be read says so instead of looking indexed', async (t) => {
  t.mock.method(console, 'warn', () => undefined);
  const path = process.env.PATH;
  process.env.PATH = ''; // hides the OCR tools, where they are installed
  try {
    const blank = buildPdfBuffer([{ mediaBox: [0, 0, 595, 842], contentStream: '' }]);
    const parsed = await parsePdf(blank, 'doc', 'scan.pdf');
    assert.equal(parsed.status, 'ocr_required');
    assert.equal(parsed.chunks.length, 1);
    assert.match(parsed.chunks[0].content, /could not be read/);
  } finally {
    process.env.PATH = path;
  }
});
