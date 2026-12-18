/** Checks every API request passes before a route runs. Used by src/middleware.ts. */
import { createHash, timingSafeEqual } from 'node:crypto';

export interface GuardedRequest {
  method: string;
  /** As sent, with percent escapes still in place. */
  pathname: string;
  headers: Headers;
}

export interface Refusal {
  status: number;
  code: string;
  error: string;
}

const MB = 1024 * 1024;
/** Matches the batch ceiling of the .NET API. */
const MAX_UPLOAD_BYTES = 250 * MB;
const MAX_JSON_BYTES = MB;
const DOCUMENT_ID = /^[\w-]{1,64}$/;

const isUpload = (pathname: string) => /^\/api\/v1\/documents\/upload(?:-batch)?\/?$/.test(pathname);

function isFromAnotherSite(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site');
  if (site) return site !== 'same-origin' && site !== 'none';
  const origin = headers.get('origin');
  if (origin === null) return false;
  try {
    return new URL(origin).host !== (headers.get('x-forwarded-host') ?? headers.get('host'));
  } catch {
    return true;
  }
}

export function checkRequest({ method, pathname, headers }: GuardedRequest): Refusal | null {
  // The id becomes part of the .NET URL, so "..%2F" must never get that far.
  const id = pathname.match(/^\/api\/v1\/documents\/([^/]+)/)?.[1];
  if (id !== undefined && !DOCUMENT_ID.test(id)) {
    return { status: 400, code: 'INVALID_ID', error: 'The document id is not valid.' };
  }
  if (method === 'GET' || method === 'HEAD') return null;

  if (isFromAnotherSite(headers)) {
    return { status: 403, code: 'CROSS_SITE_REQUEST', error: 'Requests from other sites are not accepted.' };
  }
  const length = headers.get('content-length');
  if (!length && headers.has('transfer-encoding')) {
    return { status: 411, code: 'LENGTH_REQUIRED', error: 'A Content-Length header is required.' };
  }
  if (Number(length) > (isUpload(pathname) ? MAX_UPLOAD_BYTES : MAX_JSON_BYTES)) {
    return { status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'The request is too large.' };
  }
  return null;
}

const WINDOW_MS = 60_000;
const MAX_TRACKED_KEYS = 10_000;

/** Counts requests per key in one-minute windows. State lives in this process only. */
export function createRateLimiter() {
  const windows = new Map<string, { startedAt: number; count: number }>();
  return (key: string, perMinute: number, now = Date.now()): boolean => {
    const current = windows.get(key);
    if (current && now - current.startedAt < WINDOW_MS) return ++current.count <= perMinute;
    if (windows.size >= MAX_TRACKED_KEYS) {
      for (const [k, w] of windows) if (now - w.startedAt >= WINDOW_MS) windows.delete(k);
      if (windows.size >= MAX_TRACKED_KEYS) windows.clear();
    }
    windows.set(key, { startedAt: now, count: 1 });
    return true;
  };
}

/** Requests per minute: for one client, and for everyone together where each call costs model time. */
export function limitsFor(method: string, pathname: string): { group: string; client: number; total?: number } {
  if (method === 'POST' && pathname.startsWith('/api/v1/answer')) return { group: 'answer', client: 20, total: 60 };
  if (method === 'POST' && isUpload(pathname)) return { group: 'upload', client: 60 };
  if (method === 'POST' && pathname.startsWith('/api/v1/hybridsearch')) return { group: 'search', client: 240 };
  // Guessing a password must take too long to be worth it
  if (method === 'POST' && /^\/api\/v1\/auth\/(?:login|register)\/?$/.test(pathname)) return { group: 'auth', client: 20 };
  return { group: 'other', client: 1200 };
}

/** HTTP Basic with any user name. Always passes when no password is configured. */
export function isAuthorized(header: string | null, password: string | undefined): boolean {
  if (!password) return true;
  const encoded = header?.match(/^Basic\s+(\S+)$/i)?.[1];
  if (!encoded) return false;
  const given = Buffer.from(encoded, 'base64').toString('utf8').replace(/^[^:]*:/, '');
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(password));
}
