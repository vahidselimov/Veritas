'use client';

import { useT } from '@/lib/i18n';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { Folder, MessageSquare, FileText, PanelLeftOpen } from 'lucide-react';
import { AppChrome, NavTab } from '@/components/workspace/AppChrome';
import { DocumentSidebar } from '@/components/workspace/DocumentSidebar';
import { ResearchStream } from '@/components/workspace/ResearchStream';
import { useGroundedChat } from '@/components/workspace/useGroundedChat';
import { useSearchSettings } from '@/lib/search-settings';
import { shouldOfferTour, startOnboardingTour } from '@/lib/onboarding-tour';
import { EvidenceCanvas } from '@/components/workspace/EvidenceCanvas';
import { CorpusView } from '@/components/workspace/CorpusView';
import { EvalsView } from '@/components/workspace/EvalsView';
import { ConfigView } from '@/components/workspace/ConfigView';
import type {
  CoordinateCacheDto,
  DocumentChunkDto,
  DocumentSummaryDto,
  HybridSearchResponseDto,
  PageMetricDto,
  SearchCandidateDto,
} from '@/types/document';

export default function Home() {
  const t = useT();
  const [activeTab, setActiveTab] = useState<NavTab>('WORKSPACE');
  const [selectedDocId, setSelectedDocId] = useState('cuda_kernel');
  const [documentName, setDocumentName] = useState('cuda_kernel.pdf');
  const [activeCitation, setActiveCitation] = useState<number | null>(1);
  const { settings, changeSettings } = useSearchSettings();
  const { denseWeight, topK, rrfK, enableRerank } = settings;
  const [currentPage, setCurrentPage] = useState(4);
  const [totalPages, setTotalPages] = useState(18);
  const [showAllBboxes, setShowAllBboxes] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);

  const [pageChunks, setPageChunks] = useState<DocumentChunkDto[]>([]);
  const [pageMetric, setPageMetric] = useState<PageMetricDto | null>(null);
  const [selectedChunkId, setSelectedChunkId] = useState<string | null>(null);
  const preferredChunkIdRef = useRef<string | null>(null);
  const [cacheTelemetry, setCacheTelemetry] = useState<{
    cacheHit: boolean;
    lookupMs: number;
    columnCount: number;
  } | null>(null);
  const [latencyMs, setLatencyMs] = useState(14);
  const [mobilePane, setMobilePane] = useState<'sources' | 'chat' | 'canvas'>('chat');
  const [isTabletDrawerOpen, setIsTabletDrawerOpen] = useState(false);

  const [searchScope, setSearchScope] = useState<'corpus' | 'document'>('corpus');
  const [selectedBlockTypes, setSelectedBlockTypes] = useState<string[]>([]);
  const [searchResult, setSearchResult] = useState<HybridSearchResponseDto | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);
  const [includedDocIds, setIncludedDocIds] = useState<string[]>([]);
  const [summaries, setSummaries] = useState<DocumentSummaryDto[] | null>(null);
  const chat = useGroundedChat(
    searchResult,
    includedDocIds.length > 0 ? includedDocIds : searchScope === 'document' ? [selectedDocId] : null
  );
  const lastSubmittedQueryRef = useRef<string | null>(null);
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const reweightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectedDocIdRef = useRef(selectedDocId);
  const currentPageRef = useRef(currentPage);

  useEffect(() => {
    selectedDocIdRef.current = selectedDocId;
    currentPageRef.current = currentPage;
  }, [selectedDocId, currentPage]);

  const fetchCoordinates = useCallback(async (docId: string, page: number) => {
    try {
      const res = await fetch(
        `/api/v1/documents/${docId}/coordinates?pageNumber=${page}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const data: CoordinateCacheDto = await res.json();
        setPageChunks(data.chunks || []);
        const metricForPage =
          (data.pageMetrics ?? []).find((m) => m.pageNumber === page) ??
          data.pageMetrics?.[0] ??
          null;
        setPageMetric(metricForPage);
        setCacheTelemetry({
          cacheHit: data.cacheHit,
          lookupMs: data.lookupMs,
          columnCount: data.columnCount || 1,
        });
        setLatencyMs(Math.max(1, Math.round(data.lookupMs)));

        const preferred = preferredChunkIdRef.current;
        if (preferred && data.chunks?.some((c) => c.id === preferred)) {
          setSelectedChunkId(preferred);
          preferredChunkIdRef.current = null;
        } else if (data.chunks && data.chunks.length > 0) {
          setSelectedChunkId(data.chunks[0].id);
        } else {
          setSelectedChunkId(null);
        }
      }
    } catch {
      setPageChunks([]);
      setPageMetric(null);
      setCacheTelemetry(null);
    }
  }, []);

  const [tourRequest, setTourRequest] = useState(0);

  useEffect(() => {
    if (shouldOfferTour()) setTourRequest((n) => n + 1);
  }, []);

  const handleStartTour = () => {
    setActiveTab('WORKSPACE');
    setTourRequest((n) => n + 1);
  };

  // Runs after the Workspace has rendered, so every step finds its panel
  useEffect(() => {
    if (tourRequest === 0) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    const timer = setTimeout(async () => {
      const stop = await startOnboardingTour(t);
      if (cancelled) stop();
      else destroy = stop;
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      destroy?.();
    };
  }, [tourRequest, t]);

  const refreshSummaries = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/documents/summary', { cache: 'no-store' });
      if (res.ok) setSummaries(await res.json());
    } catch {
      // The header shows "-" until the corpus can be read
    }
  }, []);

  // Uploads happen on other screens, so the totals are re-read on every tab change
  useEffect(() => {
    refreshSummaries();
  }, [activeTab, selectedDocId, refreshSummaries]);

  useEffect(() => {
    fetchCoordinates(selectedDocId, currentPage);
  }, [selectedDocId, currentPage, fetchCoordinates]);

  // Sənəd seçildikdə məlumatları və koordinat keşini dinamik yenilə
  const handleSelectDoc = async (docId: string, preferredPage?: number, preservePreferredChunk = false) => {
    if (!preservePreferredChunk) {
      preferredChunkIdRef.current = null;
      setActiveCitation(null);
    }
    setMobilePane('canvas');
    setIsTabletDrawerOpen(false);
    try {
      const res = await fetch(`/api/v1/documents/${docId}`, { cache: 'no-store' });
      if (res.ok) {
        const doc = await res.json();
        const name = doc.name || documentName;
        const targetPage =
          preferredPage ?? (name === 'cuda_kernel.pdf' ? 4 : 1);
        setDocumentName(name);
        setTotalPages(doc.totalPages || 1);
        setSelectedDocId(docId);
        setCurrentPage(targetPage);
        if (!preservePreferredChunk && name === 'cuda_kernel.pdf' && targetPage === 4) {
          setActiveCitation(1);
        }
        return;
      }
    } catch {
      // Fallback for mock id
    }
    setSelectedDocId(docId);
    setCurrentPage(preferredPage ?? 1);
  };

  const handleJumpToCandidate = async (candidate: SearchCandidateDto, index: number) => {
    setActiveCandidateId(candidate.chunk.id);
    setMobilePane('canvas');
    preferredChunkIdRef.current = candidate.chunk.id;

    const targetDocId = candidate.chunk.documentId;
    const targetPage = Math.max(1, candidate.chunk.pageNumber || 1);

    if (candidate.documentName === 'cuda_kernel.pdf' && targetPage === 4) {
      const citIdx =
        candidate.chunk.chunkIndex === 112
          ? 1
          : candidate.chunk.chunkIndex === 115
          ? 2
          : candidate.chunk.chunkIndex === 119
          ? 3
          : (index % 3) + 1;
      setActiveCitation(citIdx);
    } else {
      setActiveCitation(null);
    }

    if (targetDocId === selectedDocIdRef.current && targetPage === currentPageRef.current) {
      setSelectedChunkId(candidate.chunk.id);
      preferredChunkIdRef.current = null;
      return;
    }

    await handleSelectDoc(targetDocId, targetPage, true);
  };

  const handleJumpToCandidateRef = useRef(handleJumpToCandidate);
  handleJumpToCandidateRef.current = handleJumpToCandidate;

  const executeHybridSearch = useCallback(
    async (
      query: string,
      weights: {
        denseWeight: number;
        topK: number;
        rrfK: number;
        scope: 'corpus' | 'document';
        docId: string;
        documentIds: string[];
        blockTypes: string[];
        enableRerank: boolean;
      },
      jumpToFirst: boolean
    ) => {
      const trimmed = query.trim();
      if (!trimmed) return;

      const seq = ++searchSeqRef.current;
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      setIsSearching(true);
      setSearchError(null);
      try {
        const res = await fetch('/api/v1/hybridsearch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: trimmed,
            denseWeight: weights.denseWeight,
            topK: weights.topK,
            rrfK: weights.rrfK,
            documentId: weights.scope === 'document' && weights.docId !== 'cuda_kernel'
              ? weights.docId
              : null,
            documentIds: weights.documentIds.length > 0 ? weights.documentIds : null,
            blockTypes: weights.blockTypes.length > 0 ? weights.blockTypes : null,
            enableRerank: weights.enableRerank,
          }),
          signal: controller.signal,
          cache: 'no-store',
        });

        if (!res.ok) {
          throw new Error(`${res.status}`);
        }

        const data: HybridSearchResponseDto = await res.json();
        if (seq !== searchSeqRef.current) return;

        setSearchResult(data);
        setLatencyMs(Math.max(1, Math.round(data.lookupMs)));

        if (jumpToFirst && data.candidates.length > 0) {
          const firstSource = Math.max(
            0,
            data.candidates.findIndex((c) => c.chunk.id === data.sourceChunkIds?.[0])
          );
          await handleJumpToCandidateRef.current(data.candidates[firstSource], firstSource);
        } else if (data.candidates.length === 0) {
          setActiveCandidateId(null);
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (seq !== searchSeqRef.current) return;
        // The HTTP status only; the message around it is translated where it is shown
        setSearchError(err instanceof Error ? err.message : '');
      } finally {
        if (seq === searchSeqRef.current) {
          setIsSearching(false);
        }
      }
    },
    []
  );

  const clearPendingReweightTimer = () => {
    if (reweightTimerRef.current) {
      clearTimeout(reweightTimerRef.current);
      reweightTimerRef.current = null;
    }
  };

  const handleSubmitQuery = async (query: string) => {
    clearPendingReweightTimer();
    lastSubmittedQueryRef.current = query;
    await executeHybridSearch(
      query,
      {
        denseWeight,
        topK,
        rrfK,
        scope: searchScope,
        docId: selectedDocId,
        documentIds: includedDocIds,
        blockTypes: selectedBlockTypes,
        enableRerank,
      },
      true
    );
  };

  // Scope changes re-trigger search only when narrowed to THIS DOC
  const scopedDocKey = searchScope === 'document' ? selectedDocId : null;
  const blockTypesKey = selectedBlockTypes.join(',');
  const includedKey = includedDocIds.join(',');

  // Live re-score open hybrid query when slider, Top-k, block filter, reranker, or scope changes
  useEffect(() => {
    if (!lastSubmittedQueryRef.current) return;
    clearPendingReweightTimer();
    reweightTimerRef.current = setTimeout(() => {
      reweightTimerRef.current = null;
      const latestQuery = lastSubmittedQueryRef.current;
      if (!latestQuery) return;
      executeHybridSearch(
        latestQuery,
        {
          denseWeight,
          topK,
          rrfK,
          scope: searchScope,
          docId: scopedDocKey ?? 'cuda_kernel',
          documentIds: includedKey ? includedKey.split(',') : [],
          blockTypes: blockTypesKey ? blockTypesKey.split(',') : [],
          enableRerank,
        },
        false
      );
    }, 180);
    return clearPendingReweightTimer;
  }, [denseWeight, topK, rrfK, searchScope, scopedDocKey, blockTypesKey, includedKey, enableRerank, executeHybridSearch]);

  const handleClearSession = () => {
    clearPendingReweightTimer();
    searchSeqRef.current++;
    searchAbortRef.current?.abort();
    lastSubmittedQueryRef.current = null;
    setIsSearching(false);
    setSearchResult(null);
    setSearchError(null);
    setActiveCandidateId(null);
    setActiveCitation(null);
  };

  const handleCitationClick = (citationIndex: number) => {
    setActiveCitation(citationIndex);
    setMobilePane('canvas');
  };

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= totalPages) {
      setCurrentPage(newPage);
      setActiveCitation(null);
    }
  };

  const handleZoomChange = useCallback((delta: number) => {
    setZoomPercent((prev) => Math.min(Math.max(prev + delta, 60), 200));
  }, []);

  const handleZoomReset = useCallback(() => {
    setZoomPercent(100);
  }, []);

  const handleSearchFromCorpus = (docIds: string[]) => {
    setIncludedDocIds(docIds);
    setActiveTab('WORKSPACE');
    setMobilePane('chat');
  };

  // Answers and highlights may quote a deleted document, so the session starts over
  const handleDocumentsDeleted = (docIds: string[]) => {
    setIncludedDocIds((ids) => ids.filter((id) => !docIds.includes(id)));
    handleClearSession();
    if (docIds.includes(selectedDocId)) {
      setSelectedDocId('cuda_kernel');
      setDocumentName('cuda_kernel.pdf');
      setCurrentPage(4);
      setTotalPages(18);
    }
    refreshSummaries();
  };

  const handleInspectFromCorpus = (docId: string, pageNumber = 1) => {
    setActiveTab('WORKSPACE');
    handleSelectDoc(docId, pageNumber);
  };

  return (
    <div className="flex flex-col h-[100dvh] w-full max-w-[100vw] overflow-hidden bg-obsidian text-textPrimary">
      {/* 1. Ümumi Yuxarı Header (App Chrome) */}
      <AppChrome
        activeTab={activeTab}
        onTabChange={setActiveTab}
        chunksCount={summaries?.reduce((sum, d) => sum + d.chunkCount, 0) ?? null}
        documentsCount={summaries?.length ?? null}
        latencyMs={latencyMs}
        onStartTour={handleStartTour}
      />

      {/* 2. Əsas Dinamik Ekran */}
      <main className="flex-1 relative overflow-hidden flex flex-col">
        {/* VIEW 1: WORKSPACE (Swiss 3-Pane Split Screen + Responsive Mobile/Tablet) */}
        {activeTab === 'WORKSPACE' && (
          <div className="flex-1 flex flex-col overflow-hidden w-full h-full">
            {/* Mobil Görünüş (< md): 3 Panel Keçid Zolağı */}
            <div className="md:hidden border-b border-panelBorder bg-panel px-2.5 py-1.5 flex items-center justify-between gap-2 shrink-0 font-mono text-[11px]">
              <div className="flex items-center gap-1 flex-1 bg-obsidian p-0.5 border border-panelBorder rounded-[2px]">
                <button
                  type="button"
                  data-testid="mobile-pane-sources"
                  aria-pressed={mobilePane === 'sources'}
                  onClick={() => setMobilePane('sources')}
                  className={`flex-1 py-1 px-2 rounded-[1px] flex items-center justify-center gap-1 transition ${
                    mobilePane === 'sources'
                      ? 'bg-[#1c2029] text-textPrimary border border-panelBorder font-medium'
                      : 'text-zinc-400 hover:text-textPrimary'
                  }`}
                >
                  <Folder className="w-3 h-3 shrink-0" />
                  <span>{t('page.sources')}</span>
                </button>
                <button
                  type="button"
                  data-testid="mobile-pane-chat"
                  aria-pressed={mobilePane === 'chat'}
                  onClick={() => setMobilePane('chat')}
                  className={`flex-1 py-1 px-2 rounded-[1px] flex items-center justify-center gap-1 transition ${
                    mobilePane === 'chat'
                      ? 'bg-[#1c2029] text-textPrimary border border-panelBorder font-medium'
                      : 'text-zinc-400 hover:text-textPrimary'
                  }`}
                >
                  <MessageSquare className="w-3 h-3 shrink-0" />
                  <span>{t('page.chat')}</span>
                </button>
                <button
                  type="button"
                  data-testid="mobile-pane-canvas"
                  aria-pressed={mobilePane === 'canvas'}
                  onClick={() => setMobilePane('canvas')}
                  className={`flex-1 py-1 px-2 rounded-[1px] flex items-center justify-center gap-1 transition ${
                    mobilePane === 'canvas'
                      ? 'bg-[#1c2029] text-textPrimary border border-panelBorder font-medium'
                      : 'text-zinc-400 hover:text-textPrimary'
                  }`}
                >
                  <FileText className="w-3 h-3 shrink-0" />
                  <span>{t('page.paper')}</span>
                </button>
              </div>
              <span
                className="text-[10px] text-zinc-400 truncate max-w-[96px] shrink-0"
                title={documentName}
              >
                {documentName}
              </span>
            </div>

            {/* Planşet Görünüşü (md..xl): Sources Drawer Zolağı */}
            <div className="hidden md:flex xl:hidden border-b border-panelBorder bg-panel px-3 py-1 items-center justify-between gap-2 shrink-0 font-mono text-[11px]">
              <button
                type="button"
                data-testid="tablet-sources-toggle"
                onClick={() => setIsTabletDrawerOpen(true)}
                className="px-2 py-0.5 bg-obsidian border border-panelBorder rounded-[2px] text-zinc-300 hover:text-textPrimary hover:border-zinc-500 flex items-center gap-1.5 transition"
              >
                <PanelLeftOpen className="w-3.5 h-3.5 text-accent" />
                <span>{t('page.sources')}</span>
              </button>
              <span className="text-zinc-400 truncate">
                {t('page.active')}{' '}<span className="text-textPrimary">{documentName}</span> • {t('canvas.p')}{' '}
                {currentPage}/{totalPages}
              </span>
            </div>

            <div className="flex-1 flex flex-row overflow-hidden w-full h-full relative">
              {isTabletDrawerOpen && (
                <div
                  className="hidden md:block xl:hidden fixed inset-0 bg-black/60 z-40"
                  onClick={() => setIsTabletDrawerOpen(false)}
                />
              )}

              {/* Sol Panel: Sənədlər və Axtarış Nəzarəti (Desktop 260px, Planşet Drawer, Mobil Tab) */}
              <DocumentSidebar
                selectedDocId={selectedDocId}
                onSelectDoc={handleSelectDoc}
                includedDocIds={includedDocIds}
                onIncludedDocIdsChange={setIncludedDocIds}
                denseWeight={denseWeight}
                onDenseWeightChange={(value) => changeSettings({ denseWeight: value })}
                topK={topK}
                onTopKChange={(value) => changeSettings({ topK: value })}
                rrfK={rrfK}
                selectedBlockTypes={selectedBlockTypes}
                onBlockTypesChange={setSelectedBlockTypes}
                enableRerank={enableRerank}
                onEnableRerankChange={(value) => changeSettings({ enableRerank: value })}
                onCloseDrawer={() => setIsTabletDrawerOpen(false)}
                className={
                  isTabletDrawerOpen
                    ? 'flex fixed inset-y-0 left-0 z-50 w-[280px] xl:static xl:w-[260px] xl:z-auto shadow-2xl xl:shadow-none'
                    : `${mobilePane === 'sources' ? 'flex w-full' : 'hidden'} md:hidden xl:flex xl:w-[260px]`
                }
              />

              {/* Orta Panel: Tədqiqat Çat və Retrieval Trace */}
              <ResearchStream
                activeCitation={activeCitation}
                onCitationClick={handleCitationClick}
                onClearSession={handleClearSession}
                onSubmitQuery={handleSubmitQuery}
                searchResult={searchResult}
                isSearching={isSearching}
                searchError={searchError}
                searchScope={searchScope}
                onSearchScopeChange={setSearchScope}
                includedCount={includedDocIds.length}
                onClearIncluded={() => setIncludedDocIds([])}
                activeDocumentName={documentName}
                denseWeight={denseWeight}
                topK={topK}
                rrfK={rrfK}
                activeCandidateId={activeCandidateId}
                chat={chat}
                onSelectCandidate={handleJumpToCandidate}
                className={mobilePane === 'chat' ? 'flex' : 'hidden md:flex'}
              />

              {/* Sağ Panel: Kağız Sənəd Evidence Canvas (#F8F7F4) */}
              <EvidenceCanvas
                documentName={documentName}
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={handlePageChange}
                activeCitation={activeCitation}
                showAllBboxes={showAllBboxes}
                onToggleAllBboxes={() => setShowAllBboxes(!showAllBboxes)}
                zoomPercent={zoomPercent}
                onZoomChange={handleZoomChange}
                onZoomReset={handleZoomReset}
                pageChunks={pageChunks}
                pageMetric={pageMetric}
                cacheTelemetry={cacheTelemetry}
                selectedChunkId={selectedChunkId}
                onSelectChunk={setSelectedChunkId}
                queryHitTerms={
                  searchResult
                    ? searchResult.candidates.find((c) => c.chunk.id === activeCandidateId)?.matchedTerms ??
                      (searchResult.query.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [])
                    : []
                }
                className={mobilePane === 'canvas' ? 'flex' : 'hidden md:flex'}
              />
            </div>
          </div>
        )}

        {/* VIEW 2: CORPUS & CHUNK COORDINATE INSPECTOR */}
        {activeTab === 'CORPUS' && (
          <CorpusView
            onInspectInWorkspace={handleInspectFromCorpus}
            onSearchDocuments={handleSearchFromCorpus}
            onDocumentsDeleted={handleDocumentsDeleted}
          />
        )}

        {/* VIEW 3: GROUNDING BENCHMARKS & EVALS */}
        {activeTab === 'EVALS' && <EvalsView />}

        {/* VIEW 4: SYSTEM CONFIGURATION & HYPERPARAMETERS */}
        {activeTab === 'CONFIG' && <ConfigView settings={settings} onChange={changeSettings} chat={chat} />}
      </main>
    </div>
  );
}
