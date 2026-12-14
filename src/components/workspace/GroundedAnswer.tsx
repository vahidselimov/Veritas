'use client';

import React, { useEffect, useState } from 'react';
import { parseCitations } from '@/lib/grounded-answer';
import type { SearchCandidateDto } from '@/types/document';

export interface CitedSource {
  cand: SearchCandidateDto;
  index: number;
}

interface GroundedAnswerProps {
  question: string;
  sources: CitedSource[];
  activeCandidateId: string | null;
  onSelect?: (candidate: SearchCandidateDto, index: number) => void;
}

type Status = 'waiting' | 'streaming' | 'done' | 'unavailable' | 'failed';

const MESSAGES: Partial<Record<Status, string>> = {
  unavailable: 'No language model is reachable. The cited passages are listed below.',
  failed: 'The answer could not be generated. The cited passages are listed below.',
};

export const GroundedAnswer: React.FC<GroundedAnswerProps> = ({ question, sources, activeCandidateId, onSelect }) => {
  const [answer, setAnswer] = useState('');
  const [status, setStatus] = useState<Status>('waiting');
  const [model, setModel] = useState('');
  // A new answer is needed only when the question or the cited passages change.
  const requestKey = JSON.stringify({
    question,
    sources: sources.map(({ cand }) => ({
      documentName: cand.documentName,
      page: cand.chunk.pageNumber,
      content: cand.chunk.content,
    })),
  });

  useEffect(() => {
    const controller = new AbortController();
    setAnswer('');
    setStatus('waiting');

    const run = async () => {
      try {
        const res = await fetch('/api/v1/answer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: requestKey,
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          setStatus(res.status === 503 ? 'unavailable' : 'failed');
          return;
        }
        setModel(res.headers.get('X-Veritas-Model') ?? '');
        setStatus('streaming');
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let text = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += value;
          setAnswer(text);
        }
        setStatus(text.trim() ? 'done' : 'failed');
      } catch {
        if (!controller.signal.aborted) setStatus('failed');
      }
    };

    // Waits out rapid re-ranking (slider drags) before starting a generation.
    const timer = setTimeout(run, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [requestKey]);

  return (
    <div data-testid="grounded-answer" data-status={status} className="mb-4 pb-4 border-b border-panelBorder">
      <div className="flex justify-between gap-2 mb-2 text-[11px] font-mono text-textSecondary">
        <span>Answer</span>
        <span>{status === 'waiting' ? 'Generating...' : model}</span>
      </div>
      {MESSAGES[status] ? (
        <p className="text-xs text-textSecondary">{MESSAGES[status]}</p>
      ) : (
        <p className="text-sm text-textPrimary leading-relaxed whitespace-pre-wrap select-text">
          {parseCitations(answer, sources.length, status === 'streaming').map((segment, i) => {
            if (segment.type === 'text') return <React.Fragment key={i}>{segment.text}</React.Fragment>;
            const { cand, index } = sources[segment.index - 1];
            const active = cand.chunk.id === activeCandidateId;
            return (
              <button
                key={i}
                type="button"
                data-testid={`answer-citation-${segment.index}`}
                onClick={() => onSelect?.(cand, index)}
                title={`${cand.documentName}, page ${cand.chunk.pageNumber}`}
                className={`inline-flex px-1.5 mx-0.5 text-xs font-mono font-bold rounded-[2px] border transition duration-75 active:scale-[0.98] ${
                  active ? 'bg-accent border-accent text-obsidian' : 'border-accent/60 text-accent hover:bg-accent/15'
                }`}
              >
                [{segment.index}]
              </button>
            );
          })}
        </p>
      )}
    </div>
  );
};
