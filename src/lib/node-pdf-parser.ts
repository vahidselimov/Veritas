import crypto from 'node:crypto';
import type { DocumentChunkDto, LineBoundingBox } from '@/types/document';

interface TextRunBox {
  text: string;
  left: number;
  right: number;
  bottom: number;
  top: number;
  midY: number;
  height: number;
}

interface VisualLine {
  pageNumber: number;
  columnIndex: number;
  text: string;
  wordCount: number;
  left: number;
  right: number;
  bottom: number;
  top: number;
  medianHeight: number;
  internalColumnGapCount: number;
  blockType: string;
  isMarginArtifact: boolean;
  startsListItem: boolean;
}

interface PageLayoutFrame {
  pageNumber: number;
  displayWidth: number;
  displayHeight: number;
  medianHeight: number;
  orderedLines: VisualLine[];
}

interface LayoutSegment {
  boxes: TextRunBox[];
  columnIndex: number;
}

const PAGINATION_REGEX =
  /^(?:page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*\/\s*\d+|[-\u2013\u2014]\s*\d+\s*[-\u2013\u2014]|\d{1,4})$/i;
const CAPTION_REGEX = /^(?:figure|fig\.?|table|listing|algorithm|chart)\s+\d+(?:[:.\-\s]|$)/i;
const EQUATION_NUM_REGEX = /(?:^equation\s+\d+|\(\d+(?:\.\d+)?\)$)/i;
const ORDERED_LIST_REGEX = /^(?:\d+[.)]\s+|\([a-z0-9]+\)\s+|[a-z]\)\s+)/i;
const CODE_PREFIX_REGEX =
  /^(?:public|private|protected|async|const|let|var|function|class|interface|export|import|SELECT|CREATE\s+TABLE|return)\b/;

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

function sanitizeText(raw: string): string {
  if (!raw) return '';
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 0) continue;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) continue;
    out += raw[i];
  }
  return out;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 11.0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function findWidestYCut(boxes: TextRunBox[]): { found: boolean; cutY: number; gap: number } {
  const sorted = [...boxes].sort((a, b) => b.top - a.top);
  let coveredBottom = sorted[0].bottom;
  let bestGap = 0;
  let bestCutY = 0;

  for (let i = 1; i < sorted.length; i++) {
    const b = sorted[i];
    if (b.top < coveredBottom) {
      const gap = coveredBottom - b.top;
      if (gap > bestGap) {
        bestGap = gap;
        bestCutY = b.top + gap / 2;
      }
      coveredBottom = b.bottom;
    } else if (b.bottom < coveredBottom) {
      coveredBottom = b.bottom;
    }
  }

  return { found: bestGap > 0.5, cutY: bestCutY, gap: bestGap };
}

function hasMultiLineContentOnBothSides(
  boxes: TextRunBox[],
  cutX: number,
  medianHeight: number
): boolean {
  const left = boxes.filter((b) => (b.left + b.right) / 2 <= cutX);
  const right = boxes.filter((b) => (b.left + b.right) / 2 > cutX);
  if (left.length < 2 || right.length < 2) return false;

  const leftSpanY = Math.max(...left.map((b) => b.top)) - Math.min(...left.map((b) => b.bottom));
  const rightSpanY = Math.max(...right.map((b) => b.top)) - Math.min(...right.map((b) => b.bottom));
  const leftSpanX = Math.max(...left.map((b) => b.right)) - Math.min(...left.map((b) => b.left));
  const rightSpanX = Math.max(...right.map((b) => b.right)) - Math.min(...right.map((b) => b.left));

  return (
    leftSpanY > medianHeight * 1.4 &&
    rightSpanY > medianHeight * 1.4 &&
    leftSpanX >= 105.0 &&
    rightSpanX >= 105.0
  );
}

