import crypto from 'node:crypto';
import type {
  DocumentChunkDto,
  LineBoundingBox,
  PageMetricDto,
  SpanBoundingBox,
} from '@/types/document';

interface TextRunBox {
  text: string;
  left: number;
  right: number;
  bottom: number;
  top: number;
  midY: number;
  height: number;
}

interface RawRow {
  runs: TextRunBox[];
  left: number;
  right: number;
  bottom: number;
  top: number;
  midY: number;
  medianHeight: number;
  internalGapCount: number;
  text: string;
}

interface VisualLine {
  pageNumber: number;
  columnIndex: number;
  runs: TextRunBox[];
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

const LIGATURE_AND_SPACE_MAP: Record<string, string> = {
  '\u00A0': ' ',
  '\u2007': ' ',
  '\u202F': ' ',
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
  '\uFB05': 'st',
  '\uFB06': 'st',
};

function sanitizeText(raw: string): string {
  if (!raw) return '';
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const code = ch.charCodeAt(0);
    if (code === 0 || code === 0x00ad || (code >= 0x200b && code <= 0x200d) || code === 0xfeff) {
      continue;
    }
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) continue;
    out += LIGATURE_AND_SPACE_MAP[ch] ?? ch;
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

  const minColWidth = Math.max(82.0, medianHeight * 8.5);
  return (
    leftSpanY > medianHeight * 1.4 &&
    rightSpanY > medianHeight * 1.4 &&
    leftSpanX >= minColWidth &&
    rightSpanX >= minColWidth
  );
}

function isMultiCellTabularRow(gapCount: number, wordCount: number, text: string): boolean {
  const trimmed = text.trim();
  if (gapCount >= 1 && wordCount >= 2 && looksLikeTabularRow(trimmed)) {
    return true;
  }
  if (gapCount >= 2) {
    const avgWordsPerCell = wordCount / (gapCount + 1);
    return avgWordsPerCell <= 2.6;
  }
  return false;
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

function attachScriptFragments(groups: TextRunBox[][], medianHeight: number): void {
  if (groups.length <= 1) return;

  const attached = new Array<boolean>(groups.length).fill(false);
  const scriptMaxH = medianHeight * 0.78;
  const maxXGap = Math.max(14.0, medianHeight * 1.35);

  for (let i = 0; i < groups.length; i++) {
    const frag = groups[i];
    if (frag.length === 0 || frag.length > 3) continue;

    let fragCharLen = 0;
    let fragMaxH = 0;
    let fragLeft = Number.POSITIVE_INFINITY;
    let fragRight = Number.NEGATIVE_INFINITY;
    let fragBottom = Number.POSITIVE_INFINITY;
    let fragTop = Number.NEGATIVE_INFINITY;

    for (const w of frag) {
      fragCharLen += w.text.length;
      if (w.height > fragMaxH) fragMaxH = w.height;
      if (w.left < fragLeft) fragLeft = w.left;
      if (w.right > fragRight) fragRight = w.right;
      if (w.bottom < fragBottom) fragBottom = w.bottom;
      if (w.top > fragTop) fragTop = w.top;
    }

    if (fragCharLen > 12 || fragMaxH > scriptMaxH) continue;

    const fragMidY = frag.reduce((s, w) => s + w.midY, 0) / frag.length;
    let bestHostIdx = -1;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let hIdx = 0; hIdx < groups.length; hIdx++) {
      if (hIdx === i || attached[hIdx]) continue;
      const host = groups[hIdx];
      if (host.length === 0) continue;

      let hostMaxH = 0;
      for (const hw of host) {
        if (hw.height > hostMaxH) hostMaxH = hw.height;
      }
      if (hostMaxH <= fragMaxH * 1.15 || hostMaxH <= scriptMaxH) continue;

      let minWordGapX = Number.POSITIVE_INFINITY;
      let matchesAnyWordVertically = false;

      for (const hw of host) {
        const dx =
          fragLeft > hw.right
            ? fragLeft - hw.right
            : hw.left > fragRight
              ? hw.left - fragRight
              : 0;
        if (dx > maxXGap) continue;

        const vPad = Math.max(2.0, hw.height * 0.30);
        const overlapsVert = fragBottom <= hw.top + vPad && fragTop >= hw.bottom - vPad;
        const midClose = Math.abs(fragMidY - hw.midY) <= Math.max(4.0, hw.height * 0.95);
        if (!overlapsVert || !midClose) continue;

        matchesAnyWordVertically = true;
        if (dx < minWordGapX) minWordGapX = dx;
      }

      if (!matchesAnyWordVertically) continue;

      const hostMain = host.filter((w) => w.height >= fragMaxH * 1.15);
      const baseWords = hostMain.length > 0 ? hostMain : [host[0]];
      const hostMidY = baseWords.reduce((s, w) => s + w.midY, 0) / baseWords.length;
      const score = minWordGapX * 2.0 + Math.abs(fragMidY - hostMidY);
      if (score < bestScore) {
        bestScore = score;
        bestHostIdx = hIdx;
      }
    }

    if (bestHostIdx >= 0) {
      groups[bestHostIdx].push(...frag);
      attached[i] = true;
    }
  }

  for (let i = groups.length - 1; i >= 0; i--) {
    if (attached[i]) groups.splice(i, 1);
  }
}

