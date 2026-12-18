import { NextRequest, NextResponse } from 'next/server';
import { deleteCloudDocument, getCloudDocument, toPublicDocument } from '@/lib/cloud-store';
import { callCoreApi, isFinal, NO_STORE, notFound, sessionUserId } from '@/lib/core-api';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = sessionUserId(req);
  try {
    const res = await callCoreApi(`documents/${id}`, userId);
    if (res.ok) return NextResponse.json(await res.json(), { headers: NO_STORE });
    if (isFinal(res)) return notFound();
  } catch {
    // Fallback
  }

  const cloudDoc = getCloudDocument(id, userId);
  return cloudDoc ? NextResponse.json(toPublicDocument(cloudDoc), { headers: NO_STORE }) : notFound();
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = sessionUserId(req);
  try {
    const res = await callCoreApi(`documents/${id}`, userId, { method: 'DELETE' });
    if (res.ok) return NextResponse.json(await res.json().catch(() => ({ deleted: true, id })));
    if (isFinal(res)) return notFound();
  } catch {
    // Fallback to cloud store
  }

  return deleteCloudDocument(id, userId) ? NextResponse.json({ deleted: true, id }) : notFound();
}