function findWidestColumnGutter(
  boxes: TextRunBox[],
  minGutterWidth: number,
  medianHeight: number
): { found: boolean; cutX: number; gap: number } {
  const sorted = [...boxes].sort((a, b) => a.left - b.left);
  let coveredRight = sorted[0].right;
  let bestGap = 0;
  let bestCutX = 0;

  for (let i = 1; i < sorted.length; i++) {
    const b = sorted[i];
    if (b.left > coveredRight) {
      const gap = b.left - coveredRight;
      if (gap >= minGutterWidth && gap > bestGap) {
        const candidateCutX = coveredRight + gap / 2;
        if (hasMultiLineContentOnBothSides(boxes, candidateCutX, medianHeight)) {
          bestGap = gap;
          bestCutX = candidateCutX;
        }
      }
      coveredRight = b.right;
    } else if (b.right > coveredRight) {
      coveredRight = b.right;
    }
  }

  return { found: bestGap >= minGutterWidth, cutX: bestCutX, gap: bestGap };
}

function partitionWithXyCut(
  boxes: TextRunBox[],
  medianHeight: number,
  columnStart: number
): LayoutSegment[] {
  if (boxes.length === 0) return [];
  if (boxes.length <= 2) {
    const sortedLeaf = [...boxes].sort((a, b) => {
      const band = Math.max(2.0, medianHeight * 0.5);
      const yDiff = Math.round(b.midY / band) - Math.round(a.midY / band);
      return yDiff !== 0 ? yDiff : a.left - b.left;
    });
    return [{ boxes: sortedLeaf, columnIndex: columnStart }];
  }

  const minY = Math.min(...boxes.map((b) => b.bottom));
  const maxY = Math.max(...boxes.map((b) => b.top));
  const regionHeight = maxY - minY;

  const gutterThreshold = Math.max(14.0, medianHeight * 1.35);
  const xCut =
    regionHeight > medianHeight * 2.1 && boxes.length >= 4
      ? findWidestColumnGutter(boxes, gutterThreshold, medianHeight)
      : { found: false, cutX: 0, gap: 0 };

  if (xCut.found) {
    const leftBoxes = boxes.filter((b) => (b.left + b.right) / 2 <= xCut.cutX);
    const rightBoxes = boxes.filter((b) => (b.left + b.right) / 2 > xCut.cutX);
    if (leftBoxes.length > 0 && rightBoxes.length > 0) {
      const leftSegs = partitionWithXyCut(leftBoxes, medianHeight, columnStart);
      const nextCol =
        leftSegs.length > 0 ? Math.max(...leftSegs.map((s) => s.columnIndex)) + 1 : columnStart + 1;
      const rightSegs = partitionWithXyCut(rightBoxes, medianHeight, nextCol);
      return [...leftSegs, ...rightSegs];
    }
  }

  const yCut = findWidestYCut(boxes);
  if (yCut.found && yCut.gap >= Math.max(1.0, medianHeight * 0.12)) {
    const topBoxes = boxes.filter((b) => b.midY >= yCut.cutY);
    const bottomBoxes = boxes.filter((b) => b.midY < yCut.cutY);
    if (topBoxes.length > 0 && bottomBoxes.length > 0) {
      return [
        ...partitionWithXyCut(topBoxes, medianHeight, columnStart),
        ...partitionWithXyCut(bottomBoxes, medianHeight, columnStart),
      ];
    }
  }

  const leafBoxes = [...boxes].sort((a, b) => {
    const band = Math.max(2.0, medianHeight * 0.5);
    const yDiff = Math.round(b.midY / band) - Math.round(a.midY / band);
    return yDiff !== 0 ? yDiff : a.left - b.left;
  });
  return [{ boxes: leafBoxes, columnIndex: columnStart }];
}