function groupRawRows(boxes: TextRunBox[], medianHeight: number): RawRow[] {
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

  // Attach mathematical sub/superscript & inline citation fragments to adjacent host lines
  attachScriptFragments(groups, medianHeight);

  return groups
    .map((group) => {
      const ordered = [...group].sort((a, b) => a.left - b.left);
      const lineMedH = computeMedian(ordered.map((x) => x.height));
      const gapCutoff = Math.max(16.0, lineMedH * 1.9);
      let gapCount = 0;
      for (let idx = 1; idx < ordered.length; idx++) {
        if (ordered[idx].left - ordered[idx - 1].right > gapCutoff) {
          gapCount++;
        }
      }
      const text = ordered.map((x) => x.text).join(' ');
      return {
        runs: ordered,
        left: Math.min(...ordered.map((x) => x.left)),
        right: Math.max(...ordered.map((x) => x.right)),
        bottom: Math.min(...ordered.map((x) => x.bottom)),
        top: Math.max(...ordered.map((x) => x.top)),
        midY: ordered.reduce((sum, x) => sum + x.midY, 0) / ordered.length,
        medianHeight: lineMedH,
        internalGapCount: gapCount,
        text,
      };
    })
    .sort((a, b) => b.midY - a.midY || a.left - b.left);
}

function rowBridgesX(row: RawRow, cutX: number, minGutterWidth: number): boolean {
  let maxLeftRight = -Infinity;
  let minRightLeft = Infinity;
  let hasLeft = false;
  let hasRight = false;

  for (const b of row.runs) {
    if (b.left <= cutX && b.right >= cutX) {
      return true;
    }
    const mid = (b.left + b.right) / 2;
    if (mid <= cutX) {
      hasLeft = true;
      if (b.right > maxLeftRight) maxLeftRight = b.right;
    } else {
      hasRight = true;
      if (b.left < minRightLeft) minRightLeft = b.left;
    }
  }

  if (!hasLeft || !hasRight) return false;
  return minRightLeft - maxLeftRight < minGutterWidth;
}

function isLongProseBothSides(row: RawRow, cutX: number): boolean {
  const leftWords = row.runs.filter((b) => (b.left + b.right) / 2 <= cutX).length;
  const rightWords = row.runs.filter((b) => (b.left + b.right) / 2 > cutX).length;
  return leftWords >= 4 && rightWords >= 4;
}

function measureSplitGapAtX(row: RawRow, cutX: number): number | null {
  let maxLeftRight = -Infinity;
  let minRightLeft = Infinity;
  let hasLeft = false;
  let hasRight = false;

  for (const b of row.runs) {
    const mid = (b.left + b.right) / 2;
    if (mid <= cutX) {
      hasLeft = true;
      if (b.right > maxLeftRight) maxLeftRight = b.right;
    } else {
      hasRight = true;
      if (b.left < minRightLeft) minRightLeft = b.left;
    }
  }

  return hasLeft && hasRight ? minRightLeft - maxLeftRight : null;
}

