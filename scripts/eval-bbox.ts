/** Measures how closely each engine's chunk boxes match 120 paragraphs of known position. */
import { writeFile } from 'node:fs/promises';
import { extractPdfWithNodeParser } from '../src/lib/node-pdf-parser';
import { buildBboxDocuments, type BboxDocument } from './lib/bbox-cases';
import { coverage, iou, type Box } from './lib/bbox-metrics';

const API = process.env.CORE_API_URL || 'http://localhost:5000';

interface Chunk {
  content: string;
  bbox: Box;
  lineBboxes?: Array<Box & { charStart: number; charEnd: number }>;
}

/** The box around one paragraph's own lines, wherever chunking put them. */
function lineUnion(chunk: Chunk, marker: string, lineCount: number): Box | null {
  const all = chunk.lineBboxes ?? [];
  if (all.length === 0) return null;
  // Line offsets count from the start of the document; the first line is the chunk's first character.
  const at = chunk.content.indexOf(marker) + all[0].charStart;
  const first = all.findIndex((l) => at >= l.charStart && at < l.charEnd);
  if (first === -1) return null;
  const boxes = all.slice(first, first + lineCount);
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

async function parseNode(doc: BboxDocument): Promise<Chunk[]> {
  return (await extractPdfWithNodeParser(doc.pdf, crypto.randomUUID())).chunks;
}

async function parseDotnet(doc: BboxDocument): Promise<Chunk[]> {
  const form = new FormData();
  const name = `bbox-${Date.now()}-${doc.layout}-${doc.fontSize}.pdf`;
  form.append('files', new Blob([new Uint8Array(doc.pdf)], { type: 'application/pdf' }), name);
  const upload = await fetch(`${API}/api/v1/documents/upload-batch`, { method: 'POST', body: form });
  const batch = (await upload.json()) as { results: Array<{ document?: { id: string }; status: string }> };
  const id = batch.results[0]?.document?.id;
  if (!id) throw new Error(`Upload failed: ${JSON.stringify(batch.results[0])}`);
  if (batch.results[0].status === 'duplicate') throw new Error(`${name} is already in the corpus`);
  try {
    return (await (await fetch(`${API}/api/v1/documents/${id}/chunks`)).json()) as Chunk[];
  } finally {
    await fetch(`${API}/api/v1/documents/${id}`, { method: 'DELETE' });
  }
}

async function measure(parse: (doc: BboxDocument) => Promise<Chunk[]>, docs: BboxDocument[]) {
  const rows = [];
  for (const doc of docs) {
    const chunks = await parse(doc);
    for (const { marker, lineCount, truth } of doc.cases) {
      const found = chunks.find((c) => c.content.includes(marker));
      const lines = found ? lineUnion(found, marker, lineCount) : null;
      rows.push({
        marker,
        layout: doc.layout,
        fontSize: doc.fontSize,
        iou: found ? Number(iou(truth, found.bbox).toFixed(3)) : 0,
        coverage: found ? Number(coverage(truth, found.bbox).toFixed(3)) : 0,
        lineIou: lines ? Number(iou(truth, lines).toFixed(3)) : 0,
        lineCoverage: lines ? Number(coverage(truth, lines).toFixed(3)) : 0,
      });
    }
  }
  return rows;
}

type Row = Awaited<ReturnType<typeof measure>>[number];

function summarize(rows: Row[]) {
  const mean = (pick: (r: Row) => number) => Number((rows.reduce((s, r) => s + pick(r), 0) / rows.length).toFixed(3));
  const share = (ok: (r: Row) => boolean) => Number(((100 * rows.filter(ok).length) / rows.length).toFixed(1));
  return {
    cases: rows.length,
    meanIou: mean((r) => r.iou),
    iouAtLeast50Pct: share((r) => r.iou >= 0.5),
    meanCoverage: mean((r) => r.coverage),
    fullyCoveredPct: share((r) => r.coverage >= 0.95),
    meanLineIou: mean((r) => r.lineIou),
    lineIouAtLeast50Pct: share((r) => r.lineIou >= 0.5),
    meanLineCoverage: mean((r) => r.lineCoverage),
  };
}

async function main() {
  const docs = buildBboxDocuments();
  const engines = [
    { name: 'Node.js pdfjs-dist', parse: parseNode },
    { name: '.NET 9 PdfPig', parse: parseDotnet },
  ];
  const report = [];
  for (const engine of engines) {
    const rows = await measure(engine.parse, docs);
    const byLayout = Object.fromEntries(
      [...new Set(rows.map((r) => r.layout))].map((l) => [l, summarize(rows.filter((r) => r.layout === l))])
    );
    report.push({ engine: engine.name, summary: summarize(rows), byLayout, rows });
    console.log(engine.name, summarize(rows));
    console.table(byLayout);
  }
  await writeFile(
    'evals/bbox-results.json',
    `${JSON.stringify({ measuredAt: new Date().toISOString().slice(0, 10), engines: report }, null, 1)}\n`
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
