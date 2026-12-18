import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veritas-library-'));
process.env.VERITAS_DATA_DIR = dir;
delete process.env.AUTH_SECRET;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const folder = (id: string) => ({ type: 'putFolder' as const, item: { id, name: id, documentIds: [] } });

test('each user has a library of their own that stays on disk', async () => {
  const { changeLibrary, readLibrary } = await import('@/lib/library-store');
  changeLibrary('user-1', [folder('exam')]);
  changeLibrary('user-1', [folder('work')]);
  assert.deepEqual(readLibrary('user-1').folders.map((f) => f.id), ['exam', 'work']);
  assert.deepEqual(readLibrary('user-2').folders, []);
  assert.throws(() => readLibrary('../users'));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'library')), ['user-1.json']);
});

test('a session cannot be forged from what is public about the server', async () => {
  process.env.VERITAS_PASSWORD = 'shared-with-everyone';
  const { createSessionToken, verifySessionToken } = await import('@/lib/auth-store');
  const { createHmac, createHash } = await import('node:crypto');
  const user = { id: 'user-1', name: 'A', email: 'a@example.test', createdAt: '' };
  const token = createSessionToken(user);
  assert.equal(verifySessionToken(token)?.id, 'user-1');

  const [payload] = token.split('.');
  const guessable = ['shared-with-everyone', createHash('sha256').update(process.cwd() + ':veritas-studio').digest('hex')];
  for (const key of guessable) {
    assert.equal(verifySessionToken(`${payload}.${createHmac('sha256', key).update(payload).digest('base64url')}`), null);
  }

  // The key is kept, so a restart does not sign everyone out
  globalThis.__veritasAuthSecret = undefined;
  assert.equal(verifySessionToken(token)?.id, 'user-1');
});