function findBandCutSplittingSpanningContent(
  rows: RawRow[],
  medianHeight: number,
  minGutterWidth: number
): { found: boolean; cutY: number } {
  if (rows.length < 3) return { found: false, cutY: 0 };

  const candidateCuts: number[] = [];
  for (const row of rows) {
    if (isMultiCellTabularRow(row.internalGapCount, row.runs.length, row.text)) continue;
    const rowMinGap = Math.max(minGutterWidth, row.medianHeight * 1.65);
    for (let i = 1; i < row.runs.length; i++) {
      const gap = row.runs[i].left - row.runs[i - 1].right;
      if (gap >= rowMinGap) {
        candidateCuts.push((row.runs[i - 1].right + row.runs[i].left) / 2);
      }
    }
  }
  if (candidateCuts.length === 0) return { found: false, cutY: 0 };

  candidateCuts.sort((a, b) => a - b);
  const dedupedCuts: number[] = [];
  for (const cx of candidateCuts) {
    if (dedupedCuts.length === 0 || cx - dedupedCuts[dedupedCuts.length - 1] > 12.0) {
      dedupedCuts.push(cx);
    }
  }

  let bestCutX = 0;
  let bestAxisScore = 0;

  for (const cutX of dedupedCuts) {
    const nonBridgingBoxes: TextRunBox[] = [];
    let splitRows = 0;
    let minSplitGap = Infinity;

    for (const row of rows) {
      const rowIsTable =
        isMultiCellTabularRow(row.internalGapCount, row.runs.length, row.text) &&
        !isLongProseBothSides(row, cutX);

      if (!rowBridgesX(row, cutX, minGutterWidth) && !rowIsTable) {
        const gap = measureSplitGapAtX(row, cutX);
        if (gap !== null) {
          splitRows++;
          if (gap < minSplitGap) minSplitGap = gap;
        }
        nonBridgingBoxes.push(...row.runs);
      }
    }

    if (splitRows >= 2 && hasMultiLineContentOnBothSides(nonBridgingBoxes, cutX, medianHeight)) {
      const clampedMinGap = !Number.isFinite(minSplitGap)
        ? minGutterWidth
        : Math.min(minSplitGap, 160.0);
      const axisScore = splitRows * 20.0 + clampedMinGap;
      if (axisScore > bestAxisScore) {
        bestAxisScore = axisScore;
        bestCutX = cutX;
      }
    }
  }

  if (bestAxisScore <= 0) return { found: false, cutY: 0 };

  const isBandBarrier = rows.map((r) => rowBridgesX(r, bestCutX, minGutterWidth));
  const looksTabular = rows.map(
    (r) =>
      isMultiCellTabularRow(r.internalGapCount, r.runs.length, r.text) &&
      !isLongProseBothSides(r, bestCutX)
  );

  let idx = 0;
  while (idx < rows.length) {
    if (!looksTabular[idx]) {
      idx++;
      continue;
    }
    let end = idx;
    while (end + 1 < rows.length && looksTabular[end + 1]) end++;
    if (end - idx + 1 >= 2) {
      for (let k = idx; k <= end; k++) isBandBarrier[k] = true;
    }
    idx = end + 1;
  }

  for (let i = rows.length - 2; i >= 0; i--) {
    if (!isBandBarrier[i] && isBandBarrier[i + 1] && CAPTION_REGEX.test(rows[i].text.trim())) {
      isBandBarrier[i] = true;
    }
  }

  for (let i = 0; i < rows.length - 1; i++) {
    if (isBandBarrier[i] !== isBandBarrier[i + 1]) {
      const gap = rows[i].bottom - rows[i + 1].top;
      if (gap >= -medianHeight * 0.25) {
        return { found: true, cutY: (rows[i].bottom + rows[i + 1].top) / 2 };
      }
    }
  }

  return { found: false, cutY: 0 };
}

function isMultiColumnTableRegion(
  rows: RawRow[],
  cutX: number,
  medianHeight: number
): boolean {
  if (rows.length < 2) return false;

  let sharedBaselineRows = 0;
  let threePlusColRows = 0;
  let tabularTelemetryRows = 0;
  const leftCounts: number[] = [];
  const rightCounts: number[] = [];

  for (const row of rows) {
    const left = row.runs.filter((b) => (b.left + b.right) / 2 <= cutX);
    const right = row.runs.filter((b) => (b.left + b.right) / 2 > cutX);
    if (left.length > 0 && right.length > 0) {
      const leftMidY = left.reduce((s, b) => s + b.midY, 0) / left.length;
      const rightMidY = right.reduce((s, b) => s + b.midY, 0) / right.length;
      if (Math.abs(leftMidY - rightMidY) <= Math.max(3.0, medianHeight * 0.4)) {
        sharedBaselineRows++;
        leftCounts.push(left.length);
        rightCounts.push(right.length);
        if (row.internalGapCount >= 2) threePlusColRows++;
        if (looksLikeTabularRow(row.text)) tabularTelemetryRows++;
      }
    }
  }

  if (sharedBaselineRows < 2 || sharedBaselineRows < rows.length * 0.65) {
    return false;
  }

  const medLeft = computeMedian(leftCounts);
  const medRight = computeMedian(rightCounts);

  if (
    threePlusColRows >= Math.max(2, Math.ceil(sharedBaselineRows * 0.6)) &&
    medLeft <= 4 &&
    medRight <= 4
  ) {
    return true;
  }

  return (
    medLeft <= 3 &&
    medRight <= 3 &&
    tabularTelemetryRows >= Math.ceil(sharedBaselineRows * 0.5)
  );
}

