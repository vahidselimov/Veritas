import { NextRequest, NextResponse } from 'next/server';
import { getCloudCoordinates } from '@/lib/cloud-store';
import { callCoreApi, isFinal, NO_STORE, notFound, sessionUserId } from '@/lib/core-api';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = sessionUserId(req);
  const page = req.nextUrl.searchParams.get('pageNumber');

  try {
    const res = await callCoreApi(`documents/${id}/chunks${page ? `?pageNumber=${encodeURIComponent(page)}` : ''}`, userId);
    if (res.ok) {
      return NextResponse.json(await res.json(), {
        headers: {
          ...NO_STORE,
          'X-Coordinate-Cache': res.headers.get('X-Coordinate-Cache') || 'MISS',
          'X-Coordinate-Lookup-Ms': res.headers.get('X-Coordinate-Lookup-Ms') || '0',
        },
      });
    }
    if (isFinal(res)) return notFound();
  } catch {
    // Fallback when .NET 9 backend is in standby
  }

  const result = getCloudCoordinates(id, page ? Number(page) : null, userId);
  if (!result) return notFound();
  return NextResponse.json(result.chunks, {
    headers: {
      ...NO_STORE,
      'X-Coordinate-Cache': result.cacheHit ? 'HIT' : 'MISS',
      'X-Coordinate-Lookup-Ms': String(result.lookupMs),
    },
  });
}
