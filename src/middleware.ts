import { NextRequest, NextResponse } from 'next/server';
import { checkRequest, createRateLimiter, isAuthorized, limitsFor } from '@/lib/request-guard';

export const config = { runtime: 'nodejs', matcher: ['/((?!_next/static|_next/image|icon.svg).*)'] };

const allow = createRateLimiter();

export function middleware(req: NextRequest) {
  // /health stays open for container health checks.
  if (req.nextUrl.pathname !== '/health' && !isAuthorized(req.headers.get('authorization'), process.env.VERITAS_PASSWORD)) {
    return new NextResponse('Password required.', {
      status: 401,
      headers: { 'WWW-Authenticate': 'Basic realm="VERITAS", charset="UTF-8"' },
    });
  }
  // The raw URL keeps "%2F" escaped; nextUrl may not.
  const pathname = new URL(req.url).pathname;
  if (!pathname.startsWith('/api/')) return NextResponse.next();

  const refusal = checkRequest({ method: req.method, pathname, headers: req.headers });
  if (refusal) {
    return NextResponse.json({ error: refusal.error, code: refusal.code }, { status: refusal.status });
  }

  // A proxy appends the address it saw, so only the last entry is not chosen by the client.
  const client = req.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || 'unknown';
  const { group, client: perClient, total } = limitsFor(req.method, pathname);
  if (!allow(`${group}:${client}`, perClient) || (total !== undefined && !allow(group, total))) {
    return NextResponse.json(
      { error: 'Too many requests. Try again in a minute.', code: 'RATE_LIMITED' },
      { status: 429, headers: { 'Retry-After': '60' } }
    );
  }
  return NextResponse.next();
}
