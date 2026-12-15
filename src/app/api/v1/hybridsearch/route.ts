import { NextRequest, NextResponse } from 'next/server';
import { searchCloudCorpusHybrid } from '@/lib/hybrid-search';

const CORE_API_URL = process.env.CORE_API_URL || 'http://localhost:5000';

/** Same limit in the .NET HybridSearchController. */
const MAX_QUERY = 1000;

interface HybridSearchPayload {
  query?: string;
  embedding?: number[] | null;
  denseWeight?: number;
  topK?: number;
  documentId?: string | null;
  documentIds?: string[] | null;
  blockTypes?: string[] | null;
  enableRerank?: boolean;
  rrfK?: number;
  sourceLimit?: number;
}

export async function POST(req: NextRequest) {
  let body: HybridSearchPayload;
  try {
    body = (await req.json()) as HybridSearchPayload;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON search payload.', code: 'INVALID_PAYLOAD' },
      { status: 400 }
    );
  }

  const query = typeof body.query === 'string' ? body.query.trim() : '';
  const hasEmbedding = Array.isArray(body.embedding) && body.embedding.length > 0;
  if (!query && !hasEmbedding) {
    return NextResponse.json(
      { error: 'A non-empty search query or embedding vector is required.', code: 'EMPTY_QUERY' },
      { status: 400 }
    );
  }

  if (query.length > MAX_QUERY) {
    return NextResponse.json(
      { error: `The query is longer than ${MAX_QUERY} characters.`, code: 'QUERY_TOO_LONG' },
      { status: 400 }
    );
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    const res = await fetch(`${CORE_API_URL}/api/v1/hybridsearch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      const data = await res.json();
      return NextResponse.json(data, {
        headers: {
          'X-Veritas-RRF-K': res.headers.get('X-Veritas-RRF-K') || '60',
          'X-Veritas-Reranked': res.headers.get('X-Veritas-Reranked') || 'true',
          'X-Veritas-Search-Engine': 'dotnet-pgvector',
        },
      });
    }
  } catch {
    // Fallback cleanly to Node.js in-memory BM25 + Cosine RRF engine when .NET 9 is in standby
  }

  const cloudResult = await searchCloudCorpusHybrid({
    query,
    embedding: body.embedding ?? null,
    denseWeight: body.denseWeight,
    topK: body.topK,
    documentId: body.documentId ?? null,
    documentIds: Array.isArray(body.documentIds) ? body.documentIds : null,
    blockTypes: body.blockTypes ?? null,
    enableRerank: body.enableRerank,
    rrfK: body.rrfK,
    sourceLimit: body.sourceLimit,
  });

  return NextResponse.json(cloudResult, {
    headers: {
      'X-Veritas-RRF-K': String(cloudResult.rrfK),
      'X-Veritas-Reranked': cloudResult.reranked ? 'true' : 'false',
      'X-Veritas-Search-Engine': 'node-cloud-parity',
    },
  });
}
