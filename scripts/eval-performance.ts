/**
 * Measures search time against the number of passages, for both engines, and how many of the truly nearest passages
 * the .NET search returns, so that a faster but less complete search shows. Writes evals/performance-results.json.
 * Uses its own database (veritas_bench), which it creates and drops, and starts its own .NET API on port 5055.
 * Needs PostgreSQL and a Release build: dotnet build backend/Veritas.slnx -c Release
 * Usage: tsx scripts/eval-performance.ts [sizes, default 1000,10000,50000]
 */
import { execFileSync, spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import postgres from 'postgres';
import { percentile } from './lib/retrieval-metrics';
import { syntheticCorpus } from './lib/synthetic-corpus';
import { computeDeterministicEmbedding, HASHED_MODEL, searchHybridInMemoryCorpus } from '@/lib/hybrid-search';

const SERVER = process.env.BENCH_SERVER || 'postgresql://veritas:veritas_secret@127.0.0.1:5433';
const DATABASE = 'veritas_bench';
const PORT = 5055;
const API_DLL =
  process.env.BENCH_API_DLL || 'backend/src/Veritas.Core.Api/bin/Release/net9.0/Veritas.Core.Api.dll';
/** The in-memory engine is the fallback for a small deployment, so it is not measured beyond this. */
const NODE_MAX = 10_000;
const TARGET_P95_MS = 140;
const SEARCH = { denseWeight: 0.65, topK: 40, sourceLimit: 5, enableRerank: true };

const round = (value: number) => Number(value.toFixed(1));
const stats = (times: number[]) => ({
  samples: times.length,
  p50: round(percentile(times, 50)),
  p95: round(percentile(times, 95)),
  p99: round(percentile(times, 99)),
});

/** Builds the vector index after loading, which takes a fraction of the time of filling it row by row. */
async function load(sql: postgres.Sql, corpus: ReturnType<typeof syntheticCorpus>, from: number) {
  const documents = new Map(corpus.slice(from).map((c) => [c.chunk.documentId, c.documentName]));
  await sql`INSERT INTO documents ${sql(
    [...documents].map(([id, name]) => ({ id, name, file_path: `uploads/${name}`, file_size_bytes: 1, checksum: id }))
  )} ON CONFLICT (id) DO NOTHING`;
  await sql`DROP INDEX IF EXISTS idx_chunks_embedding`;
  for (let i = from; i < corpus.length; i += 500) {
    await sql`INSERT INTO document_chunks ${sql(
      corpus.slice(i, i + 500).map(({ chunk: c }) => ({
        id: c.id,
        document_id: c.documentId,
        chunk_index: c.chunkIndex,
        page_number: c.pageNumber,
        content: c.content,
        bbox: sql.json({ ...c.bbox }),
        line_bboxes: sql.json(c.lineBboxes as unknown as postgres.JSONValue),
        token_count: c.tokenCount,
        reading_order: c.readingOrder,
        char_end_index: c.charEndIndex,
        embedding: `[${computeDeterministicEmbedding(c.content).map((v) => (v === 0 ? '0' : v.toPrecision(7))).join(',')}]`,
        embedding_model: HASHED_MODEL,
      }))
    )}`;
  }
  await sql`SET maintenance_work_mem = '1GB'`;
  await sql`SET max_parallel_maintenance_workers = 0`; // the container has 64 MB of shared memory
  await sql`CREATE INDEX idx_chunks_embedding ON document_chunks USING hnsw (embedding vector_cosine_ops)`;
  await sql`VACUUM ANALYZE document_chunks`;
}

async function startApi() {
  const api = spawn('dotnet', [API_DLL, '--urls', `http://localhost:${PORT}`], {
    env: {
      ...process.env,
      // The corpus above carries the built-in vectors.
      EMBEDDING_MODEL: '',
      OPENAI_API_KEY: '',
      ConnectionStrings__DefaultConnection: `Host=${new URL(SERVER).hostname};Port=${new URL(SERVER).port};Database=${DATABASE};Username=${new URL(SERVER).username};Password=${new URL(SERVER).password}`,
      Logging__LogLevel__Default: 'Warning',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 60; i++) {
    if (await fetch(`http://localhost:${PORT}/health`).then((r) => r.ok, () => false)) return api;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  api.kill();
  throw new Error('The benchmark API did not start');
}

async function measureApi(questions: string[], extra: object, users: number) {
  const search = async (query: string) => {
    const startedAt = performance.now();
    const res = await fetch(`http://localhost:${PORT}/api/v1/hybridsearch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, ...SEARCH, ...extra }),
    });
    if (!res.ok) throw new Error(`Search returned ${res.status}: ${await res.text()}`);
    await res.json();
    return performance.now() - startedAt;
  };
  for (const q of questions) await search(q); // warm-up, not measured
  const queue = [...questions, ...questions, ...questions];
  const times: number[] = [];
  await Promise.all(
    Array.from({ length: users }, async () => {
      for (let q = queue.pop(); q !== undefined; q = queue.pop()) times.push(await search(q));
    })
  );
  return stats(times);
}

/** The share of the ten passages nearest to the question that a vector-only search returns in its first ten. */
async function denseRecallAt10(sql: postgres.Sql, questions: string[]) {
  let found = 0;
  for (const query of questions) {
    const res = await fetch(`http://localhost:${PORT}/api/v1/hybridsearch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, ...SEARCH, denseWeight: 1, enableRerank: false }),
    });
    if (!res.ok) throw new Error(`Search returned ${res.status}: ${await res.text()}`);
    const { candidates } = (await res.json()) as { candidates: Array<{ chunk: { id: string } }> };
    const vector = `[${computeDeterministicEmbedding(query).join(',')}]`;
    // "+ 0" rules out the vector index, so this is the exact answer. Comparing distances counts ties as found.
    const nearest = await sql<Array<{ d: number }>>`
      SELECT (embedding <=> ${vector}::vector) + 0 AS d FROM document_chunks ORDER BY d LIMIT 10`;
    const returned = await sql<Array<{ d: number }>>`
      SELECT (embedding <=> ${vector}::vector) + 0 AS d FROM document_chunks
      WHERE id = ANY(${candidates.slice(0, 10).map((c) => c.chunk.id)}::uuid[])`;
    found += returned.filter(({ d }) => d <= nearest[9].d + 1e-6).length / 10;
  }
  return Number((found / questions.length).toFixed(3));
}

async function main() {
  const sizes = (process.argv[2] ?? '1000,10000,50000').split(',').map(Number).sort((a, b) => a - b);
  const golden = JSON.parse(await readFile('evals/golden-set.json', 'utf8')) as {
    passages: Array<{ text: string }>;
    questions: Array<{ question: string }>;
  };
  const questions = golden.questions.map((q) => q.question);
  const words = [...new Set(golden.passages.flatMap((p) => p.text.toLowerCase().match(/[a-z]{3,}/g) ?? []))];
  const corpus = syntheticCorpus(sizes[sizes.length - 1], words);

  const admin = postgres(`${SERVER}/postgres`, { max: 1, onnotice: () => undefined });
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE ${DATABASE}`);
  const url = `${SERVER}/${DATABASE}`;
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  let api: Awaited<ReturnType<typeof startApi>> | undefined;
  const rows = [];
  try {
    await sql`CREATE EXTENSION IF NOT EXISTS vector`;
    execFileSync(process.execPath, ['node_modules/drizzle-kit/bin.cjs', 'push', '--force'], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    api = await startApi(); // adds the lexical search trigger and index
    let loaded = 0;
    for (const size of sizes) {
      const startedAt = performance.now();
      await load(sql, corpus.slice(0, size), loaded);
      loaded = size;
      console.log(`${size} passages loaded in ${Math.round((performance.now() - startedAt) / 1000)} s`);

      const oneDocument = { documentIds: [corpus[0].chunk.documentId] };
      const row = {
        passages: size,
        dotnet: await measureApi(questions, {}, 1),
        dotnetOneDocument: await measureApi(questions, oneDocument, 1),
        dotnetTenUsers: await measureApi(questions, {}, 10),
        dotnetDenseRecallAt10: await denseRecallAt10(sql, questions),
        node: null as ReturnType<typeof stats> | null,
      };
      if (size <= NODE_MAX) {
        const part = corpus.slice(0, size);
        const times: number[] = [];
        searchHybridInMemoryCorpus(part, { query: questions[0], ...SEARCH }); // warm-up
        for (const query of questions.slice(0, 40)) {
          const at = performance.now();
          searchHybridInMemoryCorpus(part, { query, ...SEARCH });
          times.push(performance.now() - at);
        }
        row.node = stats(times);
      }
      rows.push(row);
      console.log(JSON.stringify(row));
    }
  } finally {
    api?.kill();
    await sql.end();
    if (!process.env.BENCH_KEEP) await admin.unsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
    await admin.end();
  }

  const report = {
    measuredAt: new Date().toISOString().slice(0, 10),
    machine: `${os.cpus()[0].model.trim()}, ${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB`,
    targetP95Ms: TARGET_P95_MS,
    questions: questions.length,
    rows,
  };
  const out = process.env.BENCH_OUT || 'evals/performance-results.json';
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
