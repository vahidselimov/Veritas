import test from 'node:test';
import assert from 'node:assert/strict';
import { isRefusal, splitClaims } from '../lib/claims';

test('gives each sentence the sources cited in it or right after it', () => {
  assert.deepEqual(splitClaims('Ice slides on meltwater [2]. Heat speeds it up. [1, 3]', 3), [
    { text: 'Ice slides on meltwater.', cited: [2] },
    { text: 'Heat speeds it up.', cited: [1, 3] },
  ]);
});

test('keeps a sentence without a citation and does not split inside numbers or short forms', () => {
  assert.deepEqual(splitClaims('It took 3.5 ms, e.g. on a GPU. It was fast [1].', 1), [
    { text: 'It took 3.5 ms, e.g. on a GPU.', cited: [] },
    { text: 'It was fast.', cited: [1] },
  ]);
});

test('drops list markers and empty lines', () => {
  assert.deepEqual(splitClaims('1. Use a salt [1].\n\n- Use Argon2 [1].', 1), [
    { text: 'Use a salt.', cited: [1] },
    { text: 'Use Argon2.', cited: [1] },
  ]);
});

test('recognises a sentence that says the sources lack the answer', () => {
  for (const text of [
    'The sources provided do not contain information about consistent hashing.',
    'The provided sources do not contain information on how to make bread.',
    'None of the sources mention vaccines.',
    'There is no information in the sources about corals.',
  ])
    assert.equal(isRefusal(text), true, text);
  for (const text of [
    'An index-only scan does not touch the heap.',
    'If a claim is not supported by any of the given sources, it should not be presented as fact.',
    'A scanned page does not contain extractable characters.',
  ])
    assert.equal(isRefusal(text), false, text);
});
