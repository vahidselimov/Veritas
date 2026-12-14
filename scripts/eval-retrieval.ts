/**
 * Measures retrieval quality and latency on evals/golden-set.json for both engines and writes
 * src/data/retrieval-eval.json, which the Benchmarks screen shows. Needs the .NET API and PostgreSQL.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { buildPdfBuffer, emitWords } from './lib/pdf-fixture';
import { meanReciprocalRank, percentile, rankOf, recallAt } from './lib/retrieval-metrics';
import { extractPdfWithNodeParser } from '@/lib/node-pdf-parser';
import { searchHybridInMemoryCorpus } from '@/lib/hybrid-search';
import type { DocumentChunkDto, HybridSearchResponseDto } from '@/types/document';
import type { RetrievalEvalEngine, RetrievalEvalReport, RetrievalScores } from '@/types/retrieval-eval';

interface GoldenSet {
  name: string;
  passages: Array<{ id: string; title: string; text: string }>;
  questions: Array<{ id: string; kind: 'keyword' | 'paraphrase'; question: string; relevantPassageId: string }>;
}
interface SearchOptions {
  query: string;
  denseWeight: number;
  topK: number;
  sourceLimit: number;
  enableRerank: boolean;
}
type Search = (options: SearchOptions) => Promise<HybridSearchResponseDto>;

const API = process.env.CORE_API_URL || 'http://localhost:5000';
const SETTINGS = { denseWeight: 0.65, topK: 40, sourceLimit: 5 };
const LATENCY_ROUNDS = 5;
const golden = JSON.parse(fs.readFileSync('evals/golden-set.json', 'utf8')) as GoldenSet;

function wrap(text: string, width = 82): string[] {
  const lines: string[] = [''];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && last.length + word.length + 1 > width) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}

function buildCorpusPdf(): Buffer {
  const perPage = 5;
  const pages: string[] = [];
  for (let i = 0; i < golden.passages.length; i += perPage) {
    pages.push(
      golden.passages
        .slice(i, i + perPage)
        .flatMap((p, slot) => {
          const top = 780 - slot * 150;
          return [
            emitWords([{ text: `${i + slot + 1}. ${p.title}`, x: 48, y: top, fontSize: 14 }]),
            ...wrap(p.text).map((line, n) => emitWords([{ text: line, x: 48, y: top - 40 - n * 13, fontSize: 9 }])),
          ];
        })
        .join('\n')
    );
  }
  return buildPdfBuffer(pages.map((contentStream) => ({ contentStream, mediaBox: [0, 0, 595, 842] })));
}

/** Maps each passage to the chunk that holds its body text; fails if the parser split or merged one. */
function mapPassages(chunks: DocumentChunkDto[]): Map<string, DocumentChunkDto> {
  const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();
  return new Map(
    golden.passages.map((p) => {
      const matches = chunks.filter((c) => normalize(c.content) === normalize(p.text));
      assert.equal(matches.length, 1, `${p.id} maps to ${matches.length} chunks`);
      return [p.id, matches[0]];
    })
  );
}

const round = (value: number, digits = 4) => Number(value.toFixed(digits));
const toScores = (ranks: Array<number | null>): RetrievalScores => ({
  recallAt5: round(recallAt(ranks, 5)),
  mrrAt10: round(meanReciprocalRank(ranks, 10)),
  hitAt1: round(recallAt(ranks, 1)),
});

