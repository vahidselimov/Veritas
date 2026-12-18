'use client';

import React, { useCallback, useState } from 'react';
import { Upload as UploadIcon, X } from 'lucide-react';
import { SessionChangedError, uploadDocumentsBatch } from '@/lib/batch-upload-client';
import { useT, useTerm } from '@/lib/i18n';
import { documentHref } from '@/lib/routes';
import type { BatchIngestionResponse } from '@/types/document';
import { BTN } from './ui';

export interface Uploader {
  busy: boolean;
  report: BatchIngestionResponse | null;
  /** What to tell the reader when nothing was uploaded. */
  failure: 'upload.failed' | 'upload.session_changed' | null;
  upload: (files: FileList | File[]) => Promise<void>;
  dismiss: () => void;
}

export function useUploader(
  userId: string | null | undefined,
  onUploaded: (report: BatchIngestionResponse) => void,
  onSessionChanged: () => void
): Uploader {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<BatchIngestionResponse | null>(null);
  const [failure, setFailure] = useState<Uploader['failure']>(null);

  const upload = useCallback(
    async (files: FileList | File[]) => {
      if (files.length === 0) return;
      setBusy(true);
      setFailure(null);
      setReport(null);
      try {
        const result = await uploadDocumentsBatch(files, userId);
        setReport(result);
        onUploaded(result);
      } catch (error) {
        const changed = error instanceof SessionChangedError;
        if (changed) onSessionChanged();
        setFailure(changed ? 'upload.session_changed' : 'upload.failed');
      } finally {
        setBusy(false);
      }
    },
    [userId, onUploaded, onSessionChanged]
  );
  const dismiss = useCallback(() => {
    setReport(null);
    setFailure(null);
  }, []);

  return { busy, report, failure, upload, dismiss };
}

export const UploadButton: React.FC<{ uploader: Uploader; className?: string }> = ({ uploader, className = BTN }) => {
  const t = useT();
  return (
    <label
      className={`${className} cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-textPrimary ${
        uploader.busy ? 'opacity-60 pointer-events-none' : ''
      }`}
    >
      <UploadIcon className="w-[18px] h-[18px]" aria-hidden />
      <span>{uploader.busy ? t('upload.reading') : t('upload.button')}</span>
      <input
        type="file"
        multiple
        data-testid="upload-input"
        accept=".pdf,.md,.txt"
        disabled={uploader.busy}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          void uploader.upload(files);
        }}
        className="sr-only"
      />
    </label>
  );
};

/** Says who will see the files, before they are chosen. Until it is known whether someone is signed in, it keeps the line free. */
export const UploadAudience: React.FC<{ signedIn: boolean | undefined }> = ({ signedIn }) => {
  const t = useT();
  if (signedIn === undefined) return <p aria-hidden="true" className="text-[14px]">&nbsp;</p>;
  return (
    <p data-testid="upload-audience" className="text-[14px] text-textSecondary">
      {t(signedIn ? 'upload.only_you' : 'upload.everyone')}
    </p>
  );
};

export const UploadReport: React.FC<{ uploader: Uploader }> = ({ uploader }) => {
  const t = useT();
  const term = useTerm();
  const { report, failure, dismiss } = uploader;
  if (!report && !failure) return null;

  return (
    <div role="status" data-testid="upload-report" className="border border-[#333338] bg-panel rounded-[2px] p-4">
      <div className="flex items-start justify-between gap-3">
        <p className={failure ? 'text-status-fail' : 'font-medium'}>
          {report
            ? t('upload.summary', { n: report.indexedCount, dup: report.duplicateCount, err: report.rejectedCount })
            : failure && t(failure)}
        </p>
        <button type="button" onClick={dismiss} aria-label={t('auth.close')} className="p-2 -m-2 text-textSecondary hover:text-textPrimary">
          <X className="w-5 h-5" aria-hidden />
        </button>
      </div>
      {report && (
        <ul className="mt-3 max-h-56 overflow-y-auto text-[14px]">
          {report.results.map((item, i) => (
            <li key={`${item.fileName}-${i}`} className="py-1.5 border-t border-panelBorder flex flex-wrap justify-between gap-x-4">
              {item.document ? (
                <a href={documentHref(item.document.id)} className="min-w-0 break-all underline underline-offset-4">
                  {item.fileName}
                </a>
              ) : (
                <span className="min-w-0 break-all">{item.fileName}</span>
              )}
              <span className={item.status === 'rejected' ? 'text-status-fail' : 'text-textSecondary'}>
                {item.errorCode ? term(item.errorCode, 'error', item.errorMessage ?? term(item.status)) : t(`upload.${item.status}`)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
