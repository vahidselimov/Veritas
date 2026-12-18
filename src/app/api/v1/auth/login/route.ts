import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateUser,
  createSessionToken,
  SESSION_COOKIE_NAME,
} from '@/lib/auth-store';

export async function POST(req: NextRequest) {
  let body: { email?: string; password?: string };
  try {
    body = (await req.json()) as { email?: string; password?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const result = authenticateUser(
    String(body.email ?? ''),
    String(body.password ?? '')
  );

  if (result.error || !result.user) {
    return NextResponse.json({ error: result.error || 'Invalid credentials.' }, { status: 401 });
  }

  const token = createSessionToken(result.user);
  const res = NextResponse.json({ user: result.user }, { status: 200 });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}
