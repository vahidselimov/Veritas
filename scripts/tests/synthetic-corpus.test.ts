import test from 'node:test';
import assert from 'node:assert/strict';
import { syntheticCorpus } from '../lib/synthetic-corpus';

test('makes the same corpus every time, and a larger one starts with the smaller one', () => {
  const small = syntheticCorpus(300, ['memory', 'cache']);
  const large = syntheticCorpus(600, ['memory', 'cache']);
  assert.deepEqual(large.slice(0, 300), small);
  assert.equal(new Set(large.map((c) => c.chunk.id)).size, 600);
  assert.equal(new Set(large.map((c) => c.chunk.documentId)).size, 3);
  const matching = large.filter((c) => c.chunk.content.includes('memory')).length;
  assert.ok(matching > 6 && matching < 200, `${matching} of 600 match`);
});
