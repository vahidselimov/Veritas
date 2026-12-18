'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useT, useTerm } from '@/lib/i18n';
import type { SearchSettings } from '@/lib/search-settings';
import type { HybridSearchResponseDto, SearchCandidateDto } from '@/types/document';
import { AskForm } from './AskForm';
import { AnswerActions } from './AnswerActions';
import { CitationButton, GroundedAnswer, PastTurn } from './GroundedAnswer';
import { SearchControls } from './SearchControls';
import { useScopeLabel, type ScopeProps } from './ScopePicker';
import { BTN, LINK } from './ui';
import type { GroundedChat } from './useGroundedChat';

interface ResearchStreamProps {
  chat: GroundedChat;
  searchResult: HybridSearchResponseDto | null;
  /** The question being searched for right now. */
  pendingQuestion: string | null;
  searchError: string | null;
  scope: ScopeProps;
  settings: SearchSettings;
  onSettingsChange: (change: Partial<SearchSettings>) => void;
  blockTypes: string[];
  onBlockTypesChange: (types: string[]) => void;
  activeCandidateId: string | null;
  onSelectCandidate: (candidate: SearchCandidateDto, index: number) => void;
  onAsk: (question: string) => void;
  onRetry: () => void;
  answerSaved: boolean;
  onToggleSaved: () => void;
  /** Shown while nothing has been asked yet. */
  documentName: string | null;
  /** On a phone the cited passage takes the place of the question box. */
  sheetOpen: boolean;
}

