import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildPdfBuffer, emitSentenceWords, emitWords } from './lib/pdf-fixture';
import { extractPdfWithNodeParser } from '@/lib/node-pdf-parser';
import {
  computeDeterministicEmbedding,
  HASHED_MODEL,
  rankCandidates,
  searchHybridInMemoryCorpus,
} from '@/lib/hybrid-search';
import type {
  BoundingBox,
  CoordinateCacheDto,
  DocumentChunkDto,
  HybridSearchResponseDto,
} from '@/types/document';

function assertBoxValid(box: BoundingBox, label: string): void {
  assert.ok(box.x >= 0, `${label}: x=${box.x} < 0`);
  assert.ok(box.y >= 0, `${label}: y=${box.y} < 0`);
  assert.ok(box.w > 0, `${label}: w=${box.w} <= 0`);
  assert.ok(box.h > 0, `${label}: h=${box.h} <= 0`);
  assert.ok(box.x + box.w <= 1.0005, `${label}: x+w=${box.x + box.w} > 1`);
  assert.ok(box.y + box.h <= 1.0005, `${label}: y+h=${box.y + box.h} > 1`);
}

function assertChunkInvariants(chunks: DocumentChunkDto[], fixtureName: string): void {
  for (const chunk of chunks) {
    assertBoxValid(chunk.bbox, `${fixtureName} chunk#${chunk.chunkIndex}`);
    assert.ok(chunk.charEndIndex > chunk.charStartIndex);
    for (const lb of chunk.lineBboxes ?? []) {
      assertBoxValid(lb, `${fixtureName} chunk#${chunk.chunkIndex} line`);
      assert.ok(lb.charStart >= chunk.charStartIndex && lb.charEnd <= chunk.charEndIndex);
      assert.ok((lb.spans?.length ?? 0) > 0, `${fixtureName} missing line spans`);
      let prevEnd = lb.charStart - 1;
      for (const sp of lb.spans ?? []) {
        assertBoxValid(sp, `${fixtureName} chunk#${chunk.chunkIndex} span`);
        assert.ok(sp.charStart >= lb.charStart && sp.charEnd <= lb.charEnd);
        assert.ok(sp.charEnd > sp.charStart && sp.charStart > prevEnd);
        prevEnd = sp.charEnd;
        const slice = chunk.content.slice(sp.charStart - chunk.charStartIndex, sp.charEnd - chunk.charStartIndex);
        assert.equal(slice.length, sp.charEnd - sp.charStart);
        assert.ok(slice.trim().length > 0);
      }
    }
  }
}

async function isDotnetApiUp(baseUrl: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${baseUrl}/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

async function parseViaDotnetApi(
  baseUrl: string,
  buffer: Buffer,
  fileName: string
): Promise<CoordinateCacheDto | null> {
  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(buffer)], { type: 'application/pdf' }), fileName);
  const upRes = await fetch(`${baseUrl}/api/v1/documents/upload-batch`, {
    method: 'POST',
    body: form,
  });
  assert.equal(upRes.status, 200, `.NET upload failed for ${fileName}`);
  const batch = (await upRes.json()) as {
    results?: Array<{ status: string; document?: { id: string } }>;
  };
  const docId = batch.results?.[0]?.document?.id;
  if (!docId) return null;

  try {
    const coordRes = await fetch(`${baseUrl}/api/v1/documents/${docId}/coordinates`);
    assert.equal(coordRes.status, 200);
    return (await coordRes.json()) as CoordinateCacheDto;
  } finally {
    await fetch(`${baseUrl}/api/v1/documents/${docId}`, { method: 'DELETE' });
  }
}

function buildRotationFixture(rotate: number): Buffer {
  const mediaBox: [number, number, number, number] = [0, 0, 595, 842];
  const cropBox: [number, number, number, number] = [40, 50, 560, 790];
  let contentStream = '';

  if (rotate === 0) {
    contentStream = [
      emitSentenceWords('1. Upright Heading', 80, 720, 14),
      emitSentenceWords('Body paragraph sits cleanly below heading inside CropBox.', 80, 560, 10),
      emitWords([{ text: 'OUTSIDE_CROPBOX', x: 10, y: 10, fontSize: 10 }]),
    ].join('\n');
  } else if (rotate === 90) {
    contentStream = emitWords([
      { text: '1. Rotated 90 Heading', x: 95, y: 160, fontSize: 14, matrix: '0 1 -1 0' },
      { text: 'Body paragraph sits cleanly below rotated heading inside CropBox.', x: 260, y: 160, fontSize: 10, matrix: '0 1 -1 0' },
      { text: 'OUTSIDE_CROPBOX', x: 10, y: 10, fontSize: 10, matrix: '0 1 -1 0' },
    ]);
  } else if (rotate === 180) {
    contentStream = emitWords([
      { text: '1. Rotated 180 Heading', x: 480, y: 120, fontSize: 14, matrix: '-1 0 0 -1' },
      { text: 'Body paragraph sits cleanly below inverted heading inside CropBox.', x: 480, y: 280, fontSize: 10, matrix: '-1 0 0 -1' },
      { text: 'OUTSIDE_CROPBOX', x: 10, y: 10, fontSize: 10, matrix: '-1 0 0 -1' },
    ]);
  } else {
    contentStream = emitWords([
      { text: '1. Rotated 270 Heading', x: 490, y: 620, fontSize: 14, matrix: '0 -1 1 0' },
      { text: 'Body paragraph sits cleanly below rotated heading inside CropBox.', x: 320, y: 620, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'OUTSIDE_CROPBOX', x: 10, y: 10, fontSize: 10, matrix: '0 -1 1 0' },
    ]);
  }

  return buildPdfBuffer([{ contentStream, mediaBox, cropBox, rotate }]);
}

