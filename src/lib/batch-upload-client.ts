import type { BatchIngestionResponse } from '@/types/document';

/** Someone signed in or out since the page said who would see the files, so nothing was uploaded. */
export class SessionChangedError extends Error {}

/** `userId` is who the page shows as signed in: null for a guest, undefined while that is not known. */
export async function uploadDocumentsBatch(
  files: FileList | File[],
  userId: string | null | undefined
): Promise<BatchIngestionResponse> {
  const fileArray = Array.from(files);
  if (fileArray.length === 0) {
    throw new Error('No files selected.');
  }

  const formData = new FormData();
  for (const file of fileArray) {
    formData.append('files', file);
  }

  const res = await fetch(`/api/v1/documents/upload-batch${userId === undefined ? '' : `?for=${userId ?? 'guest'}`}`, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    if (err.code === 'SESSION_CHANGED') throw new SessionChangedError(err.error);
    throw new Error(err.error || `Batch upload failed (${res.status})`);
  }

  return res.json();
}