function partitionWithXyCut(
  boxes: TextRunBox[],
  medianHeight: number,
  columnStart: number
): LayoutSegment[] {
  if (boxes.length === 0) return [];
  const rawRows = groupRawRows(boxes, medianHeight);
  if (boxes.length <= 2 || rawRows.length <= 1) {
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

  const bandCut = findBandCutSplittingSpanningContent(rawRows, medianHeight, gutterThreshold);
  if (bandCut.found) {
    const topBoxes = boxes.filter((b) => b.midY >= bandCut.cutY);
    const bottomBoxes = boxes.filter((b) => b.midY < bandCut.cutY);
    if (topBoxes.length > 0 && bottomBoxes.length > 0) {
      return [
        ...partitionWithXyCut(topBoxes, medianHeight, columnStart),
        ...partitionWithXyCut(bottomBoxes, medianHeight, columnStart),
      ];
    }
  }

  const xCut =
    regionHeight > medianHeight * 2.1 && boxes.length >= 4
      ? findWidestColumnGutter(boxes, gutterThreshold, medianHeight)
      : { found: false, cutX: 0, gap: 0 };

  if (xCut.found && !isMultiColumnTableRegion(rawRows, xCut.cutX, medianHeight)) {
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
  return groupRawRows(boxes, medianHeight).map((row) => ({
    pageNumber,
    columnIndex,
    runs: row.runs,
    text: row.text,
    wordCount: row.runs.length,
    left: row.left,
    right: row.right,
    bottom: row.bottom,
    top: row.top,
    medianHeight: row.medianHeight,
    internalColumnGapCount: row.internalGapCount,
    blockType: 'paragraph',
    isMarginArtifact: false,
    startsListItem: false,
  }));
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
  if (
    line.wordCount === 0 ||
    line.wordCount > 14 ||
    endsWithSentencePunctuation(trimmed) ||
    trimmed.endsWith(';') ||
    trimmed.includes('=') ||
    isLikelyCode(trimmed)
  ) {
    return false;
  }
  if (line.medianHeight >= pageMedianHeight * 1.15) return true;
  return isAllCapsHeading(trimmed, line.wordCount);
}

const SPECIAL_MATH_REGEX = /[∑∫≈≤≥≠≡∂∇∞ΓΣΔλθη]/;

function isLikelyEquation(text: string, wordCount: number): boolean {
  if (EQUATION_NUM_REGEX.test(text)) return true;
  if (SPECIAL_MATH_REGEX.test(text) && (text.includes('=') || text.includes('→') || wordCount <= 18)) {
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
  if (
    EQUATION_NUM_REGEX.test(trimmed) ||
    (SPECIAL_MATH_REGEX.test(trimmed) && (trimmed.includes('=') || trimmed.includes('→') || line.wordCount <= 18))
  ) {
    line.blockType = 'equation';
    return;
  }
  if (isLikelyHeading(line, pageMedianHeight)) {
    line.blockType = 'heading';
    return;
  }
  if (isMultiCellTabularRow(line.internalColumnGapCount, line.wordCount, trimmed)) {
    line.blockType = 'table';
    return;
  }
  if (isLikelyCode(trimmed)) {
    line.blockType = 'code';
    return;
  }
  if (isLikelyEquation(trimmed, line.wordCount)) {
    line.blockType = 'equation';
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

/** Text items end at the baseline, so boxes reach down by this share of the line height for descenders. */
const DESCENDER_SHARE = 0.21;

const withDescenders = (bottom: number, top: number) => bottom - (top - bottom) * DESCENDER_SHARE;

export async function extractPdfWithNodeParser(
  buffer: Buffer,
  documentId: string
): Promise<{ totalPages: number; pageMetrics: PageMetricDto[]; chunks: DocumentChunkDto[] }> {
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
  const pageMetrics: PageMetricDto[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });
    const displayW = viewport.width > 0 ? viewport.width : 595.28;
    const displayH = viewport.height > 0 ? viewport.height : 841.89;
    const rotation = ((Number(page.rotate ?? 0) % 360) + 360) % 360;
    pageMetrics.push({
      pageNumber: pageNum,
      width: Number(displayW.toFixed(2)),
      height: Number(displayH.toFixed(2)),
      aspectRatio: Number((displayW / Math.max(1.0, displayH)).toFixed(4)),
      orientation: displayW > displayH ? 'landscape' : 'portrait',
      rotation,
    });

    const textContent = await page.getTextContent();
    const runBoxes: TextRunBox[] = [];

    for (const rawItem of textContent.items as Array<Record<string, unknown>>) {
      const rawUntrimmed = typeof rawItem.str === 'string' ? rawItem.str : '';
      const rawSanitized = sanitizeText(rawUntrimmed);
      if (!rawSanitized.trim()) continue;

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
          : rawSanitized.trim().length * rawH * 0.5;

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
      const midY = (bottom + top) / 2;

      const tokens: Array<{ text: string; start: number; end: number }> = [];
      const tokenRegex = /\S+/g;
      let match: RegExpExecArray | null;
      while ((match = tokenRegex.exec(rawSanitized)) !== null) {
        tokens.push({
          text: match[0],
          start: match.index,
          end: match.index + match[0].length,
        });
      }

      if (tokens.length === 1 && tokens[0].text.length === rawSanitized.length) {
        runBoxes.push({
          text: tokens[0].text,
          left,
          right,
          bottom,
          top,
          midY,
          height,
        });
      } else {
        const totalLen = Math.max(1, rawSanitized.length);
        const spanW = Math.max(1.0, right - left);
        for (const tok of tokens) {
          const tokLeft = clamp(left + (tok.start / totalLen) * spanW, 0, displayW);
          const tokRight = clamp(
            Math.max(tokLeft + 1.0, left + (tok.end / totalLen) * spanW),
            tokLeft,
            displayW
          );
          runBoxes.push({
            text: tok.text,
            left: tokLeft,
            right: tokRight,
            bottom,
            top,
            midY,
            height,
          });
        }
      }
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
      let spanCursor = lineStart;
      const spans: SpanBoundingBox[] = [];
      for (let wIdx = 0; wIdx < line.runs.length; wIdx++) {
        const run = line.runs[wIdx];
        if (wIdx > 0) spanCursor += 1;
        const spanStart = spanCursor;
        const spanEnd = spanStart + run.text.length;
        spanCursor = spanEnd;
        const normSpan = normalizeRect(run.left, run.right, withDescenders(run.bottom, run.top), run.top, pageW, pageH, 0.002);
        spans.push({
          ...normSpan,
          charStart: spanStart,
          charEnd: spanEnd,
        });
      }

      const lineEnd = lineStart + line.text.length;
      globalCharCursor = lineEnd;

      const normLine = normalizeRect(line.left, line.right, withDescenders(line.bottom, line.top), line.top, pageW, pageH, 0.004);
      lineBboxes.push({
        ...normLine,
        charStart: lineStart,
        charEnd: lineEnd,
        spans,
      });

      textParts.push(line.text);
    }

    const chunkCharEnd = globalCharCursor;
    globalCharCursor += 1;

    const content = sanitizeText(textParts.join(' '));
    const minPdfX = Math.min(...lines.map((l) => l.left));
    const maxPdfX = Math.max(...lines.map((l) => l.right));
    const minPdfY = Math.min(...lines.map((l) => withDescenders(l.bottom, l.top)));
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
        // Paragraphs far apart on the page stay separate, so a highlight never spans the space between them.
        const distant = verticalGap > frame.medianHeight * 2.0;

        const shouldFlush =
          columnChanged ||
          distant ||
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

  return { totalPages, pageMetrics, chunks };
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

    const boxX = 0.07;
    const boxY = Number(y.toFixed(4));
    const boxW = 0.86;
    const boxH = Number(h.toFixed(4));
    const cleanLen = Math.max(1, clean.length);
    const spans: SpanBoundingBox[] = [];
    const spanRegex = /\S+/g;
    let tokMatch: RegExpExecArray | null;
    while ((tokMatch = spanRegex.exec(clean)) !== null) {
      const sx = Number(clamp(boxX + (tokMatch.index / cleanLen) * boxW, 0, 0.999).toFixed(4));
      const rawSw = (tokMatch[0].length / cleanLen) * boxW;
      const sw = Number(Math.max(0.001, Math.min(1 - sx, rawSw)).toFixed(4));
      spans.push({
        x: sx,
        y: boxY,
        w: sw,
        h: boxH,
        charStart: start + tokMatch.index,
        charEnd: start + tokMatch.index + tokMatch[0].length,
      });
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
        x: boxX,
        y: boxY,
        w: boxW,
        h: boxH,
      },
      lineBboxes: [
        {
          x: boxX,
          y: boxY,
          w: boxW,
          h: boxH,
          charStart: start,
          charEnd: end,
          spans,
        },
      ],
      tokenCount: Math.ceil(clean.length / 4),
    });
  });

  return chunks;
}
