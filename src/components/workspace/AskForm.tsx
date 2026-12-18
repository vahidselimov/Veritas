'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { BTN_PRIMARY } from './ui';
import { ScopePicker, type ScopeProps } from './ScopePicker';

interface AskFormProps {
  scope: ScopeProps;
  onAsk: (question: string) => void;
  busy: boolean;
  /** The home page shows a larger box than the one under an answer. */
  large?: boolean;
  placeholder: string;
  /** Stands next to the scope button. */
  children?: React.ReactNode;
}

export const AskForm: React.FC<AskFormProps> = ({ scope, onAsk, busy, large = false, placeholder, children }) => {
  const t = useT();
  const [question, setQuestion] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Ctrl/Cmd + K goes to the question
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const submit = () => {
    const asked = question.trim();
    if (!asked || busy) return;
    onAsk(asked);
    setQuestion('');
  };

  return (
    <form
      data-tour="query"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className={`bg-panel border border-[#333338] rounded-[2px] flex flex-col focus-within:border-zinc-500 ${large ? 'p-3.5 gap-2.5' : 'p-3 gap-2'}`}
    >
      <textarea
        ref={inputRef}
        data-testid="research-query-input"
        rows={large ? 2 : 1}
        maxLength={1000}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        aria-label={t('ask.label')}
        placeholder={placeholder}
        className={`w-full bg-transparent resize-none outline-none placeholder:text-textSecondary ${
          large ? 'text-[16px] lg:text-[17px] leading-[1.4]' : 'px-1 pt-1 text-[16px] lg:text-[15px] leading-[1.4]'
        }`}
      />
      <div className={`flex items-center justify-between gap-2.5 ${large ? 'flex-wrap' : ''}`}>
        <div className="flex flex-wrap gap-2.5 min-w-0">
          {children}
          <ScopePicker {...scope} />
        </div>
        <button type="submit" data-testid="run-query-button" disabled={busy} className={`${BTN_PRIMARY} shrink-0`}>
          {busy ? t('stream.searching') : t('ask.submit')}
        </button>
      </div>
    </form>
  );
};
