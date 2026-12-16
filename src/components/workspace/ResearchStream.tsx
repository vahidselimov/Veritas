'use client';

import { useT, useTerm } from '@/lib/i18n';
import { messages } from '@/lib/i18n/messages';
import React, { useState, useEffect, useRef } from 'react';
import {
  RotateCcw,
  User,
  Sparkles,
  GitCommit,
  ChevronDown,
  CheckCheck,
  Search,
  Crosshair,
} from 'lucide-react';
import type { HybridSearchResponseDto, SearchCandidateDto } from '@/types/document';
import { parseCitations } from '@/lib/grounded-answer';
import { GroundedAnswer, PastTurn } from './GroundedAnswer';
import type { GroundedChat } from './useGroundedChat';

interface ResearchStreamProps {
  activeCitation: number | null;
  onCitationClick: (citationIndex: number) => void;
  onClearSession: () => void;
  onSubmitQuery: (query: string) => void;
  searchResult?: HybridSearchResponseDto | null;
  isSearching?: boolean;
  searchError?: string | null;
  searchScope?: 'corpus' | 'document';
  onSearchScopeChange?: (scope: 'corpus' | 'document') => void;
  activeDocumentName?: string;
  includedCount?: number;
  onClearIncluded?: () => void;
  denseWeight?: number;
  rrfK?: number;
  topK?: number;
  activeCandidateId?: string | null;
  chat: GroundedChat;
  onSelectCandidate?: (candidate: SearchCandidateDto, index: number) => void;
  className?: string;
}

function renderHighlightedExcerpt(
  text: string,
  matchedTerms?: string[]
): React.ReactNode {
  if (!matchedTerms || matchedTerms.length === 0) return text;
  const escaped = matchedTerms
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return text;

  const regex = new RegExp(`\\b(${escaped.join('|')})\\b`, 'gi');
  const parts = text.split(regex);
  if (parts.length <= 1) return text;

  const termSet = new Set(matchedTerms.map((t) => t.toLowerCase()));
  return parts.map((part, idx) =>
    termSet.has(part.toLowerCase()) ? (
      <mark
        key={`ex-${idx}`}
        data-testid="excerpt-hit-highlight"
        className="bg-accent/25 text-amber-200 px-0.5 rounded-[1px]"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={`ex-${idx}`}>{part}</React.Fragment>
    )
  );
}

