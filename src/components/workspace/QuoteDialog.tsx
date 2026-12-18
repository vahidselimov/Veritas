'use client';

import React, { useState } from 'react';
import { useT } from '@/lib/i18n';
import type { SavedQuote } from '@/lib/library';
import { BTN_PRIMARY, FIELD, Modal } from './ui';

interface QuoteDialogProps {
  quote: SavedQuote;
  onSave: (quote: SavedQuote) => void;
  onClose: () => void;
}

export const QuoteDialog: React.FC<QuoteDialogProps> = ({ quote, onSave, onClose }) => {
  const t = useT();
  const [note, setNote] = useState(quote.note);
  return (
    <Modal title={t('quote.title')} testId="quote-dialog" onClose={onClose}>
      <blockquote className="max-h-40 overflow-y-auto bg-paper text-[#18181B] p-4 font-editorial text-[15px] leading-[1.45]">
        {quote.text}
      </blockquote>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ ...quote, note: note.trim() });
        }}
        className="flex flex-col gap-4"
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-textSecondary text-[14px]">{t('quote.note')}</span>
          <textarea
            data-testid="quote-note"
            autoFocus
            rows={3}
            maxLength={4000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={`${FIELD} py-3 bg-obsidian resize-y`}
          />
        </label>
        <button type="submit" data-testid="quote-save" className={BTN_PRIMARY}>
          {t('quote.save')}
        </button>
      </form>
    </Modal>
  );
};
