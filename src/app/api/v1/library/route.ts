import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/auth-store';
import { parseChange } from '@/lib/library';
import { changeLibrary, readLibrary } from '@/lib/library-store';

const MAX_CHANGES = 1000;

const userOf = (req: NextRequest) => verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
const signInFirst = () => NextResponse.json({ error: 'Sign in first.', code: 'NOT_SIGNED_IN' }, { status: 401 });

/** History, quotes and folders of the signed-in user. */
export async function GET(req: NextRequest) {
  const user = userOf(req);
  if (!user) return signInFirst();
  return NextResponse.json(readLibrary(user.id), { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const user = userOf(req);
  if (!user) return signInFirst();
  const body = (await req.json().catch(() => null)) as { changes?: unknown } | null;
  const sent = Array.isArray(body?.changes) ? body.changes : [];
  const changes = sent.map(parseChange);
  if (sent.length === 0 || sent.length > MAX_CHANGES || changes.some((c) => c === null)) {
    return NextResponse.json({ error: 'The changes are not valid.', code: 'INVALID_CHANGES' }, { status: 400 });
  }
  return NextResponse.json(changeLibrary(user.id, changes.flatMap((c) => c ?? [])), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
