'use client';

import React from 'react';
import { useT } from '@/lib/i18n';
import type { SearchCandidateDto } from '@/types/document';
import { BTN_INK, BTN_PAPER, MARKED } from './ui';

interface SourceSheetProps {
  source: SearchCandidateDto;
  onClose: () => void;
  onOpenPage: () => void;
  onSaveQuote: () => void;
  saved: boolean;
}

/** On a phone a cited passage opens here, under the answer, so the answer stays on the screen. */
export const SourceSheet: React.FC<SourceSheetProps> = ({ source, onClose, onOpenPage, onSaveQuote, saved }) => {
  const t = useT();
  return (
    <section data-testid="source-sheet" aria-label={t('answer.source')} className="lg:hidden shrink-0 bg-paper text-[#18181B] px-4 pt-2 pb-4">
      <div className="flex items-center justify-between gap-3 text-[13px] text-[#5B5A55]">
        <span className="min-w-0 truncate">
          {source.documentName}
          {t('answer.page')} {source.chunk.pageNumber}
        </span>
        <button type="button" onClick={onClose} className="min-h-[44px] lg:min-h-[36px] px-1 font-medium text-[#18181B]">
          {t('auth.close')}
        </button>
      </div>
      <div className="max-h-[28dvh] overflow-y-auto p-0.5">
        <p className={`${MARKED} px-3 py-2.5 font-editorial text-[15px] leading-[1.45] break-words`}>{source.chunk.content}</p>
      </div>
      <div className="mt-3.5 grid grid-cols-2 gap-2">
        <button type="button" data-testid="sheet-open-page" onClick={onOpenPage} className={BTN_INK}>
          {t('reader.open_page')}
        </button>
        <button type="button" data-testid="sheet-save-quote" onClick={onSaveQuote} className={BTN_PAPER}>
          {saved ? t('canvas.edit_note') : t('canvas.write_note')}
        </button>
      </div>
    </section>
  );
};
