import test from 'node:test';
import assert from 'node:assert/strict';
import { percent, wilson } from '../lib/rates';

test('rounds a share to one decimal and treats an empty group as zero', () => {
  assert.equal(percent(1, 3), 33.3);
  assert.equal(percent(0, 0), 0);
});

test('gives the 95% Wilson interval, which stays inside 0 to 100', () => {
  assert.deepEqual(wilson(5, 50), [4.3, 21.4]);
  assert.deepEqual(wilson(0, 20), [0, 16.1]);
});
