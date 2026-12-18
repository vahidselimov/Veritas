import { NextRequest, NextResponse } from 'next/server';
import { getCloudDocumentSummaries } from '@/lib/cloud-store';
import { callCoreApi, NO_STORE, sessionUserId } from '@/lib/core-api';

export async function GET(req: NextRequest) {
  const userId = sessionUserId(req);
  try {
    const res = await callCoreApi('documents/summary', userId);
    if (res.ok) return NextResponse.json(await res.json(), { headers: NO_STORE });
  } catch {
    // Fallback when .NET API is in standby
  }

  return NextResponse.json(getCloudDocumentSummaries(userId), { headers: NO_STORE });
}