async function evaluate(
  id: RetrievalEvalEngine['id'],
  label: string,
  chunks: DocumentChunkDto[],
  search: Search
): Promise<RetrievalEvalEngine> {
  const passageChunks = mapPassages(chunks);
  const chunkFor = (passageId: string) => passageChunks.get(passageId)!;

  const run = async (options: Partial<SearchOptions>) => {
    const responses: HybridSearchResponseDto[] = [];
    for (const q of golden.questions) {
      responses.push(await search({ query: q.question, enableRerank: true, ...SETTINGS, ...options }));
    }
    const ranks = responses.map((r, i) =>
      rankOf(r.candidates.map((c) => c.chunk.id), chunkFor(golden.questions[i].relevantPassageId).id)
    );
    return { responses, ranks };
  };

  await run({}); // warm-up, not measured
  const main = await run({});
  const hybrid = await run({ enableRerank: false });
  const dense = await run({ denseWeight: 1, enableRerank: false });
  const sparse = await run({ denseWeight: 0, enableRerank: false });

  const times: number[] = [];
  for (let i = 0; i < LATENCY_ROUNDS; i++) times.push(...(await run({})).responses.map((r) => r.lookupMs));
  const width = Math.max(0.5, Math.ceil((percentile(times, 99) / 12) * 2) / 2);

  const ranksOfKind = (kind: string) => main.ranks.filter((_, i) => golden.questions[i].kind === kind);
  return {
    id,
    label,
    scores: {
      hybridRerank: toScores(main.ranks),
      hybrid: toScores(hybrid.ranks),
      denseOnly: toScores(dense.ranks),
      sparseOnly: toScores(sparse.ranks),
    },
    byKind: { keyword: toScores(ranksOfKind('keyword')), paraphrase: toScores(ranksOfKind('paraphrase')) },
    latency: {
      samples: times.length,
      p50: round(percentile(times, 50), 2),
      p95: round(percentile(times, 95), 2),
      p99: round(percentile(times, 99), 2),
      histogram: Array.from({ length: 12 }, (_, i) => ({
        fromMs: i * width,
        toMs: (i + 1) * width,
        // The last bin also holds everything slower than its upper edge.
        count: times.filter((t) => t >= i * width && (i === 11 || t < (i + 1) * width)).length,
      })),
    },
    cases: golden.questions.map((q, i) => {
      const chunk = chunkFor(q.relevantPassageId);
      const passage = golden.passages.find((p) => p.id === q.relevantPassageId)!;
      const hit = main.responses[i].candidates.find((c) => c.chunk.id === chunk.id);
      return {
        id: q.id,
        kind: q.kind,
        question: q.question,
        expectedTitle: passage.title,
        expectedText: passage.text,
        page: chunk.pageNumber,
        rank: main.ranks[i],
        inSources: main.responses[i].sourceChunkIds.includes(chunk.id),
        denseScore: hit ? round(hit.denseScore) : null,
        denseRank: hit?.denseRank ?? null,
        sparseScore: hit ? round(hit.sparseScore) : null,
        sparseRank: hit?.sparseRank ?? null,
        rrfScore: hit ? round(hit.rrfScore, 5) : null,
        rerankScore: hit?.rerankScore !== undefined ? round(hit.rerankScore) : null,
        matchedTerms: hit?.matchedTerms ?? [],
      };
    }),
  };
}

async function main() {
  const pdf = buildCorpusPdf();
  const { chunks } = await extractPdfWithNodeParser(pdf, crypto.randomUUID());
  const corpus = chunks.map((chunk) => ({ chunk, documentName: 'golden.pdf' }));
  const node = await evaluate('node', 'Node.js fallback', chunks, async (o) => searchHybridInMemoryCorpus(corpus, o));

  const form = new FormData();
  form.append('files', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), `eval-${Date.now()}.pdf`);
  const upload = await fetch(`${API}/api/v1/documents/upload-batch`, { method: 'POST', body: form });
  const batch = (await upload.json()) as {
    results?: Array<{ isDuplicate?: boolean; document?: { id: string } }>;
  };
  const uploaded = batch.results?.[0];
  assert.ok(uploaded?.document && !uploaded.isDuplicate, 'golden corpus upload failed or already exists');
  const documentId = uploaded.document.id;

  let dotnet: RetrievalEvalEngine;
  try {
    const coordinates = await fetch(`${API}/api/v1/documents/${documentId}/coordinates`);
    const netChunks = ((await coordinates.json()) as { chunks: DocumentChunkDto[] }).chunks;
    dotnet = await evaluate('dotnet', '.NET 9 + pgvector', netChunks, async (o) => {
      const res = await fetch(`${API}/api/v1/hybridsearch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...o, documentId }),
      });
      assert.equal(res.status, 200);
      return (await res.json()) as HybridSearchResponseDto;
    });
  } finally {
    await fetch(`${API}/api/v1/documents/${documentId}`, { method: 'DELETE' });
  }

  const report: RetrievalEvalReport = {
    generatedAt: new Date().toISOString(),
    dataset: golden.name,
    passages: golden.passages.length,
    questions: golden.questions.length,
    chunks: chunks.length,
    ...SETTINGS,
    rrfK: 60,
    engines: [dotnet, node],
  };
  fs.mkdirSync('src/data', { recursive: true });
  fs.writeFileSync('src/data/retrieval-eval.json', `${JSON.stringify(report, null, 2)}\n`);
  for (const e of report.engines) {
    console.log(e.label, `in sources: ${e.cases.filter((c) => c.inSources).length}/${e.cases.length}`);
    console.table({ ...e.scores, ...e.byKind });
    console.log(`latency p50=${e.latency.p50}ms p95=${e.latency.p95}ms p99=${e.latency.p99}ms n=${e.latency.samples}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
