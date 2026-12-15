import assert from 'node:assert/strict';
import { test } from 'node:test';
import { embeddingState } from '@/lib/embeddings';
import { DEFAULT_SEARCH_SETTINGS, parseSearchSettings } from '@/lib/search-settings';

test('stored search settings come back as they were saved', () => {
  const saved = { denseWeight: 0, topK: 80, rrfK: 10, enableRerank: false };
  assert.deepEqual(parseSearchSettings(JSON.stringify(saved)), saved);
});

test('missing, damaged or out-of-range settings fall back one by one', () => {
  for (const raw of [null, '', '{', 'null', '7', '[]']) {
    assert.deepEqual(parseSearchSettings(raw), DEFAULT_SEARCH_SETTINGS, String(raw));
  }
  assert.deepEqual(
    parseSearchSettings(JSON.stringify({ denseWeight: 101, topK: 41, rrfK: 12.5, enableRerank: false })),
    { ...DEFAULT_SEARCH_SETTINGS, enableRerank: false }
  );
});

test('the state of the embedding model names the problem to fix first', () => {
  const state = (sameModel: boolean, probe: 'ready' | 'missing' | 'offline' | null, pending: number) =>
    embeddingState({ sameModel, probe, pending });
  assert.equal(state(true, null, 0), 'builtin');
  assert.equal(state(true, 'ready', 0), 'ready');
  assert.equal(state(true, 'ready', 3), 'indexing');
  assert.equal(state(true, 'offline', 3), 'offline');
  assert.equal(state(true, 'missing', 3), 'missing');
  assert.equal(state(false, null, 0), 'mismatch');
});
