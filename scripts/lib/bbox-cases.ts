/**
 * 120 paragraphs whose true position is known. Pages are laid out in display coordinates
 * (top-left origin, as a reader sees them) and then mapped into PDF user space, so rotation
 * and CropBox change the file but not the ground truth.
 */
import { buildPdfBuffer, emitWords, type PageFixtureSpec } from './pdf-fixture';
import type { Box } from './bbox-metrics';

export interface BboxCase {
  marker: string;
  lineCount: number;
  truth: Box;
}

export interface BboxDocument {
  layout: string;
  fontSize: number;
  pdf: Buffer;
  cases: BboxCase[];
}

// Helvetica advance widths per 1000 units, from the standard AFM metrics.
const WIDTHS: Record<string, number> = {
  ' ': 278, '.': 278, C: 722,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222,
  m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
};
const DIGIT_WIDTH = 556;
const ASCENT = 0.718;
const DESCENT = 0.207;

export function textWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) units += WIDTHS[ch] ?? DIGIT_WIDTH;
  return (units * fontSize) / 1000;
}

interface Layout {
  name: string;
  width: number;
  height: number;
  columns: number;
  rotate: 0 | 90 | 180 | 270;
  crop: number;
}

const portrait = { width: 595, height: 842, columns: 1, rotate: 0, crop: 0 } as const;

const LAYOUTS: Layout[] = [
  { ...portrait, name: 'one-column' },
  { ...portrait, name: 'two-column', columns: 2 },
  { ...portrait, name: 'landscape', width: 842, height: 595, columns: 2 },
  { ...portrait, name: 'cropbox', crop: 36 },
  { ...portrait, name: 'rotate-90', rotate: 90 },
  { ...portrait, name: 'rotate-270', rotate: 270 },
];
const FONT_SIZES = [8, 10, 12, 16];
const PARAGRAPHS = 5;

const PHRASES = [
  'the buffer is pinned before any transfer begins',
  'each worker keeps its own queue of pending pages',
  'a reader checks the index and then loads the row',
  'the log is flushed when the commit record arrives',
  'vectors are compared by the angle between them',
];

/** Display point to PDF user space, plus the text matrix that keeps the text upright on screen. */
function toUserSpace(layout: Layout, X: number, Y: number): { x: number; y: number; matrix: string } {
  const { width: w, height: h, rotate, crop } = layout;
  // Unrotated page size: a quarter turn swaps the two.
  const [userW, userH] = rotate === 90 || rotate === 270 ? [h, w] : [w, h];
  const point =
    rotate === 90
      ? { x: Y, y: X, matrix: '0 1 -1 0' }
      : rotate === 270
      ? { x: userW - Y, y: userH - X, matrix: '0 -1 1 0' }
      : rotate === 180
      ? { x: userW - X, y: Y, matrix: '-1 0 0 -1' }
      : { x: X, y: userH - Y, matrix: '1 0 0 1' };
  return { x: point.x + crop, y: point.y + crop, matrix: point.matrix };
}

function buildDocument(layout: Layout, fontSize: number, firstCase: number): BboxDocument {
  const margin = 48;
  const columnWidth = (layout.width - margin * (layout.columns + 1)) / layout.columns;
  const lineHeight = Math.round(fontSize * 1.35);
  const rows = Math.ceil(PARAGRAPHS / layout.columns);
  const slot = (layout.height - margin * 2) / rows;

  const words: Parameters<typeof emitWords>[0] = [];
  const cases: BboxCase[] = [];

  for (let p = 0; p < PARAGRAPHS; p++) {
    const marker = `Case${String(firstCase + p).padStart(3, '0')}`;
    const column = Math.floor(p / rows);
    const left = margin + column * (columnWidth + margin);
    const firstBaseline = margin + (p % rows) * slot + fontSize;

    // Words wrap to the column; one to three lines per paragraph.
    const wanted = 1 + (p % 3);
    const source = `${marker} ${PHRASES[p % PHRASES.length]} ${PHRASES[(p + 2) % PHRASES.length]}.`.split(' ');
    const lines: string[] = [];
    for (const word of source) {
      const candidate = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
      if (lines.length && textWidth(candidate, fontSize) <= columnWidth) lines[lines.length - 1] = candidate;
      else if (lines.length < wanted) lines.push(word);
      else break;
    }

    lines.forEach((text, i) => {
      const { x, y, matrix } = toUserSpace(layout, left, firstBaseline + i * lineHeight);
      words.push({ text, x: Number(x.toFixed(2)), y: Number(y.toFixed(2)), fontSize, matrix });
    });

    const top = firstBaseline - ASCENT * fontSize;
    const bottom = firstBaseline + (lines.length - 1) * lineHeight + DESCENT * fontSize;
    cases.push({
      marker,
      lineCount: lines.length,
      truth: {
        x: left / layout.width,
        y: top / layout.height,
        w: Math.max(...lines.map((l) => textWidth(l, fontSize))) / layout.width,
        h: (bottom - top) / layout.height,
      },
    });
  }

  const quarter = layout.rotate === 90 || layout.rotate === 270;
  const userW = quarter ? layout.height : layout.width;
  const userH = quarter ? layout.width : layout.height;
  const page: PageFixtureSpec = {
    contentStream: emitWords(words),
    mediaBox: [0, 0, userW + layout.crop * 2, userH + layout.crop * 2],
    ...(layout.crop ? { cropBox: [layout.crop, layout.crop, userW + layout.crop, userH + layout.crop] } : {}),
    ...(layout.rotate ? { rotate: layout.rotate } : {}),
  };

  return { layout: layout.name, fontSize, pdf: buildPdfBuffer([page]), cases };
}

export function buildBboxDocuments(): BboxDocument[] {
  return LAYOUTS.flatMap((layout, l) =>
    FONT_SIZES.map((size, s) => buildDocument(layout, size, (l * FONT_SIZES.length + s) * PARAGRAPHS + 1))
  );
}
