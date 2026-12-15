import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { EMBEDDING_DIMENSIONS, embeddingSettings, embedTexts, isEmbeddingModel, semanticVectorsFor } from '@/lib/embeddings';
import { rankCandidates, searchHybridInMemoryCorpus, type RankedCorpusItem } from '@/lib/hybrid-search';
import type { DocumentChunkDto } from '@/types/document';

const chunk = (index: number, content: string): DocumentChunkDto => ({
  id: `c${index}`,
  documentId: 'doc',
  chunkIndex: index,
  pageNumber: 1,
  columnIndex: 0,
  readingOrder: index,
  charStartIndex: 0,
  charEndIndex: content.length,
  blockType: 'paragraph',
  content,
  bbox: { x: 0, y: 0, w: 1, h: 1 },
  lineBboxes: [],
  tokenCount: 1,
});

/** Stands in for a model: texts about heat point one way, all others another. Refuses the word "forbidden". */
let server: Server;
let baseUrl = '';
let requests = 0;
before(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (part) => (body += part));
    req.on('end', () => {
      requests++;
      const { input } = JSON.parse(body) as { input: string[] };
      if (input.some((t) => t.includes('forbidden'))) {
        res.writeHead(400).end('{}');
        return;
      }
      const data = input.map((t) => ({ embedding: /heat|warm|hot/i.test(t) ? [3, 4, 0] : [0, 0, 2] }));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
after(() => server.close());

const settings = (model: string) => ({ model, baseUrl, apiKey: null });

test('the settings name a model, an OpenAI key alone keeps working, and nothing means built-in vectors', () => {
  assert.equal(embeddingSettings({}), null);
  assert.equal(embeddingSettings({ EMBEDDING_MODEL: ' ' }), null);
  assert.deepEqual(embeddingSettings({ EMBEDDING_MODEL: 'bge-m3', LLM_BASE_URL: 'http://llm/v1/', LLM_API_KEY: 'k' }), {
    model: 'bge-m3',
    baseUrl: 'http://llm/v1',
    apiKey: 'k',
  });
  assert.equal(embeddingSettings({ OPENAI_API_KEY: 'k' })?.baseUrl, 'https://api.openai.com/v1');
});

test('the key of the answer model is not sent to a separate embedding server', () => {
  const own = embeddingSettings({ EMBEDDING_MODEL: 'm', EMBEDDING_BASE_URL: 'http://other/v1', LLM_API_KEY: 'secret' });
  assert.equal(own?.apiKey, null);
});

test('short vectors are brought to unit length and padded to the column size', async () => {
  const [vector] = await embedTexts(settings('pad'), ['heat']);
  assert.equal(vector.length, EMBEDDING_DIMENSIONS);
  assert.deepEqual(Array.from(vector.slice(0, 4), (v) => Number(v.toFixed(4))), [0.6, 0.8, 0, 0]);
});

test('a question finds the passage that says the same in other words', async () => {
  const corpus = [chunk(0, 'The pump house has two doors.'), chunk(1, 'Excess warmth leaves through the radiator.')];
  const semantic = await semanticVectorsFor('Where does the heat go?', corpus, settings('meaning'));
  const result = searchHybridInMemoryCorpus(
    corpus.map((c) => ({ chunk: c, documentName: 'd' })),
    { query: 'Where does the heat go?' },
    semantic
  );
  assert.equal(result.candidates[0].chunk.id, 'c1');
  assert.equal(result.semanticStatus, 'ready');
  assert.match(result.engine, /\(meaning\)/);
});

test('a passage the model refuses does not hold up the others', async () => {
  const chunks = [chunk(0, 'a forbidden text'), chunk(1, 'a hot day')];
  const semantic = await semanticVectorsFor('heat', chunks, settings('refusal'));
  assert.equal(semantic?.pending, 0);
  assert.equal(semantic?.ofChunk(chunks[0]), null);
  assert.ok(semantic?.ofChunk(chunks[1]));
});

test('the same question reaches the model once', async () => {
  const chunks = [chunk(0, 'a hot day')];
  await semanticVectorsFor('heat again', chunks, settings('cache'));
  const before = requests;
  await semanticVectorsFor('heat again', chunks, settings('cache'));
  assert.equal(requests, before);
});

test('without its model the search uses words alone and says so', async () => {
  const corpus = [chunk(0, 'The pump house has two doors.'), chunk(1, 'The radiator is warm.')];
  const offline = { model: 'offline', baseUrl: 'http://127.0.0.1:9/v1', apiKey: null };
  const semantic = await semanticVectorsFor('radiator', corpus, offline);
  const result = searchHybridInMemoryCorpus(
    corpus.map((c) => ({ chunk: c, documentName: 'd' })),
    { query: 'radiator', denseWeight: 1 },
    semantic
  );
  assert.equal(result.semanticStatus, 'unavailable');
  assert.equal(result.effectiveDenseWeight, 0);
  assert.deepEqual(result.candidates.map((c) => c.chunk.id), ['c1']);
});

test('embedding models are not offered for answers', () => {
  for (const id of ['bge-m3:latest', 'embeddinggemma:latest', 'nomic-embed-text', 'BAAI/bge-large-en', 'all-minilm']) {
    assert.ok(isEmbeddingModel(id, undefined), id);
  }
  assert.ok(isEmbeddingModel('my-vectors:latest', 'my-vectors'));
  for (const id of ['qwen2.5:7b', 'llama3.1', 'gpt-4o', 'gemma3:4b']) assert.ok(!isEmbeddingModel(id, 'bge-m3'), id);
});

// The same case with the same numbers is in backend/tests/Veritas.Core.Tests/EmbeddingTests.cs.
test('one shared word does not outvote the meaning', () => {
  const meaning = chunk(0, 'Excess warmth leaves through the radiator.');
  const oneWord = chunk(1, 'The engine room has two doors.');
  const entry = (c: DocumentChunkDto, rank: number, score: number): RankedCorpusItem => ({ chunk: c, documentName: 'd', rank, score });
  const rank = (semanticVectors: boolean) =>
    rankCandidates([entry(meaning, 1, 0.7), entry(oneWord, 8, 0.4)], [entry(oneWord, 1, 3)], 'Where does engine heat go?', {
      semanticVectors,
    });

  assert.equal(rank(false)[0].chunk.id, 'c1');
  const ranked = rank(true);
  assert.deepEqual(ranked.map((c) => c.chunk.id), ['c0', 'c1']);
  assert.deepEqual(ranked.map((c) => Number(c.finalScore?.toFixed(5))), [0.624, 0.60628]);
});
