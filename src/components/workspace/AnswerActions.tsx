'use client';

import React, { useState } from 'react';
import { useT } from '@/lib/i18n';
import { formatWithSources } from '@/lib/library';
import { copyText, downloadText } from '@/lib/export';
import { BTN } from './ui';
import type { CurrentAnswer } from './useGroundedChat';

interface AnswerActionsProps {
  turn: CurrentAnswer;
  saved: boolean;
  onToggleSaved: () => void;
}

export const AnswerActions: React.FC<AnswerActionsProps> = ({ turn, saved, onToggleSaved }) => {
  const t = useT();
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  if (turn.status === 'waiting' || turn.status === 'streaming') return null;
  const answered = turn.answer.trim() !== '';
  const sources = turn.sources.map((s) => s.cand);

  const copy = async () => {
    const text = formatWithSources({ answer: turn.answer, sources }, { sources: t('answer.sources'), page: t('copy.page') });
    setCopied((await copyText(text)) ? 'yes' : 'failed');
    setTimeout(() => setCopied(null), 2500);
  };

  const download = (format: 'md' | 'json') => {
    const cited = sources.map((s, i) => ({
      citation: i + 1,
      document: s.documentName,
      page: s.chunk.pageNumber,
      rrfScore: s.rrfScore,
      rerankScore: s.rerankScore ?? null,
      excerpt: s.chunk.content,
    }));
    const content =
      format === 'json'
        ? JSON.stringify({ exportedAt: new Date().toISOString(), query: turn.question, answer: turn.answer, sources: cited }, null, 2)
        : [
            `# ${turn.question}`,
            ...(answered ? [turn.answer.trim()] : []),
            `## ${t('answer.sources')}`,
            cited.map((s) => `- **[${s.citation}] ${s.document}, ${t('copy.page')} ${s.page}**\n  > ${s.excerpt.replace(/\s+/g, ' ')}`).join('\n'),
          ].join('\n\n');
    downloadText(`veritas-answer.${format}`, content, format === 'json' ? 'application/json' : 'text/markdown');
  };

  return (
    <div className="flex flex-wrap items-center gap-2.5 text-[14px]">
      {answered && (
        <>
          <button type="button" data-testid="answer-save" aria-pressed={saved} onClick={onToggleSaved} className={saved ? `${BTN} bg-panelHover` : BTN}>
            {saved ? t('answer.saved') : t('answer.save')}
          </button>
          <button type="button" data-testid="answer-copy" onClick={copy} className={BTN}>
            <span aria-live="polite">
              {copied === 'yes' ? t('answer.copied') : copied === 'failed' ? t('answer.copy_failed') : t('answer.copy')}
            </span>
          </button>
        </>
      )}
      <button type="button" data-testid="export-answer-md" onClick={() => download('md')} className={BTN}>
        {t('studio.export_md')}
      </button>
      <button type="button" data-testid="export-answer-json" onClick={() => download('json')} className={BTN}>
        {t('studio.export_json')}
      </button>
    </div>
  );
};
