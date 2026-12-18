import fs from 'node:fs';
import { NextRequest, NextResponse } from 'next/server';
import { getCloudCoordinates, getCloudDocument, upsertCloudDocument } from '@/lib/cloud-store';
import { parsePdf } from '@/lib/cloud-ingestion';
import { callCoreApi, isFinal, NO_STORE, notFound, PARSE_TIMEOUT_MS, sessionUserId, timeoutResponse } from '@/lib/core-api';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = sessionUserId(req);

  try {
    const res = await callCoreApi(`documents/${id}/reparse`, userId, {
      method: 'POST',
      signal: AbortSignal.timeout(PARSE_TIMEOUT_MS),
    });
    if (res.ok) return NextResponse.json(await res.json(), { headers: NO_STORE });
    if (isFinal(res)) return notFound();
  } catch (error) {
    const timedOut = timeoutResponse(error);
    if (timedOut) return timedOut;
    // Cloud preview fallback
  }

  const existing = getCloudDocument(id, userId);
  if (!existing) return notFound();
  if (existing.filePath && fs.existsSync(existing.filePath) && existing.name.toLowerCase().endsWith('.pdf')) {
    const buffer = fs.readFileSync(existing.filePath);
    const parsed = await parsePdf(buffer, id, existing.name);
    upsertCloudDocument(
      { ...existing, status: parsed.status, totalPages: parsed.totalPages, updatedAt: new Date().toISOString() },
      parsed.chunks,
      parsed.pageMetrics
    );
  }

  const cached = getCloudCoordinates(id, null, userId);
  if (!cached) return notFound();
  return NextResponse.json(cached, { headers: { ...NO_STORE, 'X-Coordinate-Cache': cached.cacheHit ? 'HIT' : 'MISS' } });
}
