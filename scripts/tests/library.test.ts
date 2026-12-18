import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyChange,
  asChanges,
  EMPTY_LIBRARY,
  formatWithSources,
  groupByDay,
  parseChange,
  parseLibrary,
  slimSource,
  type Conversation,
  type LibraryChange,
  type SavedQuote,
} from '@/lib/library';
import { answerHref, documentHref, parseRoute } from '@/lib/routes';
import type { SearchCandidateDto } from '@/types/document';

const source = (n: number): SearchCandidateDto => ({
  documentName: `doc-${n}.pdf`,
  denseScore: 0.5,
  sparseScore: 0.5,
  rrfScore: 0.01,
  chunk: {
    id: `chunk-${n}`, documentId: `doc-${n}`, chunkIndex: n, readingOrder: n, columnIndex: 0, charStartIndex: 0,
    charEndIndex: 10, blockType: 'paragraph', pageNumber: n, content: `Passage\n number ${n}.`,
    bbox: { x: 0, y: 0, w: 1, h: 0.1 }, tokenCount: 3,
  },
});
const conversation = (id: string, updatedAt = '2026-12-17T08:00:00.000Z'): Conversation => ({
  id, updatedAt, scope: [], turns: [{ question: `Question ${id}`, answer: 'Yes [1].', model: 'm', sources: [source(1)] }],
});
const quote = (id: string, note = ''): SavedQuote => ({
  id, note, savedAt: '2026-12-17T08:00:00.000Z', text: 'A passage.', documentId: 'doc-1', documentName: 'doc-1.pdf', page: 1, chunkId: 'chunk-1',
});
const build = (changes: LibraryChange[]) => changes.reduce(applyChange, EMPTY_LIBRARY);

test('a continued conversation is replaced and moves to the top', () => {
  const data = build([
    { type: 'putConversation', item: conversation('a') },
    { type: 'putConversation', item: conversation('b') },
    { type: 'putConversation', item: { ...conversation('a'), scope: ['doc-1'] } },
  ]);
  assert.deepEqual(data.conversations.map((c) => c.id), ['a', 'b']);
  assert.deepEqual(data.conversations[0].scope, ['doc-1']);
});

test('editing a note keeps the quote in its place, and removing works', () => {
  let data = build([{ type: 'putQuote', item: quote('a') }, { type: 'putQuote', item: quote('b') }]);
  data = applyChange(data, { type: 'putQuote', item: quote('a', 'for the exam') });
  assert.deepEqual(data.quotes.map((q) => [q.id, q.note]), [['b', ''], ['a', 'for the exam']]);
  data = applyChange(data, { type: 'remove', from: 'quotes', id: 'b' });
  assert.deepEqual(data.quotes.map((q) => q.id), ['a']);
});

test('the oldest conversations make room for new ones', () => {
  const data = build(Array.from({ length: 103 }, (_, i) => ({ type: 'putConversation' as const, item: conversation(`c${i}`) })));
  assert.equal(data.conversations.length, 100);
  assert.equal(data.conversations[0].id, 'c102');
});

test('a library survives being stored and moved into an account', () => {
  const data = build([
    { type: 'putConversation', item: conversation('a') },
    { type: 'putConversation', item: conversation('b') },
    { type: 'putQuote', item: quote('q') },
    { type: 'putFolder', item: { id: 'f', name: 'Exam', documentIds: ['doc-1'] } },
  ]);
  assert.deepEqual(parseLibrary(JSON.stringify(data)), data);
  assert.deepEqual(build(asChanges(data)), data);
});

test('damaged data is dropped piece by piece', () => {
  for (const raw of [null, '', '{', '7', '[]']) assert.deepEqual(parseLibrary(raw), EMPTY_LIBRARY, String(raw));
  const data = parseLibrary(JSON.stringify({ conversations: [7, { id: 'x' }, conversation('ok')], quotes: 'no', folders: [{ id: '../x', name: 'n' }] }));
  assert.deepEqual(data, { conversations: [conversation('ok')], quotes: [], folders: [] });
});

test('changes from outside are checked', () => {
  assert.equal(parseChange({ type: 'remove', from: '__proto__', id: 'a' }), null);
  assert.equal(parseChange({ type: 'putFolder', item: { id: 'f', name: '   ' } }), null);
  assert.equal(parseChange({ type: 'putQuote', item: { ...quote('q'), documentId: '../../etc' } }), null);
  const long = parseChange({ type: 'putQuote', item: { ...quote('q'), note: 'x'.repeat(9000), extra: 1 } });
  assert.ok(long?.type === 'putQuote' && long.item.note.length === 4000 && !('extra' in long.item));
});

test('a stored source keeps its text and loses its word boxes', () => {
  const full = source(1);
  full.chunk.lineBboxes = [{ x: 0, y: 0, w: 1, h: 1, charStart: 0, charEnd: 1 }];
  assert.ok(!('lineBboxes' in slimSource(full).chunk));
  assert.equal(slimSource(full).chunk.content, full.chunk.content);
});

test('a copied answer lists only the sources it cites, with the same numbers', () => {
  const copied = formatWithSources(
    { answer: 'First [3]. Second [1, 3]. ', sources: [source(1), source(2), source(3)] },
    { sources: 'Sources', page: 'page' }
  );
  assert.equal(
    copied,
    'First [3]. Second [1, 3].\n\nSources:\n[1] doc-1.pdf, page 1: “Passage number 1.”\n[3] doc-3.pdf, page 3: “Passage number 3.”'
  );
  assert.equal(formatWithSources({ answer: 'Not in the sources.', sources: [source(1)] }, { sources: 'S', page: 'p' }), 'Not in the sources.');
});

test('history is grouped by calendar day, newest first', () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
  const days = groupByDay([conversation('old', at(16, 23)), conversation('new', at(17, 9)), conversation('early', at(17, 1))], new Date(2026, 11, 17, 12));
  assert.deepEqual(days.map((d) => [d.daysAgo, d.items.map((c) => c.id)]), [[0, ['new', 'early']], [1, ['old']]]);
});

test('addresses lead to their screens and unknown ones to the home page', () => {
  assert.deepEqual(parseRoute(''), { view: 'home' });
  assert.deepEqual(parseRoute('#library'), { view: 'library' });
  assert.deepEqual(parseRoute(answerHref('abc')), { view: 'answer', id: 'abc' });
  assert.deepEqual(parseRoute(documentHref('d1', 4, 'c9')), { view: 'document', id: 'd1', page: 4, chunkId: 'c9' });
  assert.deepEqual(parseRoute('#document/d1/zero'), { view: 'document', id: 'd1', page: 1, chunkId: null });
  for (const bad of ['#answer', '#answer/..%2F', '#document/a b', '#nowhere']) assert.deepEqual(parseRoute(bad), { view: 'home' }, bad);
});
