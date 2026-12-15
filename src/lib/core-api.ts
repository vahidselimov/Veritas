import { NextResponse } from 'next/server';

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
