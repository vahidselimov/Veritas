import fs from 'node:fs';
import { NextRequest, NextResponse } from 'next/server';
import {
  getCloudCoordinates,
  getCloudDocument,
  upsertCloudDocument,
} from '@/lib/cloud-store';
import { parsePdf } from '@/lib/cloud-ingestion';
import { PARSE_TIMEOUT_MS, timeoutResponse } from '@/lib/core-api';

const CORE_API_URL = process.env.CORE_API_URL || 'http://localhost:5000';

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const res = await fetch(`${CORE_API_URL}/api/v1/documents/${id}/reparse`, {
      method: 'POST',
      signal: AbortSignal.timeout(PARSE_TIMEOUT_MS),
    });

    if (res.ok) {
      const data = await res.json();
      return NextResponse.json(data);
    }
  } catch (error) {
    const timedOut = timeoutResponse(error);
    if (timedOut) return timedOut;
    // Cloud preview fallback
  }

  const existing = getCloudDocument(id);
  if (existing && existing.filePath && fs.existsSync(existing.filePath) && existing.name.toLowerCase().endsWith('.pdf')) {
    const buffer = fs.readFileSync(existing.filePath);
    const parsed = await parsePdf(buffer, id, existing.name);
    upsertCloudDocument(
      { ...existing, status: parsed.status, totalPages: parsed.totalPages, updatedAt: new Date().toISOString() },
      parsed.chunks,
      parsed.pageMetrics
    );
  }

  const cached = getCloudCoordinates(id, null);
  return NextResponse.json(cached, {
    headers: { 'X-Coordinate-Cache': cached.cacheHit ? 'HIT' : 'MISS' },
  });
}
