import test from 'node:test';
import assert from 'node:assert/strict';
import { coverage, iou } from '../lib/bbox-metrics';
import { buildBboxDocuments, textWidth } from '../lib/bbox-cases';

test('scores identical, separate and half-shifted boxes', () => {
  const box = { x: 0.1, y: 0.1, w: 0.2, h: 0.1 };
  assert.equal(iou(box, box), 1);
  assert.equal(iou(box, { x: 0.6, y: 0.6, w: 0.2, h: 0.1 }), 0);
  assert.ok(Math.abs(iou(box, { ...box, x: 0.2 }) - 1 / 3) < 1e-9);
});

test('coverage is the share of the true box that the found box contains', () => {
  const truth = { x: 0.2, y: 0.2, w: 0.2, h: 0.2 };
  assert.equal(coverage(truth, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }), 1);
  assert.ok(Math.abs(coverage(truth, { ...truth, w: 0.1 }) - 0.5) < 1e-9);
});

test('measures text with Helvetica advance widths', () => {
  assert.equal(textWidth('il m', 10), (222 + 222 + 278 + 833) / 100);
});

test('builds 120 uniquely marked paragraphs that stay on their page', () => {
  const cases = buildBboxDocuments().flatMap((d) => d.cases);
  assert.equal(cases.length, 120);
  assert.equal(new Set(cases.map((c) => c.marker)).size, 120);
  for (const { truth, marker } of cases) {
    assert.ok(truth.x >= 0 && truth.y >= 0 && truth.x + truth.w <= 1 && truth.y + truth.h <= 1, marker);
  }
});
