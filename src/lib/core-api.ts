import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/auth-store';

const CORE_API_URL = process.env.CORE_API_URL || 'http://localhost:5000';
const ANSWER_TIMEOUT_MS = 5000;

/** Documents can be private, so no copy may stay in the browser after signing out. */
export const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** Null for a guest. */
export const sessionUserId = (req: NextRequest): string | null =>
  verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value)?.id ?? null;

/**
 * Asks the .NET API on behalf of a user. Every request to it goes through here: the API believes the user it is told,
 * so nothing the browser sent as a header may reach it. Throws when the API is down or slow.
 */
export async function callCoreApi(path: string, userId: string | null, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.delete('X-Veritas-User');
  if (userId) headers.set('X-Veritas-User', userId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANSWER_TIMEOUT_MS);
  try {
    return await fetch(`${CORE_API_URL}/api/v1/${path}`, { cache: 'no-store', signal: controller.signal, ...init, headers });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * True when the API has decided, so the Node.js store must not be asked. It is asked after a server error, and for an
 * id that is not a UUID (400), which only that store can hold.
 */
export const isFinal = (res: Response) => res.status < 500 && res.status !== 400;

export const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });

/** Reading a scanned PDF takes minutes. Node.js gives up waiting for a response after five. */
export const PARSE_TIMEOUT_MS = 290_000;

/**
 * The .NET API was still working when time ran out. It is running, so handing the file to the Node.js engine would
 * only repeat the work and store the document in the wrong place.
 */
export function timeoutResponse(error: unknown): NextResponse | null {
  if (!(error instanceof Error) || error.name !== 'TimeoutError') return null;
  return NextResponse.json(
    { error: 'Reading the documents took too long. Those already finished are saved; send the rest again.', code: 'PARSE_TIMEOUT' },
    { status: 504 }
  );
}
