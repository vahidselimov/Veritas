'use client';

import React from 'react';
import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/lib/i18n/messages';
import { parseCitations } from '@/lib/grounded-answer';
import type { SearchCandidateDto } from '@/types/document';
import { BTN } from './ui';
import type { AnswerStatus, ChatSource, ChatTurn, CurrentAnswer } from './useGroundedChat';

type SelectSource = (candidate: SearchCandidateDto, index: number) => void;

interface CitationButtonProps {
  number: number;
  source: ChatSource;
  active: boolean;
  testId: string;
  onSelect: SelectSource;
}

export const CitationButton: React.FC<CitationButtonProps> = ({ number, source: { cand, index }, active, testId, onSelect }) => {
  const t = useT();
  const place = `${cand.documentName}${t('answer.page')} ${cand.chunk.pageNumber}`;
  return (
    <button
      type="button"
      data-testid={testId}
      data-tour-citation={number === 1 ? '' : undefined}
      aria-pressed={active}
      aria-label={`${t('answer.source')} ${number}: ${place}`}
      title={place}
      onClick={() => onSelect(cand, Math.max(0, index))}
      className={`inline-flex items-center justify-center min-w-[28px] h-[24px] lg:min-w-[24px] lg:h-[21px] px-1.5 mx-0.5 align-baseline border border-accent rounded-[2px] text-[14px] leading-none font-semibold transition duration-75 active:scale-[0.98] ${
        active ? 'bg-accent text-[#18181B]' : 'text-accent hover:bg-accent/15'
      }`}
    >
      {number}
    </button>
  );
};

interface CitedTextProps {
  answer: string;
  sources: ChatSource[];
  streaming?: boolean;
  testIdPrefix: string;
  activeCandidateId: string | null;
  onSelect: SelectSource;
  className?: string;
}

const CitedText: React.FC<CitedTextProps> = ({ answer, sources, streaming, testIdPrefix, activeCandidateId, onSelect, className = '' }) => (
  <p className={`whitespace-pre-wrap break-words ${className}`}>
    {parseCitations(answer, sources.length, streaming).map((segment, i) => {
      if (segment.type === 'text') return <React.Fragment key={i}>{segment.text}</React.Fragment>;
      const source = sources[segment.index - 1];
      return (
        <CitationButton
          key={i}
          number={segment.index}
          source={source}
          active={source.cand.chunk.id === activeCandidateId}
          testId={`${testIdPrefix}-${segment.index}`}
          onSelect={onSelect}
        />
      );
    })}
  </p>
);

interface PastTurnProps {
  turn: ChatTurn;
  activeCandidateId: string | null;
  onSelect: SelectSource;
}

export const PastTurn: React.FC<PastTurnProps> = ({ turn, activeCandidateId, onSelect }) => {
  const t = useT();
  return (
    <article data-testid="chat-turn" className="pb-8 border-b border-panelBorder">
      <h2 className="text-[16px] leading-snug font-semibold mb-3">{turn.question}</h2>
      {turn.answer.trim() ? (
        <CitedText
          answer={turn.answer}
          sources={turn.sources}
          testIdPrefix="turn-citation"
          activeCandidateId={activeCandidateId}
          onSelect={onSelect}
          className="text-[15px] leading-[1.7] text-zinc-300"
        />
      ) : (
        <p className="text-textSecondary">{t('answer.none')}</p>
      )}
    </article>
  );
};

const MESSAGES: Partial<Record<AnswerStatus, MessageKey>> = {
  unavailable: 'answer.unavailable',
  failed: 'answer.failed',
};

interface GroundedAnswerProps {
  current: CurrentAnswer;
  activeCandidateId: string | null;
  onSelect: SelectSource;
  onStop: () => void;
  onRetry: () => void;
}

export const GroundedAnswer: React.FC<GroundedAnswerProps> = ({ current, activeCandidateId, onSelect, onStop, onRetry }) => {
  const t = useT();
  const { status, answer, sources, model, seconds } = current;
  const busy = status === 'waiting' || status === 'streaming';
  const message = MESSAGES[status] ?? (status === 'stopped' && !answer.trim() ? 'answer.none' : null);
  const cites =
    status === 'done' ? parseCitations(answer, sources.length).some((s) => s.type === 'citation') : null;
  const meta = [model, seconds && `${seconds.toFixed(1)} s`, status === 'stopped' && t('answer.stopped')].filter(Boolean);

  return (
    <div data-testid="grounded-answer" data-status={status} aria-busy={busy} className="space-y-4">
      {message ? (
        <p className="text-textSecondary">{t(message)}</p>
      ) : status === 'waiting' ? (
        <p role="status" className="text-[16px] text-textSecondary">{t('answer.generating')}</p>
      ) : (
        <CitedText
          answer={answer}
          sources={sources}
          streaming={status === 'streaming'}
          testIdPrefix="answer-citation"
          activeCandidateId={activeCandidateId}
          onSelect={onSelect}
          className="text-[15px] sm:text-[16px] leading-[1.7]"
        />
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-textSecondary">
        <button type="button" data-testid={busy ? 'answer-stop' : 'answer-retry'} onClick={busy ? onStop : onRetry} className={BTN}>
          {busy ? t('answer.stop') : t('answer.retry')}
        </button>
        {cites !== null && (
          <span data-testid="citation-status">{cites ? t('stream.source_cited') : t('stream.no_source_cited')}</span>
        )}
        {meta.length > 0 && <span data-testid="answer-meta">{meta.join(', ')}</span>}
      </div>
    </div>
  );
};