function highlightTerms(text: string, terms: string[] = []): React.ReactNode {
  const escaped = terms.filter((w) => w.trim().length >= 2).map((w) => w.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return text;
  const known = new Set(terms.map((w) => w.trim().toLowerCase()));
  return text.split(new RegExp(`\\b(${escaped.join('|')})\\b`, 'gi')).map((part, i) =>
    known.has(part.toLowerCase()) ? (
      <mark key={i} data-testid="excerpt-hit-highlight" className="bg-accent/25 text-amber-200">
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

const shorten = (text: string) => (text.length > 260 ? `${text.slice(0, 260).trimEnd()}...` : text);

export const ResearchStream: React.FC<ResearchStreamProps> = ({
  chat,
  searchResult,
  pendingQuestion,
  searchError,
  scope,
  settings,
  onSettingsChange,
  blockTypes,
  onBlockTypesChange,
  activeCandidateId,
  onSelectCandidate,
  onAsk,
  onRetry,
  answerSaved,
  onToggleSaved,
  documentName,
  sheetOpen,
}) => {
  const t = useT();
  const term = useTerm();
  const scopeLabel = useScopeLabel(scope);
  const [explained, setExplained] = useState(false);

  const { current } = chat;
  const past = pendingQuestion && current && current.question !== pendingQuestion ? [...chat.turns, current] : chat.turns;
  const question = pendingQuestion ?? searchResult?.query ?? current?.question ?? null;
  const candidates = searchResult?.candidates ?? [];
  const suggestions = [t('studio.prompt_summarize'), t('studio.prompt_compare'), t('studio.prompt_methods')];

  // With earlier turns above it, a new question would otherwise start below the fold
  const questionRef = useRef<HTMLDivElement>(null);
  const pastCount = past.length;
  useEffect(() => {
    if (pastCount > 0) questionRef.current?.scrollIntoView({ block: 'start' });
  }, [pastCount, question]);

  return (
    <section aria-label={t('answer.answer')} className="flex-1 lg:basis-1/2 min-w-0 flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-8 py-5 lg:py-7">
        <div className="max-w-[660px] mx-auto space-y-6">
          {past.map((turn, i) => (
            <PastTurn key={`${i}-${turn.question}`} turn={turn} activeCandidateId={activeCandidateId} onSelect={onSelectCandidate} />
          ))}

          <div ref={questionRef} className="scroll-mt-6">
            <p data-testid="scope-line" className="mb-2 text-[14px] text-textSecondary break-words">
              {t('answer.searched_in', { scope: scopeLabel })}
            </p>
            <h1
              data-testid="active-query-heading"
              className="text-[20px] sm:text-[24px] leading-[1.18] font-semibold tracking-[-0.01em] break-words"
            >
              {question ?? t('reader.ask_about', { name: documentName ?? '' })}
            </h1>
            {searchResult && searchResult.semanticStatus !== 'ready' && (
              <p role="status" data-testid="semantic-status" className="mt-4 pl-3 border-l-2 border-zinc-500 text-[14px] text-zinc-300">
                {t(searchResult.semanticStatus === 'indexing' ? 'stream.semantic_indexing' : 'stream.semantic_unavailable')}
              </p>
            )}
          </div>

          {searchError !== null && (
            <p role="alert" data-testid="search-error-banner" className="border border-status-fail/60 px-4 py-3 text-red-300">
              {t('page.search_failed')}
              {searchError && ` (${searchError})`}
            </p>
          )}

          {question === null ? (
            <div className="space-y-5">
              <p className="text-[16px] leading-[1.6] text-textSecondary">{t('reader.ask_hint')}</p>
              <div className="flex flex-wrap gap-2.5">
                {suggestions.map((text, i) => (
                  <button key={text} type="button" data-testid={`quick-prompt-${i}`} onClick={() => onAsk(text)} className={`${BTN} py-2 text-left`}>
                    {text}
                  </button>
                ))}
              </div>
            </div>
          ) : pendingQuestion ? (
            <p role="status" className="text-[16px] text-textSecondary">{t('answer.searching')}</p>
          ) : (
            <>
              {searchResult && candidates.length === 0 ? (
                <p data-testid="search-empty-state" className="text-[16px] leading-[1.6] text-textSecondary">
                  {t('answer.nothing_found')}
                </p>
              ) : (
                current && (
                  <div data-tour="citations" className="space-y-5">
                    <GroundedAnswer
                      current={current}
                      activeCandidateId={activeCandidateId}
                      onSelect={onSelectCandidate}
                      onStop={chat.stop}
                      onRetry={onRetry}
                    />
                    <AnswerActions turn={current} saved={answerSaved} onToggleSaved={onToggleSaved} />
                    <div data-testid="live-grounded-passages">
                      <h2 className="text-[16px] font-semibold mb-1">{t('answer.sources')}</h2>
                      <ol>
                        {current.sources.map((source, i) => {
                          const { cand } = source;
                          const active = cand.chunk.id === activeCandidateId;
                          return (
                            <li
                              key={cand.chunk.id}
                              data-source-id={cand.chunk.id}
                              data-selected={active}
                              className={`py-3 flex gap-3 border-b border-panelBorder ${active ? 'bg-panel' : ''}`}
                            >
                              <span className="pt-0.5 shrink-0">
                                <CitationButton
                                  number={i + 1}
                                  source={source}
                                  active={active}
                                  testId={`search-citation-${i + 1}`}
                                  onSelect={onSelectCandidate}
                                />
                              </span>
                              <div className="min-w-0">
                                <p className="text-[13px] text-textSecondary break-words">
                                  {cand.documentName}
                                  {t('answer.page')} {cand.chunk.pageNumber}
                                </p>
                                <p className="text-[14px] leading-[1.55] text-zinc-300 break-words">
                                  {highlightTerms(shorten(cand.chunk.content), cand.matchedTerms)}
                                </p>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  </div>
                )
              )}

              {searchResult && (
                <div>
                  <button
                    type="button"
                    data-testid="retrieval-trace-toggle"
                    aria-expanded={explained}
                    onClick={() => setExplained(!explained)}
                    className={LINK}
                  >
                    {explained ? t('answer.hide_how') : t('answer.how')}
                  </button>
                  {explained && (
                    <div data-testid="retrieval-trace-drawer" className="mt-3 space-y-6">
                      <p className="text-textSecondary">
                        {t('answer.how_text', { n: searchResult.totalCandidatesConsidered, kept: current?.sources.length ?? 0 })}
                      </p>
                      <SearchControls
                        settings={settings}
                        onSettingsChange={onSettingsChange}
                        blockTypes={blockTypes}
                        onBlockTypesChange={onBlockTypesChange}
                        chat={chat}
                      />
                      <div className="space-y-3">
                        <h2 className="text-[16px] font-semibold">{t('answer.scores')}</h2>
                        <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-mono text-textSecondary">
                          <span data-testid="search-engine-badge">{searchResult.engine}</span>
                          <span data-testid="rerank-status-badge">
                            {searchResult.reranked !== false ? t('stream.rerank_on') : t('stream.rerank_off')}
                          </span>
                          <span>{searchResult.lookupMs.toFixed(1)} ms</span>
                          <span>RRF k={searchResult.rrfK}</span>
                        </p>
                        {/* The chosen passage stays listed even when it ranks below the first six */}
                        {candidates.map((cand, idx) =>
                          idx >= 6 && cand.chunk.id !== activeCandidateId ? null : (
                            <button
                              key={cand.chunk.id}
                              type="button"
                              data-testid={`trace-candidate-${idx}`}
                              onClick={() => onSelectCandidate(cand, idx)}
                              className={`block w-full text-left p-3 border rounded-[2px] text-[13px] font-mono tabular-nums ${
                                cand.chunk.id === activeCandidateId ? 'border-accent' : 'border-panelBorder hover:border-zinc-500'
                              }`}
                            >
                              <span className="block font-sans text-[14px] break-words">
                                {idx + 1}. {cand.documentName}
                                {t('answer.page')} {cand.chunk.pageNumber}, {term(cand.chunk.blockType).toLowerCase()}
                              </span>
                              <span className="block text-textSecondary">
                                RRF {cand.rrfScore.toFixed(5)}
                                {typeof cand.rerankScore === 'number' && `, RR ${cand.rerankScore.toFixed(2)}`}
                              </span>
                              <span className="block text-textSecondary">
                                {t('answer.by_meaning')} #{cand.denseRank ?? '-'} ({cand.denseScore.toFixed(2)}), {t('answer.by_words')} #
                                {cand.sparseRank ?? '-'} ({cand.sparseScore.toFixed(2)})
                              </span>
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div className={`${sheetOpen ? 'hidden lg:block' : ''} shrink-0 px-4 sm:px-8 py-3 sm:pb-4 border-t border-panelBorder lg:border-t-0`}>
        <div className="max-w-[660px] mx-auto">
          <AskForm
            scope={scope}
            onAsk={onAsk}
            busy={pendingQuestion !== null}
            placeholder={question === null ? t('ask.placeholder') : t('ask.follow_up')}
          />
        </div>
      </div>
    </section>
  );
};
