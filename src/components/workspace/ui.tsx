'use client';

import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useT } from '@/lib/i18n';

/** Controls are at least 44px tall, so they can be pressed on a phone. */
const PRESS =
  'min-h-[44px] lg:min-h-[36px] inline-flex items-center justify-center gap-2 rounded-[2px] transition duration-75 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none';
export const BTN = `${PRESS} px-3.5 border border-[#333338] text-textPrimary hover:bg-panelHover`;
export const BTN_PRIMARY = `${PRESS} px-4 bg-textPrimary text-obsidian font-semibold hover:bg-white`;
export const BTN_INK = `${PRESS} px-4 bg-[#18181B] text-paper text-[13px] hover:bg-black`;
export const BTN_PAPER = `${PRESS} px-3.5 border border-[#A8A69E] text-[#18181B] hover:bg-paperDark`;
export const LINK = 'min-h-[44px] lg:min-h-[36px] inline-flex items-center text-zinc-300 underline underline-offset-4 hover:text-white';
export const FIELD =
  'w-full min-h-[46px] lg:min-h-[40px] px-4 bg-panel border border-[#333338] rounded-[2px] text-[16px] lg:text-[14px] text-textPrimary placeholder:text-textSecondary';
export const PAGE = 'w-full max-w-[1120px] mx-auto px-4 sm:px-6';
export const H1 = 'text-[24px] sm:text-[28px] leading-[1.1] font-semibold tracking-[-0.02em]';
/** A cited passage on paper. */
export const MARKED = 'bg-[#FBE3B4] outline outline-2 outline-accent';

/** "field-notes_v2.pdf" reads as "field notes v2" on a cover. */
export const titleFromName = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_-]+/g, ' ');

interface ModalProps {
  title: string;
  onClose: () => void;
  testId?: string;
  children: React.ReactNode;
}

/** The browser's own dialog: it keeps the focus inside, closes with Escape and returns the focus. */
export const Modal: React.FC<ModalProps> = ({ title, onClose, testId, children }) => {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      data-testid={testId}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-auto w-[calc(100%-32px)] max-w-[520px] max-h-[85dvh] p-0 overflow-hidden bg-panel text-textPrimary border border-[#333338] rounded-[2px] backdrop:bg-black/75"
    >
      <div className="flex flex-col max-h-[85dvh] p-5 sm:p-6 gap-4">
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-[17px] leading-tight font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('auth.close')} className={`${BTN} w-[44px] lg:w-[36px] !px-0 shrink-0 -mt-1.5`}>
            <X className="w-5 h-5" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
};
