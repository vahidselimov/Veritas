'use client';

import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { downloadText } from '@/lib/export';
import { formatDay } from '@/lib/format-day';
import { useLanguage, useT } from '@/lib/i18n';
import { groupByDay, type LibraryData, type SavedQuote } from '@/lib/library';
import { answerHref, documentHref } from '@/lib/routes';
import { countCitations } from './HomeView';
import { BTN, FIELD, PAGE } from './ui';

interface HistoryViewProps {
  data: LibraryData;
  ready: boolean;
  signedIn: boolean;
  onEditQuote: (quote: SavedQuote) => void;
  onRemove: (from: 'conversations' | 'quotes', id: string) => void;
}

const H1 = 'text-[22px] sm:text-[24px] leading-[1.1] font-semibold tracking-[-0.01em]';

export const HistoryView: React.FC<HistoryViewProps> = ({ data, ready, signedIn, onEditQuote, onRemove }) => {
  const t = useT();
  const { language } = useLanguage();
  const [filter, setFilter] = useState('');
  const needle = filter.trim().toLowerCase();
  const conversations = data.conversations.filter((c) =>
    c.turns.some((turn) => `${turn.question} ${turn.answer}`.toLowerCase().includes(needle))
  );

  const downloadQuotes = () => {
    const text = data.quotes
      .map((q) =>
        [
          `> ${q.text.replace(/\s*\n\s*/g, '\n> ')}`,
          ...(q.note ? [q.note] : []),
          `${q.documentName}, ${t('copy.page')} ${q.page}`,
        ].join('\n\n')
      )
      .join('\n\n---\n\n');
    downloadText('veritas-quotes.md', `# ${t('history.quotes')}\n\n${text}\n`, 'text/markdown');
  };

  return (
    <div className={`${PAGE} py-6 sm:py-8 flex flex-wrap gap-x-12 gap-y-10`}>
      <section className="min-w-0 max-w-full flex-[1_1_460px]">
        <h1 className={`${H1} mb-5`}>{t('history.title')}</h1>
        <input
          type="search"
          data-testid="history-search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label={t('history.search')}
          placeholder={t('history.search')}
          className={FIELD}
        />
        {!signedIn && <p className="mt-3 text-[14px] text-textSecondary">{t('history.guest_note')}</p>}
        {ready && conversations.length === 0 && (
          <p className="mt-8 text-textSecondary">{needle ? t('history.no_match') : t('history.empty')}</p>
        )}
        {groupByDay(conversations).map((day) => (
          <div key={day.date.getTime()}>
            <h2 className="mt-7 mb-2 text-[15px] font-medium text-textSecondary">{formatDay(day, language, t)}</h2>
            <ul className="border-t border-panelBorder">
              {day.items.map((c) => (
                <li key={c.id} data-testid="history-item" className="flex items-center border-b border-panelBorder hover:bg-panelHover">
                  <a href={answerHref(c.id)} className="min-w-0 flex-1 px-3 py-2.5">
                    <span className="block text-[16px] leading-[1.35] font-medium break-words">{c.turns[0].question}</span>
                    <span className="text-[14px] text-textSecondary">
                      {t('history.citations', { n: countCitations(c) })}
                      {c.turns.length > 1 && `, ${t('history.questions', { n: c.turns.length })}`}
                    </span>
                  </a>
                  <button
                    type="button"
                    onClick={() => onRemove('conversations', c.id)}
                    aria-label={`${t('history.delete')}: ${c.turns[0].question}`}
                    className="w-[44px] lg:w-[36px] h-[44px] lg:h-[36px] shrink-0 flex items-center justify-center text-textSecondary hover:text-status-fail"
                  >
                    <Trash2 className="w-[18px] h-[18px]" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section className="min-w-0 max-w-full flex-[1_1_560px]">
        <div className="mb-5 min-h-[44px] lg:min-h-[36px] flex flex-wrap items-center justify-between gap-3">
          <h2 className={H1}>{t('history.quotes')}</h2>
          {data.quotes.length > 0 && (
            <button type="button" data-testid="quotes-download" onClick={downloadQuotes} className={BTN}>
              {t('history.download_all')}
            </button>
          )}
        </div>
        {ready && data.quotes.length === 0 && <p className="text-textSecondary">{t('history.no_quotes')}</p>}
        <ul className="flex flex-col gap-4">
          {data.quotes.map((quote) => (
            <li key={quote.id} data-testid="saved-quote" className="bg-paper text-[#18181B] px-4 sm:px-5 py-4">
              <blockquote className="font-editorial text-[16px] leading-[1.45] break-words">
                <span className={quote.conversationId ? 'whitespace-pre-wrap' : 'bg-[#FBE3B4]'}>{quote.text}</span>
              </blockquote>
              {quote.note && <p data-testid="saved-quote-note" className="mt-3.5 text-[#3F3E3A] whitespace-pre-wrap break-words">{quote.note}</p>}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-x-5 text-[14px] text-[#5B5A55]">
                <span className="min-w-0 break-words">
                  {quote.documentName}
                  {t('answer.page')} {quote.page}
                </span>
                <span className="flex flex-wrap gap-x-5 font-medium text-[#18181B]">
                  <button type="button" data-testid="quote-remove" onClick={() => onRemove('quotes', quote.id)} className="min-h-[44px] lg:min-h-[36px] hover:underline underline-offset-4">
                    {t('history.delete')}
                  </button>
                  <button type="button" data-testid="quote-edit" onClick={() => onEditQuote(quote)} className="min-h-[44px] lg:min-h-[36px] hover:underline underline-offset-4">
                    {quote.note ? t('canvas.edit_note') : t('history.add_note')}
                  </button>
                  <a
                    data-testid="quote-open"
                    href={quote.conversationId ? answerHref(quote.conversationId) : documentHref(quote.documentId, quote.page, quote.chunkId)}
                    className="min-h-[44px] lg:min-h-[36px] flex items-center underline underline-offset-4"
                  >
                    {quote.conversationId ? t('history.open_answer') : t('history.open_page')}
                  </a>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
