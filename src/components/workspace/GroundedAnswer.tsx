'use client';

import { useT } from '@/lib/i18n';
import type { MessageKey } from '@/lib/i18n/messages';
import React from 'react';
import { parseCitations } from '@/lib/grounded-answer';
import type { SearchCandidateDto } from '@/types/document';
import type { AnswerStatus, ChatSource, ChatTurn, CurrentAnswer } from './useGroundedChat';

type SelectSource = (candidate: SearchCandidateDto, index: number) => void;

interface CitedTextProps {
  answer: string;
  sources: ChatSource[];
  streaming?: boolean;
  testIdPrefix: string;
  activeCandidateId: string | null;
  onSelect?: SelectSource;
}

const CitedText: React.FC<CitedTextProps> = ({ answer, sources, streaming, testIdPrefix, activeCandidateId, onSelect }) => {
  const t = useT();
  return (
  <p className="text-sm text-textPrimary leading-relaxed whitespace-pre-wrap select-text">
    {parseCitations(answer, sources.length, streaming).map((segment, i) => {
      if (segment.type === 'text') return <React.Fragment key={i}>{segment.text}</React.Fragment>;
      const { cand, index } = sources[segment.index - 1];
      const active = cand.chunk.id === activeCandidateId;
      return (
        <button
          key={i}
          type="button"
          data-testid={`${testIdPrefix}-${segment.index}`}
          onClick={() => onSelect?.(cand, Math.max(0, index))}
          title={`${cand.documentName}${t('answer.page')} ${cand.chunk.pageNumber}`}
          className={`inline-flex px-1.5 mx-0.5 text-xs font-mono font-bold rounded-[2px] border transition duration-75 active:scale-[0.98] ${
            active ? 'bg-accent border-accent text-obsidian' : 'border-accent/60 text-accent hover:bg-accent/15'
          }`}
        >
          [{segment.index}]
        </button>
      );
    })}
  </p>
);
};

interface PastTurnProps {
  turn: ChatTurn;
  activeCandidateId: string | null;
  onSelect?: SelectSource;
}

export const PastTurn: React.FC<PastTurnProps> = ({ turn, activeCandidateId, onSelect }) => (
  <div data-testid="chat-turn" className="border border-panelBorder bg-panel/40 rounded-[2px] p-4">
    <h3 className="text-xs font-medium text-textSecondary mb-2">{turn.question}</h3>
    <CitedText
      answer={turn.answer}
      sources={turn.sources}
      testIdPrefix="turn-citation"
      activeCandidateId={activeCandidateId}
      onSelect={onSelect}
    />
  </div>
);

const MESSAGES: Partial<Record<AnswerStatus, MessageKey>> = {
  unavailable: 'answer.unavailable',
  failed: 'answer.failed',
};

const ACTION =
  'px-1.5 py-0.5 border border-panelBorder rounded-[2px] text-textSecondary hover:text-textPrimary hover:border-zinc-500';

interface GroundedAnswerProps {
  current: CurrentAnswer;
  activeCandidateId: string | null;
  onSelect?: SelectSource;
  onStop: () => void;
  onRetry: () => void;
}

export const GroundedAnswer: React.FC<GroundedAnswerProps> = ({ current, activeCandidateId, onSelect, onStop, onRetry }) => {
  const t = useT();
  const { status, answer, sources, model, seconds } = current;
  const busy = status === 'waiting' || status === 'streaming';

  return (
    <div data-testid="grounded-answer" data-status={status} aria-busy={busy} className="mb-4 pb-4 border-b border-panelBorder">
      <div className="flex justify-between items-center gap-2 mb-2 text-[11px] font-mono text-textSecondary">
        <span>{t('answer.answer')}</span>
        <span className="flex items-center gap-2">
          <span data-testid="answer-meta">
            {status === 'waiting'
              ? t('answer.generating')
              : [model, seconds && `${seconds.toFixed(1)}s`, status === 'stopped' && t('answer.stopped')].filter(Boolean).join(' · ')}
          </span>
          <button
            type="button"
            data-testid={busy ? 'answer-stop' : 'answer-retry'}
            onClick={busy ? onStop : onRetry}
            className={ACTION}
          >
            {busy ? t('answer.stop') : t('answer.retry')}
          </button>
        </span>
      </div>
      {MESSAGES[status] ? (
        <p className="text-xs text-textSecondary">{t(MESSAGES[status]!)}</p>
      ) : (
        <CitedText
          answer={answer}
          sources={sources}
          streaming={status === 'streaming'}
          testIdPrefix="answer-citation"
          activeCandidateId={activeCandidateId}
          onSelect={onSelect}
        />
      )}
    </div>
  );
};