function groupIntoLines(
  boxes: TextRunBox[],
  pageNumber: number,
  columnIndex: number,
  medianHeight: number
): VisualLine[] {
  if (boxes.length === 0) return [];
  const lineTolerance = Math.max(2.5, medianHeight * 0.55);
  const ySorted = [...boxes].sort((a, b) => b.midY - a.midY || a.left - b.left);

  const groups: TextRunBox[][] = [];
  let current: TextRunBox[] = [ySorted[0]];
  let anchorMidY = ySorted[0].midY;

  for (let i = 1; i < ySorted.length; i++) {
    const b = ySorted[i];
    if (Math.abs(b.midY - anchorMidY) <= lineTolerance) {
      current.push(b);
      anchorMidY = current.reduce((sum, x) => sum + x.midY, 0) / current.length;
    } else {
      groups.push(current);
      current = [b];
      anchorMidY = b.midY;
    }
  }
  groups.push(current);

  return groups.map((group) => {
    const ordered = [...group].sort((a, b) => a.left - b.left);
    const rawRuns = ordered.map((x) => x.text);
    const lineMedH = computeMedian(ordered.map((x) => x.height));
    const gapCutoff = Math.max(16.0, lineMedH * 1.9);
    let gapCount = 0;
    for (let idx = 1; idx < ordered.length; idx++) {
      if (ordered[idx].left - ordered[idx - 1].right > gapCutoff) {
        gapCount++;
      }
    }
    const text = sanitizeText(rawRuns.join(' ').replace(/\s+/g, ' ').trim());
    return {
      pageNumber,
      columnIndex,
      text,
      wordCount: text.split(/\s+/).filter(Boolean).length,
      left: Math.min(...ordered.map((x) => x.left)),
      right: Math.max(...ordered.map((x) => x.right)),
      bottom: Math.min(...ordered.map((x) => x.bottom)),
      top: Math.max(...ordered.map((x) => x.top)),
      medianHeight: lineMedH,
      internalColumnGapCount: gapCount,
      blockType: 'paragraph',
      isMarginArtifact: false,
      startsListItem: false,
    };
  });
}

function endsWithSentencePunctuation(text: string): boolean {
  const trimmed = text.trimEnd();
  if (!trimmed) return false;
  const last = trimmed[trimmed.length - 1];
  return last === '.' || last === '!' || last === '?' || last === ':';
}

function isAllCapsHeading(text: string, wordCount: number): boolean {
  if (wordCount > 8 || text.length < 4 || text.length > 68) return false;
  let letters = 0;
  let upper = 0;
  for (const c of text) {
    if (!/[a-zA-Z]/.test(c)) continue;
    letters++;
    if (c === c.toUpperCase() && c !== c.toLowerCase()) upper++;
  }
  return letters >= 4 && upper === letters;
}

function isLikelyHeading(line: VisualLine, pageMedianHeight: number): boolean {
  const trimmed = line.text.trim();
  if (line.wordCount === 0 || line.wordCount > 14 || endsWithSentencePunctuation(trimmed)) {
    return false;
  }
  if (line.medianHeight >= pageMedianHeight * 1.15) return true;
  return isAllCapsHeading(trimmed, line.wordCount);
}

function isLikelyEquation(text: string, wordCount: number): boolean {
  if (EQUATION_NUM_REGEX.test(text)) return true;
  const hasMathSymbols = /[∑∫≈≤≥≠≡∂∇∞ΓΣΔλθη]/.test(text);
  if (hasMathSymbols && (text.includes('=') || text.includes('→') || wordCount <= 18)) {
    return true;
  }
  return text.includes('=') && wordCount <= 12 && !text.endsWith('.');
}

function looksLikeTabularRow(text: string): boolean {
  const tokens = text.split(/\s+/).filter(Boolean);
  const hasTelemetry = tokens.some(
    (tok) => /\d/.test(tok) || tok === 'PASS' || tok === 'FAIL' || tok === 'HIT' || tok === 'MISS'
  );
  return hasTelemetry && text.length <= 110;
}

function isLikelyCode(text: string): boolean {
  return (
    CODE_PREFIX_REGEX.test(text) ||
    text.includes('=>') ||
    text.includes('();') ||
    (text.includes('{') && text.includes('}')) ||
    text.includes('cudaHost')
  );
}

function isListItemStart(text: string): boolean {
  if (!text) return false;
  const first = text[0];
  if (first === '•' || first === '▪' || first === '▫' || first === '◦' || first === '‣') {
    return true;
  }
  if ((text.startsWith('- ') || text.startsWith('* ')) && text.length > 3) {
    return true;
  }
  return ORDERED_LIST_REGEX.test(text);
}

