import { NextRequest, NextResponse } from 'next/server';
import { getCloudDocuments, toPublicDocument } from '@/lib/cloud-store';
import { callCoreApi, NO_STORE, sessionUserId } from '@/lib/core-api';

export async function GET(req: NextRequest) {
  const userId = sessionUserId(req);
  try {
    const res = await callCoreApi('documents', userId);
    if (res.ok) return NextResponse.json(await res.json(), { headers: NO_STORE });
  } catch {
    // Fallback if .NET API is in standby
  }

  return NextResponse.json(getCloudDocuments(userId).map(toPublicDocument), { headers: NO_STORE });
}