export const ResearchStream: React.FC<ResearchStreamProps> = ({
  activeCitation,
  onCitationClick,
  onClearSession,
  onSubmitQuery,
  searchResult = null,
  isSearching = false,
  searchError = null,
  searchScope = 'corpus',
  onSearchScopeChange,
  activeDocumentName = 'cuda_kernel.pdf',
  includedCount = 0,
  onClearIncluded,
  denseWeight = 65,
  rrfK = 60,
  topK = 40,
  chat,
  activeCandidateId = null,
  onSelectCandidate,
  className = '',
}) => {
  const t = useT();
  const term = useTerm();
  const [traceOpen, setTraceOpen] = useState(false);
  const [queryInput, setQueryInput] = useState(
    'How does the custom CUDA memory management bypass page-locking overhead during batch tensor streaming?'
  );
  const inputRef = useRef<HTMLInputElement>(null);

  // The untouched sample question follows the interface language
  const sampleQuestion = t('stream.how_does_the_custom');
  useEffect(() => {
    setQueryInput((typed) =>
      messages['stream.how_does_the_custom'].includes(typed) ? sampleQuestion : typed
    );
  }, [sampleQuestion]);

  // Says only that a citation exists; nothing here checks that the source supports the sentence
  const answer = chat.current;
  const answerCites =
    answer?.status === 'done'
      ? parseCitations(answer.answer, answer.sources.length).some((s) => s.type === 'citation')
      : null;

  // Global Cmd/Ctrl + K focuses research query bar
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  // Automatically expand Retrieval Trace when live hybrid results arrive
  useEffect(() => {
    if (searchResult) {
      setTraceOpen(true);
    }
  }, [searchResult]);

  // With earlier turns above it, a new question would otherwise start below the fold.
  const queryCardRef = useRef<HTMLDivElement>(null);
  const turnCount = chat.turns.length;
  useEffect(() => {
    if (turnCount > 0) queryCardRef.current?.scrollIntoView({ block: 'start' });
  }, [turnCount]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (queryInput.trim()) {
      onSubmitQuery(queryInput.trim());
    }
  };

  const candidates = searchResult?.candidates ?? [];
  // The answer's sources: this search's passages, plus ones cited in the previous turn.
  const sources = chat.current?.sources ?? [];
  const topDenseScore =
    candidates.length > 0 ? Math.max(...candidates.map((c) => c.denseScore)) : 0;
  const topSparseScore =
    candidates.length > 0 ? Math.max(...candidates.map((c) => c.sparseScore)) : 0;

  return (
    <section
      className={`w-full md:w-[46%] xl:w-[42%] md:max-w-[48%] md:border-r border-panelBorder flex-1 md:flex-initial flex flex-col bg-obsidian overflow-hidden select-none ${className}`}
    >
      {/* Sessiya Başlığı */}
      <div className="h-10 border-b border-panelBorder px-4 flex items-center justify-between text-xs font-mono bg-panel/70 shrink-0">
        <div className="flex items-center gap-2 font-sans text-xs min-w-0">
          <span className="font-medium text-textPrimary shrink-0">{t('stream.active_session')}</span>
          <span className="text-zinc-600 shrink-0">/</span>
          <span className="text-zinc-400 font-mono text-[11px] truncate">
            {searchResult ? t('stream.rrf_live', { k: searchResult.rrfK }) : t('stream.query_884_ax')}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs font-mono shrink-0">
          {searchResult && (
            <span
              data-testid="rerank-status-badge"
              className={`text-[10px] px-1.5 py-0.5 border rounded-[1px] ${
                searchResult.reranked !== false
                  ? 'border-accent/50 text-amber-200 bg-accent/10'
                  : 'border-panelBorder text-zinc-400 bg-obsidian'
              }`}
            >
              {searchResult.reranked !== false ? t('stream.rerank_on') : t('stream.rerank_off')}
            </span>
          )}
          <span className="text-zinc-500 text-[11px]">
            {searchResult ? (
              <>
                D:{Math.round(searchResult.effectiveDenseWeight * 100)}/S:
                <span className="text-zinc-300 font-medium">
                  {Math.round(searchResult.effectiveSparseWeight * 100)}
                </span>
              </>
            ) : (
              <>
                {t('stream.precision')}{' '}<span className="text-zinc-300 font-medium">FP16</span>
              </>
            )}
          </span>
          <button
            type="button"
            onClick={onClearSession}
            className="text-zinc-400 hover:text-textPrimary transition"
            aria-label={t('stream.reset_research_session')}
            title={t('stream.reset_session')}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Söhbət və Tədqiqat Məzmunu */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6">
        {chat.turns.map((turn, i) => (
          <PastTurn
            key={`${i}-${turn.question}`}
            turn={turn}
            activeCandidateId={activeCandidateId}
            onSelect={onSelectCandidate}
          />
        ))}

        {/* İstifadəçinin Araşdırma Sorğusu Kartı */}
        <div ref={queryCardRef} className="border border-panelBorder bg-panel rounded-[2px] p-4">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="text-zinc-400 font-medium font-sans flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-zinc-400" />
              {t('stream.query')}
            </span>
            <span className="text-zinc-500 font-mono text-[11px]">
              {searchResult ? `${searchResult.lookupMs.toFixed(1)}ms RRF` : '14:02 UTC'}
            </span>
          </div>
          <h2
            data-testid="active-query-heading"
            className="text-sm md:text-base font-medium text-textPrimary leading-snug font-sans"
          >
            {searchResult
              ? searchResult.query
              : t('stream.how_does_the_custom')}
          </h2>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] font-mono text-zinc-400">
            {searchResult ? (
              <>
                <span
                  data-testid="search-engine-badge"
                  className="px-2 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] text-zinc-300"
                >
                  {searchResult.engine}
                </span>
                {searchResult.semanticStatus !== 'ready' && (
                  <span
                    role="status"
                    data-testid="semantic-status"
                    className="px-2 py-0.5 bg-obsidian border border-zinc-500 rounded-[1px] text-zinc-200 font-sans"
                  >
                    {t(searchResult.semanticStatus === 'indexing' ? 'stream.semantic_indexing' : 'stream.semantic_unavailable')}
                  </span>
                )}
                <span className="px-2 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] text-zinc-500">
                  {t('stream.scope')}{includedCount > 0 ? `${includedCount}${t('stream.selected')}` : searchScope === 'document' ? activeDocumentName : t('stream.all_corpus')}
                </span>
              </>
            ) : (
              <>
                <span className="px-2 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] text-zinc-400">
                  PINNED_DIRECT_DMA
                </span>
                <span className="px-2 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] text-zinc-500">
                  stream: 0x9af4
                </span>
              </>
            )}
          </div>
        </div>

        {searchError !== null && (
          <div
            data-testid="search-error-banner"
            className="border border-status-fail/50 bg-panel px-3 py-2 text-xs font-mono text-status-fail rounded-[2px]"
          >
            {t('page.search_failed')}{searchError && ` (${searchError})`}
          </div>
        )}

        {/* AI Vizual İstinadlı Sintezi / Live RRF Grounded Passages */}
        <div data-tour="citations" className="border border-panelBorder bg-panel/40 rounded-[2px] p-4 relative">
          <div className="flex items-center justify-between text-xs mb-3 pb-2 border-b border-panelBorder font-sans">
            <span className="flex items-center gap-1.5 text-textPrimary font-medium">
              <Sparkles className="w-3.5 h-3.5 text-zinc-400" />
              {searchResult ? t('stream.hybrid_grounded_passages') : t('stream.synthesized_response')}
            </span>
            <span className="text-zinc-500 font-mono text-[11px]">
              {isSearching
                ? t('stream.searching_vectors_bm25')
                : searchResult
                ? t('stream.sources_count', { n: sources.length, m: searchResult.totalCandidatesConsidered })
                : t('stream.sample')}
            </span>
          </div>

          {searchResult ? (
            candidates.length === 0 ? (
              <div
                data-testid="search-empty-state"
                className="py-6 text-center text-xs font-mono text-zinc-500 border border-dashed border-panelBorder rounded-[2px]"
              >
                {t('stream.no_indexed_passages_matched')} &quot;{searchResult.query}&quot;.
              </div>
            ) : (
              <div
                data-testid="live-grounded-passages"
                className="text-sm text-zinc-200 leading-relaxed space-y-3.5 font-sans font-normal"
              >
                {chat.current && (
                  <GroundedAnswer
                    current={chat.current}
                    activeCandidateId={activeCandidateId}
                    onSelect={onSelectCandidate}
                    onStop={chat.stop}
                    onRetry={chat.retry}
                  />
                )}
                {sources.map(({ cand, index }, idx) => {
                  const isActive = activeCandidateId === cand.chunk.id;
                  const excerpt =
                    cand.chunk.content.length > 260
                      ? `${cand.chunk.content.slice(0, 260).trimEnd()}...`
                      : cand.chunk.content;
                  return (
                    <div
                      key={cand.chunk.id}
                      data-source-id={cand.chunk.id}
                      data-selected={isActive}
                      className={`p-2.5 rounded-[2px] border transition ${
                        isActive
                          ? 'border-accent/60 bg-obsidian/90'
                          : 'border-panelBorder/70 bg-obsidian/45'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-500 mb-1">
                        <span className="truncate">
                          {cand.documentName} • {t('canvas.p')}{cand.chunk.pageNumber} •{' '}
                          {term(cand.chunk.blockType)}
                        </span>
                        <span className="shrink-0 text-zinc-400">
                          RRF {cand.rrfScore.toFixed(5)}
                        </span>
                      </div>
                      <p className="text-[13px] text-zinc-200 leading-relaxed select-text">
                        {renderHighlightedExcerpt(excerpt, cand.matchedTerms)}
                        <button
                          type="button"
                          data-testid={`search-citation-${idx + 1}`}
                          data-tour-citation={idx === 0 ? '' : undefined}
                          onClick={() => onSelectCandidate?.(cand, Math.max(0, index))}
                          className={`inline-flex items-center justify-center px-1.5 py-0.5 mx-1 text-xs font-mono font-bold rounded-[2px] transition duration-75 active:scale-[0.98] ${
                            isActive
                              ? 'bg-accent text-obsidian shadow-sm'
                              : 'bg-[#222731] hover:bg-[#2c3340] text-zinc-200 border border-zinc-600/70'
                          }`}
                          title={t('stream.jump_to_page', { name: cand.documentName, page: cand.chunk.pageNumber })}
                        >
                          [{idx + 1}]
                        </button>
                      </p>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <div className="text-sm text-zinc-200 leading-relaxed space-y-3.5 font-sans font-normal">
              <p>
                {t('stream.by_bypassing_the_standard')}
                <button
                  data-tour-citation=""
                  onClick={() => onCitationClick(1)}
                  className={`inline-flex items-center justify-center px-1.5 py-0.5 mx-1 text-xs font-mono font-bold rounded-[2px] transition duration-75 active:scale-[0.98] ${
                    activeCitation === 1
                      ? 'bg-accent text-obsidian shadow-sm'
                      : 'bg-[#222731] hover:bg-[#2c3340] text-zinc-200 border border-zinc-600/70'
                  }`}
                  title={t('stream.view_citation_1_in')}
                >
                  [1]
                </button>
                {t('stream.the_cuda_host_allocator')}
              </p>

              <p>
                {t('stream.furthermore_asynchronous_direct_memory')}
                <button
                  onClick={() => onCitationClick(2)}
                  className={`inline-flex items-center justify-center px-1.5 py-0.5 mx-1 text-xs font-mono font-bold rounded-[2px] transition duration-75 active:scale-[0.98] ${
                    activeCitation === 2
                      ? 'bg-accent text-obsidian shadow-sm'
                      : 'bg-[#222731] hover:bg-[#2c3340] text-zinc-200 border border-zinc-600/70'
                  }`}
                  title={t('stream.view_citation_2_in')}
                >
                  [2]
                </button>
                {t('stream.ensuring_predictable_p99_throughput')}
                <button
                  onClick={() => onCitationClick(3)}
                  className={`inline-flex items-center justify-center px-1.5 py-0.5 mx-1 text-xs font-mono font-bold rounded-[2px] transition duration-75 active:scale-[0.98] ${
                    activeCitation === 3
                      ? 'bg-accent text-obsidian shadow-sm'
                      : 'bg-[#222731] hover:bg-[#2c3340] text-zinc-200 border border-zinc-600/70'
                  }`}
                  title={t('stream.view_citation_3_in')}
                >
                  [3]
                </button>
                .
              </p>
            </div>
          )}

          {/* Açılıb-bağlanan Retrieval & Rerank Trace Paneli */}
          <div className="mt-4 border border-panelBorder bg-obsidian rounded-[2px] overflow-hidden text-xs">
            <div
              onClick={() => setTraceOpen(!traceOpen)}
              data-testid="retrieval-trace-toggle"
              className="px-3 py-2 bg-panel flex items-center justify-between cursor-pointer hover:bg-panelHover transition font-sans"
            >
              <div className="flex items-center gap-2">
                <GitCommit className="w-3.5 h-3.5 text-zinc-400" />
                <span className="text-textPrimary font-medium">{t('stream.retrieval_trace')}</span>
                <span className="text-[10px] px-1.5 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] text-zinc-400 font-mono">
                  {searchResult
                    ? `${candidates.length} ${t('stream.chunks_ranked')}`
                    : t('stream.3_chunks_verified')}
                </span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px]">
                <span className="text-zinc-500">
                  {t('stream.latency')}{' '}
                  <span className="text-zinc-300 font-medium">
                    {searchResult ? `${searchResult.lookupMs.toFixed(1)}ms` : '138ms'}
                  </span>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-zinc-500 transition-transform ${
                    traceOpen ? 'rotate-180' : ''
                  }`}
                />
              </div>
            </div>

            {/* Zero-Jitter CSS Grid Apertura */}
            <div
              className={`grid transition-[grid-template-rows] duration-150 ease-anti-ai ${
                traceOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
              }`}
            >
              <div className="overflow-hidden">
                <div
                  data-testid="retrieval-trace-drawer"
                  className="p-3 border-t border-panelBorder space-y-2 text-xs text-zinc-400 font-mono"
                >
                  {searchResult ? (
                    <>
                      <div className="flex justify-between items-center pb-1.5 border-b border-panelBorder/50 text-[11px] gap-2">
                        <span className="text-zinc-400 truncate">
                          {t('stream.lexical_bm25_tsvector')}{' '}
                          <span className="text-zinc-200 font-sans">
                            &quot;{searchResult.query}&quot;
                          </span>
                        </span>
                        <span className="text-zinc-300 shrink-0">
                          {t('stream.top_sparse')}{' '}{topSparseScore.toFixed(3)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center pb-1.5 border-b border-panelBorder/50 text-[11px] gap-2">
                        <span className="text-zinc-400 truncate">
                          {t('stream.semantic_vectors')}{' '}
                          <span className="text-zinc-200 font-mono">
                            wD={searchResult.effectiveDenseWeight.toFixed(2)} / wS=
                            {searchResult.effectiveSparseWeight.toFixed(2)}
                          </span>
                        </span>
                        <span className="text-zinc-300 shrink-0">
                          {t('stream.cosine')}{' '}{topDenseScore.toFixed(3)}
                        </span>
                      </div>

                      {candidates.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                          {candidates
                            .map((cand, idx) => ({ cand, idx }))
                            .filter(({ cand, idx }) => idx < 6 || cand.chunk.id === activeCandidateId)
                            .map(({ cand, idx }) => {
                            const isSelected = activeCandidateId === cand.chunk.id;
                            return (
                              <button
                                key={`trace-${cand.chunk.id}`}
                                type="button"
                                data-testid={`trace-candidate-${idx}`}
                                onClick={() => onSelectCandidate?.(cand, idx)}
                                className={`text-left bg-panel p-2 rounded-[2px] border transition ${
                                  isSelected
                                    ? 'border-accent bg-panelElevated'
                                    : 'border-panelBorder hover:border-zinc-500'
                                }`}
                              >
                                <div className="flex items-center justify-between text-[10px] text-zinc-500">
                                  <span className="truncate">
                                    {t('stream.chunk_n')} #{cand.chunk.chunkIndex} • P{cand.chunk.pageNumber}
                                  </span>
                                  <Crosshair
                                    className={`w-2.5 h-2.5 shrink-0 ${
                                      isSelected ? 'text-accent' : 'text-zinc-600'
                                    }`}
                                  />
                                </div>
                                <div className="text-zinc-200 font-semibold mt-0.5 flex items-center justify-between gap-1">
                                  <span>RRF {cand.rrfScore.toFixed(5)}</span>
                                  {typeof cand.rerankScore === 'number' && (
                                    <span className="text-[10px] text-amber-300 font-normal">
                                      RR {cand.rerankScore.toFixed(2)}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-zinc-400 mt-0.5">
                                  D#{cand.denseRank ?? '-'} ({cand.denseScore.toFixed(2)}) • S#
                                  {cand.sparseRank ?? '-'} ({cand.sparseScore.toFixed(2)})
                                </div>
                                <div className="text-[10px] text-zinc-500 truncate mt-0.5">
                                  {cand.documentName}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="flex justify-between items-center pb-1.5 border-b border-panelBorder/50 text-[11px]">
                        <span className="text-zinc-400">
                          {t('stream.lexical_query')}{' '}
                          <span className="text-zinc-200 font-sans">
                            &quot;pinned memory ring buffer cuda bypass&quot;
                          </span>
                        </span>
                        <span className="text-zinc-400">BM25: 18.4</span>
                      </div>
                      <div className="flex justify-between items-center pb-1.5 border-b border-panelBorder/50 text-[11px]">
                        <span className="text-zinc-400">
                          {t('stream.semantic_query')}{' '}
                          <span className="text-zinc-200 font-sans">
                            &quot;DMA physical host registers asynchronous tensor&quot;
                          </span>
                        </span>
                        <span className="text-zinc-400">Cosine: 0.941</span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                        <div className="bg-panel p-2 rounded-[2px] border border-panelBorder">
                          <span className="block text-zinc-500 text-[10px]">{t('stream.chunk_n')} #112</span>
                          <span className="text-zinc-200 font-semibold">Score 0.974</span>
                        </div>
                        <div className="bg-panel p-2 rounded-[2px] border border-panelBorder">
                          <span className="block text-zinc-500 text-[10px]">{t('stream.chunk_n')} #115</span>
                          <span className="text-zinc-200 font-semibold">Score 0.928</span>
                        </div>
                        <div className="bg-panel p-2 rounded-[2px] border border-panelBorder">
                          <span className="block text-zinc-500 text-[10px]">{t('stream.chunk_n')} #119</span>
                          <span className="text-zinc-200 font-semibold">Score 0.891</span>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Telemetriya Qovşağı */}
          <div className="mt-3 pt-2.5 border-t border-panelBorder/60 flex flex-wrap items-center justify-between text-xs font-mono text-zinc-500">
            <div className="flex items-center gap-4 text-[11px]">
              <span>
                {t('stream.latency')}{' '}
                <span className="text-zinc-300 font-medium">
                  {searchResult ? `${searchResult.lookupMs.toFixed(1)}ms` : '142ms'}
                </span>
              </span>
              <span>
                {t('chrome.chunks')}{' '}
                <span className="text-zinc-300 font-medium">
                  {searchResult
                    ? `${candidates.length}/${searchResult.totalCandidatesConsidered}`
                    : '4/120'}
                </span>
              </span>
              <span>
                {t('stream.weights')}{' '}
                <span className="text-zinc-300 font-medium">
                  {denseWeight}/{100 - denseWeight} • k{topK}
                </span>
              </span>
            </div>
            {answerCites !== null && (
              <div data-testid="citation-status" className="flex items-center gap-1.5 text-zinc-400 text-[11px] font-sans">
                {answerCites && <CheckCheck className="w-3.5 h-3.5 text-status-pass" />}
                <span>{answerCites ? t('stream.source_cited') : t('stream.no_source_cited')}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Tədqiqat Sorğusu Daxiletmə Sahəsi */}
      <div className="p-2.5 sm:p-3 border-t border-panelBorder bg-panel shrink-0">
        <form data-tour="query" onSubmit={handleSubmit} className="relative font-sans">
          <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 bg-obsidian border border-panelBorder rounded-[2px] px-2.5 sm:px-3 py-1.5 focus-within:border-zinc-500 transition">
            <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              data-testid="research-query-input"
              maxLength={1000}
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder={t('stream.ask_a_research_question')}
              className="bg-transparent border-none outline-none text-xs text-textPrimary placeholder-textMuted flex-1 min-w-[120px] font-sans"
            />
            <div className="flex items-center gap-1.5 w-full lg:w-auto min-w-0 justify-between lg:justify-end">
              {onSearchScopeChange && (
                <button
                  type="button"
                  data-testid="search-scope-toggle"
                  onClick={() =>
                    includedCount > 0
                      ? onClearIncluded?.()
                      : onSearchScopeChange(searchScope === 'corpus' ? 'document' : 'corpus')
                  }
                  className="bg-panel border border-panelBorder hover:border-zinc-500 text-zinc-300 text-[10px] font-mono rounded-[2px] px-2 py-1 transition whitespace-nowrap shrink-0"
                  title={t('stream.toggle_search_across_all')}
                >
                  {includedCount > 0
                    ? `${t('stream.scope2')} ${includedCount} ${t(includedCount === 1 ? 'stream.doc_one' : 'stream.doc_many')}`
                    : searchScope === 'corpus'
                    ? t('stream.scope_all_docs')
                    : t('stream.scope_this_doc')}
                </button>
              )}
              <select
                data-testid="model-select"
                aria-label={t('stream.answer_model')}
                value={chat.model}
                onChange={(e) => chat.setModel(e.target.value)}
                className="min-w-0 flex-1 lg:flex-initial lg:w-28 text-ellipsis bg-panel border border-panelBorder text-zinc-400 text-[11px] font-mono rounded-[2px] px-2 py-1 focus:outline-none focus-visible:border-zinc-500"
              >
                {chat.models.length === 0 && <option value="">{t('stream.no_model')}</option>}
                {chat.models.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <span className="hidden 2xl:inline-block shrink-0 text-[10px] font-mono text-zinc-500 border border-panelBorder px-1.5 py-0.5 rounded-[1px] bg-panel">
                ⌘K
              </span>
              <button
                type="submit"
                data-testid="run-query-button"
                disabled={isSearching}
                className="px-3 sm:px-3.5 py-1 bg-white hover:bg-zinc-200 disabled:opacity-60 text-black font-sans font-medium text-xs rounded-[2px] transition shadow-sm active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                {isSearching ? t('stream.searching') : t('stream.run_query')}
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5 px-1 text-[11px] font-sans text-zinc-500">
            <span>{t('stream.model')}{' '}{chat.model || t('stream.none_reachable')}</span>
            <span className="font-mono text-[10px]">
              {t('stream.rrf_k_deterministic', { k: rrfK })}
            </span>
          </div>
        </form>
      </div>
    </section>
  );
};