function markMarginArtifacts(frames: PageLayoutFrame[]): void {
  const marginSignatures = new Map<string, Set<number>>();
  const candidates: Array<{ line: VisualLine; key: string }> = [];

  for (const frame of frames) {
    for (const line of frame.orderedLines) {
      const normTop = (frame.displayHeight - line.top) / frame.displayHeight;
      const normBottom = (frame.displayHeight - line.bottom) / frame.displayHeight;
      const inTopMargin = normTop < 0.068;
      const inBottomMargin = normBottom > 0.932;

      if (!inTopMargin && !inBottomMargin) continue;

      const trimmed = line.text.trim();
      if (PAGINATION_REGEX.test(trimmed)) {
        line.isMarginArtifact = true;
        continue;
      }

      const band = inTopMargin ? 'TOP' : 'BOT';
      const sig = `${band}:${trimmed.toLowerCase().replace(/\d+/g, '#')}`;
      const set = marginSignatures.get(sig) ?? new Set<number>();
      set.add(frame.pageNumber);
      marginSignatures.set(sig, set);
      candidates.push({ line, key: sig });
    }
  }

  for (const { line, key } of candidates) {
    const pages = marginSignatures.get(key);
    if (pages && pages.size >= 2) {
      line.isMarginArtifact = true;
    }
  }
}

function classifyVisualLine(line: VisualLine, pageMedianHeight: number): void {
  const trimmed = line.text.trim();
  if (line.isMarginArtifact) {
    line.blockType = 'header_footer';
    return;
  }
  if (CAPTION_REGEX.test(trimmed)) {
    line.blockType = 'caption';
    return;
  }
  if (isLikelyEquation(trimmed, line.wordCount)) {
    line.blockType = 'equation';
    return;
  }
  if (isLikelyHeading(line, pageMedianHeight)) {
    line.blockType = 'heading';
    return;
  }
  if (
    line.internalColumnGapCount >= 2 ||
    (line.internalColumnGapCount >= 1 && line.wordCount >= 2 && looksLikeTabularRow(trimmed))
  ) {
    line.blockType = 'table';
    return;
  }
  if (isLikelyCode(trimmed)) {
    line.blockType = 'code';
    return;
  }
  if (isListItemStart(trimmed)) {
    line.blockType = 'list_item';
    line.startsListItem = true;
    return;
  }
  line.blockType = 'paragraph';
}

function normalizeRect(
  left: number,
  right: number,
  bottom: number,
  top: number,
  pageW: number,
  pageH: number,
  minSize: number
): { x: number; y: number; w: number; h: number } {
  const x = Number(clamp(left / pageW, 0, 1 - minSize).toFixed(4));
  const y = Number(clamp((pageH - top) / pageH, 0, 1 - minSize).toFixed(4));

  const rawW = Number(clamp((right - left) / pageW, minSize, 1).toFixed(4));
  const rawH = Number(clamp((top - bottom) / pageH, minSize, 1).toFixed(4));

  let w = Number(Math.min(rawW, Math.max(0, 1 - x)).toFixed(4));
  let h = Number(Math.min(rawH, Math.max(0, 1 - y)).toFixed(4));

  if (x + w > 1) w = Math.floor((1 - x) * 10000) / 10000;
  if (y + h > 1) h = Math.floor((1 - y) * 10000) / 10000;

  return {
    x,
    y,
    w: Math.max(0.001, w),
    h: Math.max(0.001, h),
  };
}

