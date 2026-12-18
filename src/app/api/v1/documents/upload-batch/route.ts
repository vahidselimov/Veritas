import { NextRequest, NextResponse } from 'next/server';
import { MAX_BATCH_FILES, ingestBatchInCloud } from '@/lib/cloud-ingestion';
import { callCoreApi, PARSE_TIMEOUT_MS, sessionUserId, timeoutResponse } from '@/lib/core-api';

export async function POST(req: NextRequest) {
  // Whoever is signed in owns the upload; without an account everyone sees it
  const userId = sessionUserId(req);
  // The page has told the reader who will see the files. After a session ends, a private file must not become a shared one.
  const meantFor = req.nextUrl.searchParams.get('for');
  if (meantFor !== null && meantFor !== (userId ?? 'guest')) {
    return NextResponse.json({ error: 'The session has changed. Nothing was uploaded.', code: 'SESSION_CHANGED' }, { status: 409 });
  }
  try {
    const formData = await req.formData();
    const rawFiles = formData.getAll('files').filter((f): f is File => f instanceof File);

    if (rawFiles.length === 0) {
      return NextResponse.json(
        { error: 'No files provided in batch.', code: 'EMPTY_BATCH' },
        { status: 400 }
      );
    }

    if (rawFiles.length > MAX_BATCH_FILES) {
      return NextResponse.json(
        { error: `Batch limit is ${MAX_BATCH_FILES} files per request.`, code: 'BATCH_LIMIT_EXCEEDED' },
        { status: 400 }
      );
    }

    const fileBuffers = await Promise.all(
      rawFiles.map(async (f) => ({
        name: f.name,
        type: f.type,
        buffer: Buffer.from(await f.arrayBuffer()),
      }))
    );

    // 1. Forward multi-document batch to .NET 9 Core API when online
    try {
      const fwdFormData = new FormData();
      for (const item of fileBuffers) {
        fwdFormData.append(
          'files',
          new Blob([item.buffer], { type: item.type || 'application/octet-stream' }),
          item.name
        );
      }

      const res = await callCoreApi('documents/upload-batch', userId, {
        method: 'POST',
        body: fwdFormData,
        signal: AbortSignal.timeout(PARSE_TIMEOUT_MS),
      });

      if (res.status < 500) {
        const data = await res.json();
        return NextResponse.json(data, { status: res.status });
      }
    } catch (error) {
      const timedOut = timeoutResponse(error);
      if (timedOut) return timedOut;
      // .NET 9 Core unreachable (e.g., ocaq.dev cloud deploy) -> fall back to Node batch engine
    }

    // 2. Cloud Parity Mode: Batch validate, deduplicate & parse in Node.js
    const rebuiltFiles = fileBuffers.map(
      (item) => new File([item.buffer], item.name, { type: item.type })
    );
    return NextResponse.json(await ingestBatchInCloud(rebuiltFiles, userId));
  } catch (err: unknown) {
    console.error('[upload-batch] failed:', err);
    return NextResponse.json({ error: 'Batch upload failed.' }, { status: 500 });
  }
}
