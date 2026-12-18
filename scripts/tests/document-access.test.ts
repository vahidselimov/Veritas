/** Who sees a document in the Node.js engine and its routes. scripts/verify-parity.ts asks the .NET API the same. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

// The store reads these when it is loaded, so the modules below are imported afterwards
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veritas-access-'));
for (const name of ['TEMP', 'TMP', 'TMPDIR']) process.env[name] = dir;
process.env.VERITAS_DATA_DIR = path.join(dir, 'accounts');
delete process.env.EMBEDDING_MODEL;

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';

let coreStatus = 503;
const coreCalls: Array<{ url: string; user: string | string[] | undefined }> = [];
const core = createServer((req, res) => {
  coreCalls.push({ url: req.url ?? '', user: req.headers['x-veritas-user'] });
  res.writeHead(coreStatus, { 'Content-Type': 'application/json' }).end('[]');
});

const load = async () => ({
  store: await import('@/lib/cloud-store'),
  ingest: (await import('@/lib/cloud-ingestion')).ingestBatchInCloud,
  search: (await import('@/lib/hybrid-search')).searchCloudCorpusHybrid,
});
let engine: Awaited<ReturnType<typeof load>>;
let shared: string;
let secret: string;

const note = (name: string, text: string) => new File([text], name, { type: 'text/markdown' });
const SECRET_TEXT = 'The zebra ledger records every private payment.';

before(async () => {
  await new Promise<void>((resolve) => core.listen(0, '127.0.0.1', resolve));
  process.env.CORE_API_URL = `http://127.0.0.1:${(core.address() as AddressInfo).port}`;
  engine = await load();
  shared = (await engine.ingest([note('shared.md', 'The zebra crossing is open to everyone.')], null)).results[0].document!.id;
  secret = (await engine.ingest([note('secret.md', SECRET_TEXT)], OWNER)).results[0].document!.id;
});
after(() => {
  core.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a private document is listed and opened for its owner only', () => {
  const { store } = engine;
  for (const [user, sees] of [[OWNER, true], [STRANGER, false], [null, false]] as const) {
    assert.equal(store.getCloudDocuments(user).some((d) => d.id === secret), sees);
    assert.equal(store.getCloudDocumentSummaries(user).some((d) => d.id === secret), sees);
    assert.equal(store.getCloudDocument(secret, user) !== null, sees);
    assert.ok(store.getCloudDocuments(user).some((d) => d.id === shared));
    assert.ok(store.getCloudDocument('cuda_kernel', user), 'documents stored before owners existed stay shared');
  }
});

test('coordinates stay closed to others when the owner has already filled the cache', () => {
  const { store } = engine;
  assert.equal(store.getCloudCoordinates(secret, 1, OWNER)?.chunks.length, 1);
  assert.equal(store.getCloudCoordinates(secret, 1, OWNER)?.cacheHit, true);
  assert.equal(store.getCloudCoordinates(secret, 1, STRANGER), null);
  assert.equal(store.getCloudCoordinates(secret, null, null), null);
});

test('a search finds private passages for their owner only, and a foreign document is not a search of everything', async () => {
  const found = async (user: string | null, documentIds: string[] | null = null) =>
    (await engine.search({ query: 'zebra payment', documentIds }, user)).candidates.map((c) => c.chunk.documentId);
  assert.ok((await found(OWNER)).includes(secret));
  for (const user of [STRANGER, null]) {
    const ids = await found(user);
    assert.ok(ids.includes(shared) && !ids.includes(secret));
    assert.deepEqual(await found(user, [secret]), []);
  }
});

test('the same file is a duplicate for one owner and a new document for another', async () => {
  const upload = async (user: string | null) => (await engine.ingest([note('again.md', SECRET_TEXT)], user)).results[0];
  assert.deepEqual([(await upload(OWNER)).status, (await upload(OWNER)).document?.id], ['duplicate', secret]);
  const other = await upload(STRANGER);
  assert.equal(other.status, 'indexed');
  assert.notEqual(other.document?.id, secret);
  assert.equal(engine.store.deleteCloudDocument(other.document!.id, STRANGER), true);
});

test('nobody else deletes a private document, and its owner is never named', () => {
  const { store } = engine;
  assert.equal(store.deleteCloudDocument(secret, STRANGER), false);
  assert.equal(store.deleteCloudDocument(secret, null), false);
  const shown = JSON.stringify([store.toPublicDocument(store.getCloudDocument(secret, OWNER)!), store.getCloudDocumentSummaries(OWNER)]);
  assert.ok(shown.includes('"isPrivate":true') && !shown.includes(OWNER));
});

test('the routes name the session user to the API, never the one a browser claims, and keep its 404', async () => {
  const { NextRequest } = await import('next/server');
  const { createSessionToken, SESSION_COOKIE_NAME } = await import('@/lib/auth-store');
  const { GET } = await import('@/app/api/v1/documents/[id]/route');
  const open = async (user: string | null) => {
    const headers: Record<string, string> = { 'X-Veritas-User': OWNER };
    if (user) headers.cookie = `${SESSION_COOKIE_NAME}=${createSessionToken({ id: user, name: 'A', email: 'a@example.test', createdAt: '' })}`;
    const res = await GET(new NextRequest(`http://localhost/api/v1/documents/${secret}`, { headers }), {
      params: Promise.resolve({ id: secret }),
    });
    return [res.status, coreCalls.at(-1)?.user, res.headers.get('cache-control')];
  };

  coreStatus = 503; // the Node.js store answers, with the same rule
  assert.deepEqual(await open(null), [404, undefined, 'private, no-store']);
  assert.deepEqual(await open(STRANGER), [404, STRANGER, 'private, no-store']);
  assert.deepEqual(await open(OWNER), [200, OWNER, 'private, no-store']);
  coreStatus = 404; // the API has decided
  assert.deepEqual(await open(OWNER), [404, OWNER, 'private, no-store']);
});