export async function extractPdfWithNodeParser(
  buffer: Buffer,
  documentId: string
): Promise<{ totalPages: number; chunks: DocumentChunkDto[] }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(buffer);
  const loadingTask = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  const totalPages = Math.max(1, pdf.numPages || 1);
  const pageFrames: PageLayoutFrame[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });
    const displayW = viewport.width > 0 ? viewport.width : 595.28;
    const displayH = viewport.height > 0 ? viewport.height : 841.89;

    const textContent = await page.getTextContent();
    const runBoxes: TextRunBox[] = [];

    for (const rawItem of textContent.items as Array<Record<string, unknown>>) {
      const rawStr = typeof rawItem.str === 'string' ? rawItem.str.trim() : '';
      const str = sanitizeText(rawStr);
      if (!str) continue;

      const transform = Array.isArray(rawItem.transform)
        ? (rawItem.transform as number[])
        : [12, 0, 0, 12, 0, 0];

      const a = transform[0] ?? 12;
      const b = transform[1] ?? 0;
      const tx = transform[4] ?? 0;
      const ty = transform[5] ?? 0;

      const rawH =
        typeof rawItem.height === 'number' && rawItem.height > 0
          ? rawItem.height
          : Math.max(1.0, Math.hypot(transform[2] ?? 0, transform[3] ?? 11));
      const rawW =
        typeof rawItem.width === 'number' && rawItem.width > 0
          ? rawItem.width
          : str.length * rawH * 0.5;

      const baselineLen = Math.hypot(a, b);
      const ux = baselineLen > 1e-6 ? a / baselineLen : 1;
      const uy = baselineLen > 1e-6 ? b / baselineLen : 0;

      // Corners of the glyph run in raw PDF user-space before CropBox & page rotation
      const xs = [
        tx,
        tx + rawW * ux,
        tx - rawH * uy,
        tx + rawW * ux - rawH * uy,
      ];
      const ys = [
        ty,
        ty + rawW * uy,
        ty + rawH * ux,
        ty + rawW * uy + rawH * ux,
      ];

      const rect = viewport.convertToViewportRectangle([
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
      ]);

      const domLeft = Math.min(rect[0], rect[2]);
      const domRight = Math.max(rect[0], rect[2]);
      const domTop = Math.min(rect[1], rect[3]);
      const domBottom = Math.max(rect[1], rect[3]);

      // Discard text boxes outside the CropBox display viewport
      if (domRight <= 0 || domLeft >= displayW || domBottom <= 0 || domTop >= displayH) {
        continue;
      }

      const left = clamp(domLeft, 0, displayW);
      const right = clamp(domRight, left, displayW);
      const bottom = clamp(displayH - domBottom, 0, displayH);
      const top = clamp(displayH - domTop, bottom, displayH);
      const height = Math.max(1.0, top - bottom);

      runBoxes.push({
        text: str,
        left,
        right,
        bottom,
        top,
        midY: (bottom + top) / 2,
        height,
      });
    }

    if (runBoxes.length === 0) continue;

    const medianHeight = computeMedian(runBoxes.map((box) => box.height));
    const orderedSegments = partitionWithXyCut(runBoxes, medianHeight, 0);

    const orderedLines: VisualLine[] = [];
    for (const seg of orderedSegments) {
      orderedLines.push(...groupIntoLines(seg.boxes, pageNum, seg.columnIndex, medianHeight));
    }

    pageFrames.push({
      pageNumber: pageNum,
      displayWidth: displayW,
      displayHeight: displayH,
      medianHeight,
      orderedLines,
    });
  }

  markMarginArtifacts(pageFrames);
  for (const frame of pageFrames) {
    for (const line of frame.orderedLines) {
      classifyVisualLine(line, frame.medianHeight);
    }
  }

  const chunks: DocumentChunkDto[] = [];
  let globalChunkIndex = 0;
  let globalCharCursor = 0;

  const finalizeChunk = (
    lines: VisualLine[],
    pageNumber: number,
    pageW: number,
    pageH: number
  ): DocumentChunkDto => {
    const chunkCharStart = globalCharCursor;
    const lineBboxes: LineBoundingBox[] = [];
    const textParts: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i > 0) globalCharCursor += 1;

      const lineStart = globalCharCursor;
      const lineEnd = lineStart + line.text.length;
      globalCharCursor = lineEnd;

      const normLine = normalizeRect(line.left, line.right, line.bottom, line.top, pageW, pageH, 0.004);
      lineBboxes.push({
        ...normLine,
        charStart: lineStart,
        charEnd: lineEnd,
      });

      textParts.push(line.text);
    }

    const chunkCharEnd = globalCharCursor;
    globalCharCursor += 1;

    const content = sanitizeText(textParts.join(' '));
    const minPdfX = Math.min(...lines.map((l) => l.left));
    const maxPdfX = Math.max(...lines.map((l) => l.right));
    const minPdfY = Math.min(...lines.map((l) => l.bottom));
    const maxPdfY = Math.max(...lines.map((l) => l.top));

    const order = globalChunkIndex++;
    return {
      id: crypto.randomUUID(),
      documentId,
      chunkIndex: order,
      readingOrder: order,
      columnIndex: lines[0].columnIndex,
      charStartIndex: chunkCharStart,
      charEndIndex: chunkCharEnd,
      blockType: lines[0].blockType,
      pageNumber,
      content,
      bbox: normalizeRect(minPdfX, maxPdfX, minPdfY, maxPdfY, pageW, pageH, 0.008),
      lineBboxes,
      tokenCount: Math.ceil(content.length / 4),
    };
  };

  for (const frame of pageFrames) {
    const targetMinWords = 45;
    const targetMaxWords = 130;
    let bucket: VisualLine[] = [];
    let bucketWords = 0;

    for (const line of frame.orderedLines) {
      if (bucket.length > 0) {
        const prevLine = bucket[bucket.length - 1];
        const leadType = bucket[0].blockType;
        const columnChanged = line.columnIndex !== prevLine.columnIndex;
        const verticalGap = prevLine.bottom - line.top;
        const paragraphBreak = verticalGap > frame.medianHeight * 0.75;
        const prevEndedSentence = endsWithSentencePunctuation(prevLine.text);

        const typeBoundary =
          line.blockType !== leadType &&
          !(leadType === 'list_item' && line.blockType === 'paragraph' && !paragraphBreak);

        const isolateSingleType =
          leadType === 'header_footer' ||
          leadType === 'equation' ||
          leadType === 'caption' ||
          (leadType === 'heading' && (paragraphBreak || bucket.length >= 2));

        const newListStarts = leadType === 'list_item' && line.startsListItem;

        const shouldFlush =
          columnChanged ||
          typeBoundary ||
          isolateSingleType ||
          newListStarts ||
          bucketWords >= targetMaxWords ||
          (bucketWords >= targetMinWords && (paragraphBreak || prevEndedSentence));

        if (shouldFlush) {
          chunks.push(
            finalizeChunk(bucket, frame.pageNumber, frame.displayWidth, frame.displayHeight)
          );
          bucket = [];
          bucketWords = 0;
        }
      }

      bucket.push(line);
      bucketWords += line.wordCount;
    }

    if (bucket.length > 0) {
      chunks.push(
        finalizeChunk(bucket, frame.pageNumber, frame.displayWidth, frame.displayHeight)
      );
    }
  }

  return { totalPages, chunks };
}