async function main() {
  const coreApiUrl = process.env.CORE_API_URL || 'http://localhost:5000';
  const dotnetAvailable = await isDotnetApiUp(coreApiUrl);
  if (dotnetAvailable) {
    const health = (await (await fetch(`${coreApiUrl}/health`)).json()) as { embeddingModel?: string };
    assert.equal(health.embeddingModel, HASHED_MODEL, 'Start the API without EMBEDDING_MODEL: this check compares the built-in vectors');
  }
  let passedCases = 0;

  // 1. Rotation & CropBox suite (0, 90, 180, 270)
  for (const rotate of [0, 90, 180, 270]) {
    const token = `parity-${Date.now()}-${rotate}`;
    const pdf = buildRotationFixture(rotate);
    const nodeParsed = await extractPdfWithNodeParser(pdf, crypto.randomUUID());
    assertChunkInvariants(nodeParsed.chunks, `rotate-${rotate}`);
    assert.ok(!nodeParsed.chunks.some((c) => c.content.includes('OUTSIDE_CROPBOX')));

    const nodeHead = nodeParsed.chunks.find((c) => c.blockType === 'heading');
    const nodeBody = nodeParsed.chunks.find((c) => c.blockType === 'paragraph');
    assert.ok(nodeHead && nodeBody, `rotate-${rotate}: missing heading/paragraph in Node`);
    assert.ok(nodeHead.bbox.y < nodeBody.bbox.y, `rotate-${rotate}: heading should be above body`);
    assert.ok(nodeHead.readingOrder < nodeBody.readingOrder);

    if (dotnetAvailable) {
      const dotnetData = await parseViaDotnetApi(coreApiUrl, pdf, `${token}-rot-${rotate}.pdf`);
      assert.ok(dotnetData?.boundsVerified);
      const netHead = dotnetData!.chunks.find((c) => c.blockType === 'heading');
      const netBody = dotnetData!.chunks.find((c) => c.blockType === 'paragraph');
      assert.ok(netHead && netBody);
      assert.ok(
        Math.abs(netHead.bbox.y - nodeHead.bbox.y) <= 0.05,
        `rotate-${rotate}: heading Y parity delta too wide (${netHead.bbox.y} vs ${nodeHead.bbox.y})`
      );
      assert.ok(Math.abs(netBody.bbox.y - nodeBody.bbox.y) <= 0.05);
    }
    passedCases++;
  }

  // 2. Mixed academic layout (Heading + 2-col prose + Caption + Protected Table)
  {
    const cs = [
      emitSentenceWords('VERITAS Spatial Layout Architecture', 125, 765, 14),
      emitSentenceWords('Left column establishes reading.', 48, 705, 9),
      emitSentenceWords('Deterministic bounds keep left.', 48, 687, 9),
      emitSentenceWords('Each subpixel token stays bounded.', 48, 669, 9),
      emitSentenceWords('Right column tracks char offsets.', 335, 705, 9),
      emitSentenceWords('Gutter detection splits columns.', 335, 687, 9),
      emitSentenceWords('Citations lock amber spans.', 335, 669, 9),
      emitSentenceWords('Table 1: Dual Engine Benchmark Matrix', 48, 615, 9),
      emitWords([
        { text: 'Engine', x: 52, y: 588 },
        { text: 'Latency', x: 255, y: 588 },
        { text: 'Status', x: 435, y: 588 },
        { text: 'PdfPig', x: 52, y: 570 },
        { text: '4.2ms', x: 255, y: 570 },
        { text: 'PASS', x: 435, y: 570 },
        { text: 'PdfJs', x: 52, y: 552 },
        { text: '5.8ms', x: 255, y: 552 },
        { text: 'PASS', x: 435, y: 552 },
      ]),
    ].join('\n');

    const pdf = buildPdfBuffer([{ contentStream: cs, mediaBox: [0, 0, 595, 842] }]);
    const nodeParsed = await extractPdfWithNodeParser(pdf, crypto.randomUUID());
    assertChunkInvariants(nodeParsed.chunks, 'mixed-2col-table');

    const head = nodeParsed.chunks.find((c) => c.blockType === 'heading');
    const left = nodeParsed.chunks.find((c) => c.content.includes('subpixel'));
    const right = nodeParsed.chunks.find((c) => c.content.includes('offsets'));
    const cap = nodeParsed.chunks.find((c) => c.blockType === 'caption');
    const tbl = nodeParsed.chunks.find((c) => c.blockType === 'table');

    assert.ok(head && left && right && cap && tbl);
    assert.ok(head.readingOrder < left.readingOrder);
    assert.ok(left.readingOrder < right.readingOrder);
    assert.ok(right.readingOrder < cap.readingOrder);
    assert.ok(cap.readingOrder < tbl.readingOrder);
    assert.equal(tbl.lineBboxes?.length, 3);
    assert.ok(tbl.content.includes('4.2ms') && tbl.content.includes('PASS'));

    if (dotnetAvailable) {
      const dotnetData = await parseViaDotnetApi(coreApiUrl, pdf, `parity-${Date.now()}-mixed.pdf`);
      assert.ok(dotnetData?.boundsVerified);
      assert.equal(dotnetData!.columnCount, 2);
      const netTbl = dotnetData!.chunks.find((c) => c.blockType === 'table');
      assert.ok(netTbl && netTbl.lineBboxes?.length === 3);
      assert.ok(Math.abs(netTbl.bbox.y - tbl.bbox.y) <= 0.04);
    }
    passedCases++;
  }

  // 3. 3-Column Academic Proceedings layout
  {
    const cs = [
      emitSentenceWords('Three Column Proceedings', 160, 770, 14),
      emitSentenceWords('Col one line alpha beta.', 45, 710, 8),
      emitSentenceWords('Col one wraps sentence.', 45, 694, 8),
      emitSentenceWords('Col one third line here.', 45, 678, 8),
      emitSentenceWords('Col two middle narrative.', 225, 710, 8),
      emitSentenceWords('Col two second sentence.', 225, 694, 8),
      emitSentenceWords('Col two third sentence.', 225, 678, 8),
      emitSentenceWords('Col three closing proofs.', 405, 710, 8),
      emitSentenceWords('Col three next theorem.', 405, 694, 8),
      emitSentenceWords('Col three verified end.', 405, 678, 8),
    ].join('\n');

    const pdf = buildPdfBuffer([{ contentStream: cs, mediaBox: [0, 0, 595, 842] }]);
    const nodeParsed = await extractPdfWithNodeParser(pdf, crypto.randomUUID());
    assertChunkInvariants(nodeParsed.chunks, 'three-col');

    const c1 = nodeParsed.chunks.find((c) => c.content.includes('Col one'));
    const c2 = nodeParsed.chunks.find((c) => c.content.includes('Col two'));
    const c3 = nodeParsed.chunks.find((c) => c.content.includes('Col three'));
    assert.ok(c1 && c2 && c3);
    assert.ok(c1.columnIndex < c2.columnIndex && c2.columnIndex < c3.columnIndex);
    assert.ok(c1.readingOrder < c2.readingOrder && c2.readingOrder < c3.readingOrder);

    if (dotnetAvailable) {
      const dotnetData = await parseViaDotnetApi(coreApiUrl, pdf, `parity-${Date.now()}-3col.pdf`);
      assert.ok(dotnetData?.boundsVerified);
      assert.equal(dotnetData!.columnCount, 3);
    }
    passedCases++;
  }

  // 4. Multi-page margin isolation + code vs equation precedence + 8 block types
  {
    const p1 = [
      emitSentenceWords('VERITAS Research Header', 48, 805, 9),
      emitSentenceWords('1. Architecture Overview', 48, 725, 13),
      emitSentenceWords('R(t) = Σ(B_k) / T_DMA (4.2)', 48, 675, 10),
      emitSentenceWords('const latencyMs = computeRrf(60);', 48, 640, 10),
      emitSentenceWords('- Deterministic line span extraction', 48, 605, 10),
      emitSentenceWords('Figure 1: Memory ring buffer topology', 48, 570, 9),
      emitSentenceWords('Page 1', 275, 25, 9),
    ].join('\n');

    const p2 = [
      emitSentenceWords('VERITAS Research Header', 48, 805, 9),
      emitSentenceWords('Continuing empirical evaluation in standard body paragraph prose across page two.', 48, 720, 10),
      emitSentenceWords('Page 2', 275, 25, 9),
    ].join('\n');

    const pdf = buildPdfBuffer([
      { contentStream: p1, mediaBox: [0, 0, 595, 842] },
      { contentStream: p2, mediaBox: [0, 0, 595, 842] },
    ]);
    const nodeParsed = await extractPdfWithNodeParser(pdf, crypto.randomUUID());
    assertChunkInvariants(nodeParsed.chunks, 'multipage-types');

    const nodeTypes = new Set(nodeParsed.chunks.map((c) => c.blockType));
    for (const expected of ['header_footer', 'heading', 'equation', 'code', 'list_item', 'caption', 'paragraph']) {
      assert.ok(nodeTypes.has(expected), `Node missing expected blockType=${expected}`);
    }

    if (dotnetAvailable) {
      const dotnetData = await parseViaDotnetApi(coreApiUrl, pdf, `parity-${Date.now()}-types.pdf`);
      assert.ok(dotnetData?.boundsVerified);
      const netTypes = new Set(dotnetData!.chunks.map((c) => c.blockType));
      for (const expected of ['header_footer', 'heading', 'equation', 'code', 'list_item', 'caption', 'paragraph']) {
        assert.ok(netTypes.has(expected), `.NET missing expected blockType=${expected}`);
      }
    }
    passedCases++;
  }

  // 5. Empty/scanned blank PDF handling
  {
    const blankPdf = buildPdfBuffer([{ contentStream: 'q Q', mediaBox: [0, 0, 595, 842] }]);
    const nodeParsed = await extractPdfWithNodeParser(blankPdf, crypto.randomUUID());
    assert.equal(nodeParsed.chunks.length, 0);
    assert.equal(nodeParsed.pageMetrics.length, 1);
    assert.equal(nodeParsed.pageMetrics[0].orientation, 'portrait');
    passedCases++;
  }

  // 6. Week 2 Day 4 parity: ligature canonicalization + sub/superscript attachment + rotated landscape pageMetrics
  {
    const cs = [
      'BT /F1 14 Tf 0 1 -1 0 90 90 Tm (1. Formula & Ligature Matrix) Tj ET',
      // Equation E = x^2 + B_k = 0 rotated 90 CW (display X ~ Y, display top->bottom ~ X)
      'BT /F1 12 Tf 0 1 -1 0 160 90 Tm (E) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 106 Tm (=) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 120 Tm (x) Tj ET',
      'BT /F1 7 Tf 0 1 -1 0 155 129 Tm (2) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 140 Tm (+) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 154 Tm (B) Tj ET',
      'BT /F1 7 Tf 0 1 -1 0 163 164 Tm (k) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 176 Tm (=) Tj ET',
      'BT /F1 12 Tf 0 1 -1 0 160 190 Tm (0) Tj ET',
      // Ligatures & soft-hyphen via ToUnicode CMap
      'BT /F1 11 Tf 0 1 -1 0 225 90 Tm <816E64> Tj ET',
      'BT /F1 11 Tf 0 1 -1 0 225 130 Tm <8D7578> Tj ET',
      'BT /F1 11 Tf 0 1 -1 0 225 170 Tm <636FAD6F7264696E617465> Tj ET',
    ].join('\n');

    const pdf = buildPdfBuffer([{ contentStream: cs, mediaBox: [0, 0, 595, 842], rotate: 90 }], true);
    const nodeParsed = await extractPdfWithNodeParser(pdf, crypto.randomUUID());
    assertChunkInvariants(nodeParsed.chunks, 'day4-metrics-ligatures');

    assert.equal(nodeParsed.pageMetrics.length, 1);
    const pm = nodeParsed.pageMetrics[0];
    assert.equal(pm.orientation, 'landscape');
    assert.equal(pm.rotation, 90);
    assert.ok(pm.aspectRatio > 1.35, `Expected landscape ratio, got ${pm.aspectRatio}`);

    const nodeFull = nodeParsed.chunks.map((c) => c.content).join(' ');
    assert.ok(nodeFull.includes('find') && nodeFull.includes('flux') && nodeFull.includes('coordinate'));
    assert.ok(nodeParsed.chunks.some((c) => c.blockType === 'equation' && c.content.includes('E = x') && c.content.includes('B k')));

    if (dotnetAvailable) {
      const dotnetData = await parseViaDotnetApi(coreApiUrl, pdf, `parity-${Date.now()}-day4.pdf`);
      assert.ok(dotnetData?.boundsVerified);
      const netFull = dotnetData!.chunks.map((c) => c.content).join(' ');
      assert.ok(netFull.includes('find') && netFull.includes('flux') && netFull.includes('coordinate'));
      assert.ok(dotnetData!.chunks.some((c) => c.blockType === 'equation' && c.content.includes('E = x') && c.content.includes('B k')));
      assert.equal(dotnetData!.pageMetrics?.[0]?.orientation, 'landscape');
      assert.equal(dotnetData!.pageMetrics?.[0]?.rotation, 90);
    }
    passedCases++;
  }

  // 7. Week 2 Day 5 parity: Mixed Portrait (non-zero CropBox origin) + Rotate 270 Landscape (2-col) + Blank Page
  {
    const p1PortraitCrop = emitWords([{ text: 'OriginShiftVerified', x: 140, y: 580, fontSize: 12 }]);
    const p2Landscape270 = emitWords([
      { text: 'Landscape', x: 500, y: 760, fontSize: 14, matrix: '0 -1 1 0' },
      { text: 'Matrix', x: 500, y: 685, fontSize: 14, matrix: '0 -1 1 0' },
      { text: 'Left', x: 430, y: 760, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'column', x: 430, y: 738, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'prose', x: 430, y: 700, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'stays', x: 430, y: 670, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'Alpha', x: 412, y: 760, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'data', x: 412, y: 730, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'cleanly', x: 412, y: 705, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'here.', x: 412, y: 668, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'Right', x: 430, y: 380, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'column', x: 430, y: 352, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'metrics', x: 430, y: 314, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'stay', x: 430, y: 276, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'Beta', x: 412, y: 380, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'values', x: 412, y: 354, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'ordered', x: 412, y: 318, fontSize: 10, matrix: '0 -1 1 0' },
      { text: 'here.', x: 412, y: 278, fontSize: 10, matrix: '0 -1 1 0' },
    ]);

    const pdf = buildPdfBuffer([
      { contentStream: p1PortraitCrop, mediaBox: [0, 0, 595, 842], cropBox: [100, 100, 500, 700], rotate: 0 },
      { contentStream: p2Landscape270, mediaBox: [0, 0, 595, 842], rotate: 270 },
      { contentStream: 'q Q', mediaBox: [0, 0, 595, 842], rotate: 0 },
    ]);

    const nodeParsed = await extractPdfWithNodeParser(pdf, crypto.randomUUID());
    assertChunkInvariants(nodeParsed.chunks, 'day5-mixed-crop-rot270');
    assert.equal(nodeParsed.pageMetrics.length, 3);
    assert.equal(nodeParsed.pageMetrics[0].orientation, 'portrait');
    assert.equal(nodeParsed.pageMetrics[0].width, 400);
    assert.equal(nodeParsed.pageMetrics[1].orientation, 'landscape');
    assert.equal(nodeParsed.pageMetrics[1].rotation, 270);
    assert.equal(nodeParsed.pageMetrics[2].orientation, 'portrait');
    assert.ok(!nodeParsed.chunks.some((c) => c.pageNumber === 3));

    const p1Chunk = nodeParsed.chunks.find((c) => c.pageNumber === 1 && c.content.includes('OriginShiftVerified'));
    assert.ok(p1Chunk && p1Chunk.bbox.x < 0.16, `Expected non-zero CropBox origin shift, got x=${p1Chunk?.bbox.x}`);
    assert.ok(nodeParsed.chunks.some((c) => c.pageNumber === 2 && c.columnIndex >= 1));

    if (dotnetAvailable) {
      const dotnetData = await parseViaDotnetApi(coreApiUrl, pdf, `parity-${Date.now()}-day5.pdf`);
      assert.ok(dotnetData?.boundsVerified);
      assert.equal(dotnetData!.pageMetrics?.length, 3);
      assert.equal(dotnetData!.pageMetrics?.[0]?.width, 400);
      assert.equal(dotnetData!.pageMetrics?.[1]?.orientation, 'landscape');
      assert.equal(dotnetData!.pageMetrics?.[1]?.rotation, 270);
      const netP1 = dotnetData!.chunks.find((c) => c.pageNumber === 1);
      assert.ok(netP1 && netP1.bbox.x < 0.16, `Expected .NET CropBox origin shift, got x=${netP1?.bbox.x}`);
    }
    passedCases++;
  }

  // 8. Week 3 Day 1 parity: Hybrid Retrieval RRF (k=60, HNSW Dense Cosine + BM25 tsvector) & 1536d FNV-1a Embedding Parity
  {
    const cs = [
      emitSentenceWords('1. Systems Technical Monograph', 48, 760, 13),
      emitSentenceWords(
        'The CUDA host allocator eliminates runtime page locking faults with zero-copy DMA transfers.',
        48,
        720,
        10
      ),
      emitSentenceWords(
        'HTTP cache control headers validate stale responses using immutable ETag tokens.',
        48,
        660,
        10
      ),
    ].join('\n');

    const pdf = buildPdfBuffer([{ contentStream: cs, mediaBox: [0, 0, 595, 842] }]);
    const docId = crypto.randomUUID();
    const parsed = await extractPdfWithNodeParser(pdf, docId);
    assert.ok(parsed.chunks.length >= 2);

    const queryText = 'CUDA pinned host allocator DMA ring buffer';
    const nodeRes = searchHybridInMemoryCorpus(
      parsed.chunks.map((c) => ({ chunk: c, documentName: 'hybrid-parity.pdf' })),
      { query: queryText, denseWeight: 0.65, topK: 10 }
    );
    assert.equal(nodeRes.rrfK, 60);
    assert.ok(nodeRes.candidates.length >= 2);
    assert.ok(
      nodeRes.candidates[0].chunk.content.includes('CUDA host allocator'),
      `Expected CUDA chunk #1 in Node RRF, got: ${nodeRes.candidates[0].chunk.content}`
    );
    assert.ok(nodeRes.candidates[0].rrfScore > nodeRes.candidates[1].rrfScore);
    assert.ok(nodeRes.candidates[0].denseScore > 0.2);
    assert.ok(nodeRes.candidates[0].sparseScore > 0);

    if (dotnetAvailable) {
      const form = new FormData();
      form.append(
        'files',
        new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }),
        `parity-${Date.now()}-hybrid.pdf`
      );
      const upRes = await fetch(`${coreApiUrl}/api/v1/documents/upload-batch`, {
        method: 'POST',
        body: form,
      });
      assert.equal(upRes.status, 200);
      const batch = (await upRes.json()) as {
        results?: Array<{ document?: { id: string } }>;
      };
      const uploadedId = batch.results?.[0]?.document?.id;
      assert.ok(uploadedId);

      try {
        // 1) Server-side computed 1536d embedding + PostgreSQL HNSW + tsvector GIN
        const searchRes = await fetch(`${coreApiUrl}/api/v1/hybridsearch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: queryText,
            denseWeight: 0.65,
            topK: 10,
            documentId: uploadedId,
          }),
        });
        assert.equal(searchRes.status, 200);
        const dotnetSearch = (await searchRes.json()) as HybridSearchResponseDto;
        assert.equal(dotnetSearch.rrfK, 60);
        assert.ok(dotnetSearch.candidates.length >= 2);
        assert.ok(
          dotnetSearch.candidates[0].chunk.content.includes('CUDA host allocator'),
          `Expected CUDA chunk #1 in .NET HNSW+TSV RRF, got: ${dotnetSearch.candidates[0].chunk.content}`
        );
        assert.ok(dotnetSearch.candidates[0].denseScore > 0.2);
        assert.ok(dotnetSearch.candidates[0].sparseScore > 0);

        // 2) Cross-engine FNV-1a 1536d float bit-parity check: pass Node embedding explicitly
        const nodeQueryVec = computeDeterministicEmbedding(queryText);
        const searchWithNodeVecRes = await fetch(`${coreApiUrl}/api/v1/hybridsearch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: queryText,
            embedding: nodeQueryVec,
            denseWeight: 0.65,
            topK: 10,
            documentId: uploadedId,
          }),
        });
        assert.equal(searchWithNodeVecRes.status, 200);
        const dotnetNodeVec = (await searchWithNodeVecRes.json()) as HybridSearchResponseDto;
        const scoreDelta = Math.abs(
          dotnetSearch.candidates[0].denseScore - dotnetNodeVec.candidates[0].denseScore
        );
        assert.ok(
          scoreDelta < 1e-4,
          `Expected C#/TS deterministic 1536d vector parity, delta=${scoreDelta}`
        );

        // 3) Reranker & blockTypes filter parity check
        const rerankedRes = await fetch(`${coreApiUrl}/api/v1/hybridsearch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: queryText,
            denseWeight: 0.65,
            topK: 10,
            documentId: uploadedId,
            blockTypes: ['paragraph'],
            enableRerank: true,
          }),
        });
        assert.equal(rerankedRes.status, 200);
        const dotnetReranked = (await rerankedRes.json()) as HybridSearchResponseDto;
        assert.equal(dotnetReranked.reranked, true);
        assert.ok(dotnetReranked.candidates.length >= 1);
        assert.ok(
          dotnetReranked.candidates.every((c) => c.chunk.blockType.toLowerCase() === 'paragraph'),
          'Expected blockTypes=paragraph filter on .NET 9'
        );
        assert.ok((dotnetReranked.candidates[0].rerankScore ?? 0) > 0);
      } finally {
        await fetch(`${coreApiUrl}/api/v1/documents/${uploadedId}`, { method: 'DELETE' });
      }
    }
    passedCases++;
  }

  // 12. Node.js Second-Stage Reranker & blockTypes deterministic parity check
  {
    const { searchHybridInMemoryCorpus } = await import('../src/lib/hybrid-search');
    const corpusChunks = [
      {
        documentName: 'rerank.pdf',
        chunk: {
          id: 'c-scatter',
          documentId: 'doc-r',
          chunkIndex: 0,
          pageNumber: 1,
          content: 'Many fields exist while pinned hardware and ring components operate separately.',
          bbox: { x: 0.1, y: 0.2, w: 0.5, h: 0.05 },
          tokenCount: 11,
          charStartIndex: 0,
          charEndIndex: 79,
          readingOrder: 0,
          columnIndex: 0,
          blockType: 'paragraph',
        },
      },
      {
        documentName: 'rerank.pdf',
        chunk: {
          id: 'c-phrase',
          documentId: 'doc-r',
          chunkIndex: 1,
          pageNumber: 2,
          content: 'Pinned memory ring buffer transfers avoid kernel page faults.',
          bbox: { x: 0.1, y: 0.3, w: 0.5, h: 0.05 },
          tokenCount: 9,
          charStartIndex: 80,
          charEndIndex: 140,
          readingOrder: 1,
          columnIndex: 0,
          blockType: 'code',
        },
      },
    ];
    const rerankOn = searchHybridInMemoryCorpus(corpusChunks, {
      query: 'pinned memory ring buffer',
      denseWeight: 65,
      topK: 10,
      enableRerank: true,
    });
    assert.equal(rerankOn.reranked, true);
    assert.equal(rerankOn.rerankerModel, 'veritas-cross-proximity-v1');
    assert.equal(rerankOn.candidates[0].chunk.id, 'c-phrase');
    assert.ok((rerankOn.candidates[0].rerankScore ?? 0) > (rerankOn.candidates[1].rerankScore ?? 0));
    assert.ok(rerankOn.candidates[0].matchedTerms?.includes('buffer'));

    const codeFiltered = searchHybridInMemoryCorpus(corpusChunks, {
      query: 'pinned memory ring buffer',
      denseWeight: 65,
      topK: 10,
      blockTypes: ['code'],
      enableRerank: false,
    });
    assert.equal(codeFiltered.reranked, false);
    assert.equal(codeFiltered.candidates.length, 1);
    assert.equal(codeFiltered.candidates[0].chunk.id, 'c-phrase');
    passedCases++;
  }

  // 13. Final source selection: cap, dedupe, page furniture, and rerank before the Top-K cut
  {
    const makeEntry = (index: number, content: string, blockType = 'paragraph') => ({
      documentName: 'sources.pdf',
      chunk: {
        id: `s-${index}`,
        documentId: 'doc-s',
        chunkIndex: index,
        pageNumber: 1,
        content,
        bbox: { x: 0.1, y: 0.2, w: 0.5, h: 0.05 },
        tokenCount: 8,
        charStartIndex: index * 100,
        charEndIndex: index * 100 + content.length,
        readingOrder: index,
        columnIndex: 0,
        blockType,
      },
    });
    const corpus = [
      ...Array.from({ length: 9 }, (_, i) => makeEntry(i, `Pinned memory note number ${i} about buffers.`)),
      makeEntry(9, 'pinned memory  note number 0 about buffers.'),
      makeEntry(10, 'Pinned memory buffers', 'header_footer'),
    ];
    const res = searchHybridInMemoryCorpus(corpus, { query: 'pinned memory buffers', topK: 40 });
    assert.equal(res.candidates.length, 11);
    assert.equal(res.sourceChunkIds?.length, 5, 'default source limit is 5');
    assert.ok(!res.sourceChunkIds.includes('s-10'), 'page furniture must not become a source');
    assert.ok(!(res.sourceChunkIds.includes('s-0') && res.sourceChunkIds.includes('s-9')), 'duplicate source');
    const three = searchHybridInMemoryCorpus(corpus, { query: 'pinned memory buffers', sourceLimit: 3 });
    assert.equal(three.sourceChunkIds.length, 3);

    const filler = Array.from({ length: 5 }, (_, i) => ({
      ...makeEntry(i, `Unrelated filler ${i}`),
      rank: i + 1,
      score: 0.9,
    }));
    const exact = { ...makeEntry(6, 'The pinned memory ring buffer is reused.'), rank: 6, score: 0.8 };
    const ranked = rankCandidates([...filler, exact], [], 'pinned memory ring buffer', { denseWeight: 1, topK: 3 });
    assert.deepEqual([ranked.length, ranked[0].chunk.id], [3, 's-6']);

    const stop = searchHybridInMemoryCorpus(
      [makeEntry(0, 'The log is written to disk before the page.'), makeEntry(1, 'Why is the sky the colour it is?')],
      { query: 'Why is the log written before the page?' }
    );
    assert.deepEqual(stop.candidates[0].matchedTerms, ['log', 'written', 'before', 'page']);
    assert.equal(stop.candidates.find((c) => c.chunk.id === 's-1')?.sparseRank, null, 'stop words must not score');

    const phrase = searchHybridInMemoryCorpus(
      [makeEntry(0, 'The rate of change is measured.'), makeEntry(1, 'The change rate is measured.')],
      { query: 'How is the rate of change computed?' }
    );
    const score = (id: string) => phrase.candidates.find((c) => c.chunk.id === id)?.rerankScore ?? 0;
    assert.ok(score('s-0') > score('s-1') + 0.1, 'phrase with stop words must still count');

    for (const bad of ['abc', null]) {
      const res2 = searchHybridInMemoryCorpus(corpus, {
        query: 'pinned memory buffers',
        sourceLimit: bad as unknown as number,
      });
      assert.equal(res2.sourceChunkIds.length, 5, `sourceLimit=${bad} must fall back to the default`);
    }

    if (dotnetAvailable) {
      const paragraphs = Array.from({ length: 4 }, (_, i) =>
        [
          emitSentenceWords(`${i + 1}. Study Heading ${i + 1}`, 48, 770 - i * 150, 14),
          emitSentenceWords(`Pinned memory buffers appear in study number ${i + 1} of this series.`, 48, 720 - i * 150, 10),
        ].join('\n')
      ).join('\n');
      const pdf = buildPdfBuffer([{ contentStream: paragraphs, mediaBox: [0, 0, 595, 842] }]);
      const form = new FormData();
      form.append(
        'files',
        new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }),
        `parity-${Date.now()}-sources.pdf`
      );
      const upRes = await fetch(`${coreApiUrl}/api/v1/documents/upload-batch`, { method: 'POST', body: form });
      const batch = (await upRes.json()) as { results?: Array<{ document?: { id: string } }> };
      const documentId = batch.results?.[0]?.document?.id;
      assert.ok(documentId);
      try {
        const query = 'pinned memory buffers study number 4';
        const netRes = await fetch(`${coreApiUrl}/api/v1/hybridsearch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, documentId }),
        });
        const net = (await netRes.json()) as HybridSearchResponseDto;
        const parsed = await extractPdfWithNodeParser(pdf, crypto.randomUUID());
        const node = searchHybridInMemoryCorpus(
          parsed.chunks.map((chunk) => ({ chunk, documentName: 'sources.pdf' })),
          { query }
        );
        const topSource = (r: HybridSearchResponseDto) =>
          r.candidates.find((c) => c.chunk.id === r.sourceChunkIds[0])?.chunk.content;
        assert.equal(net.sourceChunkIds.length, 5);
        assert.equal(node.sourceChunkIds.length, 5);
        assert.equal(topSource(net), topSource(node));
      } finally {
        await fetch(`${coreApiUrl}/api/v1/documents/${documentId}`, { method: 'DELETE' });
      }
    }
    passedCases++;
  }

  // 14. A search can be limited to a chosen set of documents
  {
    const stamp = Date.now();
    const texts = ['alpha', 'beta', 'gamma'].map(
      (name) => `The shared quorum protocol is described in the ${name} report of run ${stamp}.`
    );
    const corpus = texts.map((content, i) => ({
      documentName: `${i}.pdf`,
      chunk: {
        id: `m-${i}`,
        documentId: `doc-${i}`,
        chunkIndex: 0,
        pageNumber: 1,
        content,
        bbox: { x: 0.1, y: 0.2, w: 0.5, h: 0.05 },
        tokenCount: 10,
        charStartIndex: 0,
        charEndIndex: content.length,
        readingOrder: 0,
        columnIndex: 0,
        blockType: 'paragraph',
      },
    }));
    const found = (documentIds: string[] | null) =>
      searchHybridInMemoryCorpus(corpus, { query: 'shared quorum protocol', documentIds })
        .candidates.map((c) => c.chunk.documentId)
        .sort();
    assert.deepEqual(found(['doc-0', 'doc-2']), ['doc-0', 'doc-2']);
    assert.deepEqual(found([]), ['doc-0', 'doc-1', 'doc-2']);

    if (dotnetAvailable) {
      const form = new FormData();
      texts.forEach((text, i) =>
        form.append('files', new Blob([`# Report\n\n${text}`], { type: 'text/markdown' }), `parity-${stamp}-${i}.md`)
      );
      const upRes = await fetch(`${coreApiUrl}/api/v1/documents/upload-batch`, { method: 'POST', body: form });
      const batch = (await upRes.json()) as { results?: Array<{ document?: { id: string } }> };
      const ids = (batch.results ?? []).map((r) => r.document?.id ?? '');
      assert.equal(ids.filter(Boolean).length, 3);
      try {
        const res = await fetch(`${coreApiUrl}/api/v1/hybridsearch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'shared quorum protocol', documentIds: [ids[0], ids[2]] }),
        });
        const data = (await res.json()) as HybridSearchResponseDto;
        assert.deepEqual(
          [...new Set(data.candidates.map((c) => c.chunk.documentId))].sort(),
          [ids[0], ids[2]].sort()
        );
      } finally {
        await Promise.all(ids.map((id) => fetch(`${coreApiUrl}/api/v1/documents/${id}`, { method: 'DELETE' })));
      }
    }
    passedCases++;
  }

  // 15. Boxes cover descenders, far-apart paragraphs stay apart, and roomy line spacing does not split one
  {
    const line = (text: string, y: number) => `BT /F1 12 Tf 1 0 0 1 60 ${y} Tm (${text}) Tj ET`;
    const sentence = 'the pinned buffer stays resident while the queue is drained';
    const roomy = Array.from({ length: 8 }, (_, i) => line(`${sentence} and then`, 760 - i * 18));
    const pdf = buildPdfBuffer([
      {
        contentStream: [...roomy, line('Gypsy query pages apply.', 300)].join('\n'),
        mediaBox: [0, 0, 595, 842],
      },
    ]);
    const check = (chunks: DocumentChunkDto[], engine: string) => {
      assert.equal(chunks.length, 2, `${engine}: one roomy paragraph and one distant line, got ${chunks.length}`);
      const last = chunks[1].bbox;
      // Baseline is 300pt above the page bottom; descenders reach about 2.5pt below it.
      assert.ok(last.y + last.h >= (842 - 300 + 2.2) / 842, `${engine}: descenders are outside the box`);
      assert.ok(last.y <= (842 - 300 - 8) / 842, `${engine}: ascenders are outside the box`);
    };
    check((await extractPdfWithNodeParser(pdf, crypto.randomUUID())).chunks, 'Node.js');
    if (dotnetAvailable) {
      const form = new FormData();
      form.append('files', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), `parity-${Date.now()}-boxes.pdf`);
      const upRes = await fetch(`${coreApiUrl}/api/v1/documents/upload-batch`, { method: 'POST', body: form });
      const batch = (await upRes.json()) as { results?: Array<{ document?: { id: string } }> };
      const id = batch.results?.[0]?.document?.id;
      assert.ok(id);
      try {
        check((await (await fetch(`${coreApiUrl}/api/v1/documents/${id}/chunks`)).json()) as DocumentChunkDto[], '.NET');
      } finally {
        await fetch(`${coreApiUrl}/api/v1/documents/${id}`, { method: 'DELETE' });
      }
    }
    passedCases++;
  }

  // 16. Private documents: what the .NET API shows an owner, another user and a guest, in every route.
  // scripts/tests/document-access.test.ts asks the Node.js engine the same.
  if (dotnetAvailable) {
    const owner = crypto.randomUUID();
    const stranger = crypto.randomUUID();
    const others = [stranger, null];
    const as = (user: string | null, path: string, init: RequestInit = {}) =>
      fetch(`${coreApiUrl}/api/v1/${path}`, { ...init, headers: { ...init.headers, ...(user ? { 'X-Veritas-User': user } : {}) } });
    const upload = async (user: string | null, name: string, content: Buffer) => {
      const form = new FormData();
      form.append('files', new Blob([new Uint8Array(content)]), name);
      const res = await as(user, 'documents/upload-batch', { method: 'POST', body: form });
      return ((await res.json()) as { results: Array<{ status: string; document: { id: string; isPrivate: boolean } }> }).results[0];
    };
    const search = async (user: string | null, query: string, options: object = {}) => {
      const body = JSON.stringify({ query, topK: 10, ...options });
      const res = await as(user, 'hybridsearch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      return ((await res.json()) as HybridSearchResponseDto).candidates.map((c) => c.chunk.documentId);
    };

    const token = `quokka${Date.now()}`;
    const pdf = buildPdfBuffer([
      { contentStream: emitSentenceWords(`The ${token} ledger lists every private payment.`, 60, 700, 10), mediaBox: [0, 0, 595, 842] },
    ]);
    // More passages than a search considers, all closer to the question than the shared one
    const crowd = Array.from({ length: 300 }, (_, i) => `${token} ledger payment note ${i}.`).join('\n\n');
    const sharedText = `Among many other things this shared page also mentions the ${token} once, next to unrelated words.`;
    const secret = await upload(owner, `${token}.pdf`, pdf);
    const crowded = await upload(owner, `${token}-crowd.md`, Buffer.from(crowd));
    const shared = await upload(null, `${token}-shared.md`, Buffer.from(sharedText));
    const copy = await upload(stranger, `${token}.pdf`, pdf);
    const id = secret.document.id;
    try {
      assert.deepEqual([secret.status, secret.document.isPrivate, shared.document.isPrivate], ['indexed', true, false]);
      assert.deepEqual([copy.status, copy.document.id === id], ['indexed', false], 'another owner gets a copy');
      assert.equal((await upload(owner, 'again.pdf', pdf)).document.id, id, 'the same owner gets a duplicate');

      for (const [user, status] of [[owner, 200], [stranger, 404], [null, 404]] as const) {
        for (const route of ['', '/chunks', '/coordinates', '/coordinates?pageNumber=1'])
          assert.equal((await as(user, `documents/${id}${route}`)).status, status, `${route || 'open'} as ${user}`);
        assert.equal((await as(user, `documents/${id}/reparse`, { method: 'POST' })).status, status, 'reparse');
        for (const list of ['documents', 'documents/summary']) {
          const text = await (await as(user, list)).text();
          assert.equal(text.includes(id), status === 200, list);
          assert.ok(text.includes(shared.document.id) && !text.includes(owner), `${list} names no owner`);
        }
      }
      for (const denseWeight of [0, 0.65, 1]) {
        const query = `${token} ledger payment`;
        assert.ok((await search(owner, query, { denseWeight, documentIds: [id] })).includes(id));
        for (const user of others) {
          const found = await search(user, query, { denseWeight });
          assert.ok(!found.includes(id) && !found.includes(crowded.document.id), `search ${denseWeight}`);
          assert.ok(found.includes(shared.document.id), `private passages crowd out a shared one at weight ${denseWeight}`);
          assert.deepEqual(await search(user, query, { denseWeight, documentIds: [id] }), [], 'only a foreign document');
          assert.deepEqual(await search(user, query, { denseWeight, documentId: id }), []);
        }
      }
      for (const user of others) assert.equal((await as(user, `documents/${id}`, { method: 'DELETE' })).status, 404);
      assert.equal((await as(owner, `documents/${id}`)).status, 200, 'still there');
      assert.equal((await as('someone', 'documents')).status, 400, 'a malformed user is refused, not taken for a guest');
    } finally {
      for (const [user, doc] of [[owner, secret], [owner, crowded], [null, shared], [stranger, copy]] as const)
        assert.equal((await as(user, `documents/${doc.document.id}`, { method: 'DELETE' })).status, 200);
    }
    passedCases++;
  }

  console.log(
    JSON.stringify({
      status: 'PARITY_PASSED',
      casesVerified: passedCases,
      enginesChecked: dotnetAvailable ? ['Node.js pdfjs-dist', '.NET 9 PdfPig API'] : ['Node.js pdfjs-dist'],
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