export function extractPlainTextChunks(
  textContent: string,
  documentId: string
): DocumentChunkDto[] {
  const normalized = sanitizeText(textContent).replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const chunks: DocumentChunkDto[] = [];
  let charCursor = 0;
  let yCursor = 0.06;

  paragraphs.forEach((para, idx) => {
    const rawTrimmed = para.trim();
    const clean = rawTrimmed.replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 1200);
    const start = charCursor;
    const end = start + clean.length;
    charCursor = end + 1;

    const h = Math.min(0.18, Math.max(0.04, Math.ceil(clean.length / 90) * 0.024));
    const y = clamp(yCursor, 0.05, 0.85);
    yCursor = y + h + 0.025 > 0.92 ? 0.06 : y + h + 0.025;
    const pageNumber = Math.floor(idx / 6) + 1;

    let blockType = 'paragraph';
    if (rawTrimmed.startsWith('#') || (clean.length < 70 && !endsWithSentencePunctuation(clean))) {
      blockType = 'heading';
    } else if (rawTrimmed.startsWith('```') || isLikelyCode(clean)) {
      blockType = 'code';
    } else if (isListItemStart(clean)) {
      blockType = 'list_item';
    } else if (isLikelyEquation(clean, clean.split(/\s+/).length)) {
      blockType = 'equation';
    } else if (CAPTION_REGEX.test(clean)) {
      blockType = 'caption';
    }

    chunks.push({
      id: crypto.randomUUID(),
      documentId,
      chunkIndex: idx,
      readingOrder: idx,
      columnIndex: 0,
      charStartIndex: start,
      charEndIndex: end,
      blockType,
      pageNumber,
      content: clean,
      bbox: {
        x: 0.07,
        y: Number(y.toFixed(4)),
        w: 0.86,
        h: Number(h.toFixed(4)),
      },
      lineBboxes: [
        {
          x: 0.07,
          y: Number(y.toFixed(4)),
          w: 0.86,
          h: Number(h.toFixed(4)),
          charStart: start,
          charEnd: end,
        },
      ],
      tokenCount: Math.ceil(clean.length / 4),
    });
  });

  return chunks;
}
