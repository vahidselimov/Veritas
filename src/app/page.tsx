'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppChrome, SiteFooter, type AuthUserSummary } from '@/components/workspace/AppChrome';
import { AuthModal } from '@/components/workspace/AuthModal';
import { ConfigView } from '@/components/workspace/ConfigView';
import { CorpusView } from '@/components/workspace/CorpusView';
import { EvalsView } from '@/components/workspace/EvalsView';
import { EvidenceCanvas, type Passage } from '@/components/workspace/EvidenceCanvas';
import { HistoryView } from '@/components/workspace/HistoryView';
import { HomeView } from '@/components/workspace/HomeView';
import { QuoteDialog } from '@/components/workspace/QuoteDialog';
import { ResearchStream } from '@/components/workspace/ResearchStream';
import type { ScopeProps } from '@/components/workspace/ScopePicker';
import { SourceSheet } from '@/components/workspace/SourceSheet';
import { useUploader } from '@/components/workspace/Upload';
import { useGroundedChat, type ChatTurn } from '@/components/workspace/useGroundedChat';
import { useLibrary } from '@/components/workspace/useLibrary';
import { goTo, replaceWith, useRoute } from '@/components/workspace/useRoute';
import { EXAMPLE_ID, exampleTurn, SAMPLE_PAGE } from '@/lib/example';
import { useLanguage, useT } from '@/lib/i18n';
import { newId, slimSource, type SavedQuote } from '@/lib/library';
import { startOnboardingTour, TOUR_MEDIA } from '@/lib/onboarding-tour';
import { answerHref, documentHref } from '@/lib/routes';
import { useSearchSettings } from '@/lib/search-settings';
import type {
  BatchIngestionResponse,
  CoordinateCacheDto,
  DocumentChunkDto,
  DocumentSummaryDto,
  HybridSearchResponseDto,
  PageMetricDto,
  SearchCandidateDto,
  UploadedDocumentDto,
} from '@/types/document';

/** The seed numbers the three sample passages 112, 115 and 119; the built-in store counts from 0. */
const SAMPLE_CITATIONS: Record<number, number> = { 0: 1, 1: 2, 2: 3, 112: 1, 115: 2, 119: 3 };

const quoteId = (chunkId: string) => `q-${chunkId}`;

const fetchUser = (): Promise<AuthUserSummary | null> =>
  fetch('/api/v1/auth/me', { cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { user?: AuthUserSummary | null } | null) => data?.user ?? null)
    .catch(() => null);

export default function Home() {
  const t = useT();
  const { language } = useLanguage();
  const route = useRoute();
  const reading = route.view === 'answer' || route.view === 'document';

  // Undefined until the server has said whether someone is signed in
  const [authUser, setAuthUser] = useState<AuthUserSummary | null | undefined>(undefined);
  const signedIn = authUser === undefined ? undefined : authUser !== null;
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const library = useLibrary(authUser === undefined ? undefined : authUser?.id ?? null);
  const { data: kept, ready: keptReady, change: keep } = library;

  useEffect(() => {
    void fetchUser().then(setAuthUser);
  }, []);

  // --- The open document ---
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [documentName, setDocumentName] = useState<string | null>(null);
  const [documentMissing, setDocumentMissing] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [activeCitation, setActiveCitation] = useState<number | null>(null);
  const [showAllBboxes, setShowAllBboxes] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [pageChunks, setPageChunks] = useState<DocumentChunkDto[]>([]);
  const [pageMetric, setPageMetric] = useState<PageMetricDto | null>(null);
  const [columnCount, setColumnCount] = useState(1);
  const [selectedChunkId, setSelectedChunkId] = useState<string | null>(null);
  const preferredChunkIdRef = useRef<string | null>(null);
  const openSeqRef = useRef(0);
  const shownRef = useRef({ docId: selectedDocId, page: currentPage });
  shownRef.current = { docId: selectedDocId, page: currentPage };

  // Below 1024px the page is not beside the answer: a citation opens a sheet, and the sheet opens the page
  const [sheetOpen, setSheetOpen] = useState(false);
  const [pageOpen, setPageOpen] = useState(false);

  useEffect(() => {
    if (selectedDocId === null) return;
    let cancelled = false;
    const show = (data: CoordinateCacheDto | null) => {
      if (cancelled) return;
      const chunks = data?.chunks ?? [];
      setPageChunks(chunks);
      setPageMetric(data?.pageMetrics?.find((m) => m.pageNumber === currentPage) ?? data?.pageMetrics?.[0] ?? null);
      setColumnCount(data?.columnCount || 1);
      const preferred = preferredChunkIdRef.current;
      preferredChunkIdRef.current = null;
      setSelectedChunkId(chunks.some((c) => c.id === preferred) ? preferred : null);
    };
    fetch(`/api/v1/documents/${selectedDocId}/coordinates?pageNumber=${currentPage}`, { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<CoordinateCacheDto>) : null))
      .then(show, () => show(null));
    return () => {
      cancelled = true;
    };
  }, [selectedDocId, currentPage]);

  const showDocument = useCallback(
    async (docId: string, page: number, passage: { chunkId: string; sample?: number } | null = null) => {
      const seq = ++openSeqRef.current;
      setActiveCitation(docId === SAMPLE_PAGE.documentId || passage?.sample ? passage?.sample ?? null : null);
      if (docId === shownRef.current.docId && page === shownRef.current.page) {
        setSelectedChunkId(passage?.chunkId ?? null);
        setDocumentMissing(false);
        return;
      }
      let doc: Pick<UploadedDocumentDto, 'name' | 'totalPages'> | null = null;
      try {
        const res = await fetch(`/api/v1/documents/${docId}`, { cache: 'no-store' });
        if (res.ok) doc = (await res.json()) as UploadedDocumentDto;
      } catch {
        // Treated as missing below
      }
      if (seq !== openSeqRef.current) return;
      // The sample page is part of the app, so the example works even when the document was deleted
      if (!doc && docId === SAMPLE_PAGE.documentId) doc = { name: SAMPLE_PAGE.documentName, totalPages: SAMPLE_PAGE.totalPages };
      setDocumentMissing(doc === null);
      if (!doc) {
        setSelectedDocId(null);
        setDocumentName(null);
        return;
      }
      preferredChunkIdRef.current = passage?.chunkId ?? null;
      setSelectedChunkId(null);
      setDocumentName(doc.name);
      setTotalPages(doc.totalPages || 1);
      setSelectedDocId(docId);
      setCurrentPage(page);
    },
    []
  );

  // --- Documents, uploads ---
  const [documents, setDocuments] = useState<DocumentSummaryDto[] | null>(null);

  const listSeqRef = useRef(0);
  const refreshDocuments = useCallback(async () => {
    const seq = ++listSeqRef.current;
    try {
      const res = await fetch('/api/v1/documents/summary', { cache: 'no-store' });
      const list = res.ok ? ((await res.json()) as DocumentSummaryDto[]) : null;
      // A late reply may still hold the private documents of someone who has signed out
      if (list && seq === listSeqRef.current) setDocuments(list);
    } catch {
      // The lists stay as they were
    }
  }, []);

  useEffect(() => {
    void refreshDocuments();
  }, [route.view, signedIn, refreshDocuments]);

  const viewRef = useRef(route.view);
  viewRef.current = route.view;
  const leaveAccountRef = useRef<() => void>(() => undefined);
  const uploader = useUploader(
    authUser === undefined ? undefined : authUser?.id ?? null,
    useCallback(
      (report: BatchIngestionResponse) => {
        void refreshDocuments();
        // One file from the home page is a file the reader wants to open
        const [only] = report.results;
        if (viewRef.current === 'home' && report.results.length === 1 && only.document) goTo(documentHref(only.document.id));
      },
      [refreshDocuments]
    ),
    useCallback(() => {
      void fetchUser().then((user) => {
        leaveAccountRef.current();
        setAuthUser(user);
      });
    }, [])
  );
  const { dismiss: dismissReport } = uploader;

  // --- Search ---
  const { settings, changeSettings } = useSearchSettings();
  const { denseWeight, topK, rrfK, enableRerank } = settings;
  const [scopeIds, setScopeIds] = useState<string[]>([]);
  const [blockTypes, setBlockTypes] = useState<string[]>([]);
  const [searchResult, setSearchResult] = useState<HybridSearchResponseDto | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);
  const chat = useGroundedChat(searchResult, scopeIds.length > 0 ? scopeIds : null);
  const { open: openChat } = chat;
  const lastQuestionRef = useRef<string | null>(null);
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const reweightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showSource = useCallback(
    (cand: SearchCandidateDto) => {
      setActiveCandidateId(cand.chunk.id);
      const page = Math.max(1, cand.chunk.pageNumber || 1);
      const onSample = cand.documentName === SAMPLE_PAGE.documentName && page === SAMPLE_PAGE.page;
      void showDocument(cand.chunk.documentId, page, {
        chunkId: cand.chunk.id,
        sample: onSample ? SAMPLE_CITATIONS[cand.chunk.chunkIndex] : undefined,
      });
    },
    [showDocument]
  );

  const handleSelectCandidate = (cand: SearchCandidateDto) => {
    showSource(cand);
    setSheetOpen(true);
  };

  const search = useCallback(
    async (
      question: string,
      options: { denseWeight: number; topK: number; rrfK: number; enableRerank: boolean; documentIds: string[]; blockTypes: string[] },
      isNewQuestion: boolean
    ) => {
      const seq = ++searchSeqRef.current;
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      setSearchError(null);
      if (isNewQuestion) setPendingQuestion(question);
      try {
        const res = await fetch('/api/v1/hybridsearch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: question,
            denseWeight: options.denseWeight,
            topK: options.topK,
            rrfK: options.rrfK,
            documentIds: options.documentIds.length > 0 ? options.documentIds : null,
            blockTypes: options.blockTypes.length > 0 ? options.blockTypes : null,
            enableRerank: options.enableRerank,
          }),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as HybridSearchResponseDto;
        if (seq !== searchSeqRef.current) return;
        setSearchResult(data);
        const first = data.candidates.find((c) => c.chunk.id === data.sourceChunkIds?.[0]) ?? data.candidates[0];
        if (!first) setActiveCandidateId(null);
        else if (isNewQuestion) showSource(first);
      } catch (err: unknown) {
        if (seq !== searchSeqRef.current || (err instanceof Error && err.name === 'AbortError')) return;
        // The HTTP status only; the message around it is translated where it is shown
        setSearchError(err instanceof Error && /^\d+$/.test(err.message) ? err.message : '');
      } finally {
        if (seq === searchSeqRef.current) setPendingQuestion(null);
      }
    },
    [showSource]
  );

  const cancelReweight = () => {
    if (reweightTimerRef.current) clearTimeout(reweightTimerRef.current);
    reweightTimerRef.current = null;
  };

  const searchOptions = { denseWeight, topK, rrfK, enableRerank, documentIds: scopeIds, blockTypes };
  const optionsKey = JSON.stringify(searchOptions);

  // Changing a search setting or the scope answers the open question again
  useEffect(() => {
    if (!lastQuestionRef.current || viewRef.current !== 'answer') return;
    cancelReweight();
    reweightTimerRef.current = setTimeout(() => {
      reweightTimerRef.current = null;
      if (lastQuestionRef.current) void search(lastQuestionRef.current, JSON.parse(optionsKey), false);
    }, 180);
    return cancelReweight;
  }, [optionsKey, search]);

  // --- Conversations ---
  const conversationIdRef = useRef<string | null>(null);

  const clearConversation = useCallback(
    (turns?: ChatTurn[]) => {
      cancelReweight();
      searchSeqRef.current++;
      searchAbortRef.current?.abort();
      lastQuestionRef.current = null;
      setPendingQuestion(null);
      setSearchResult(null);
      setSearchError(null);
      setActiveCandidateId(null);
      setSheetOpen(false);
      setPageOpen(false);
      openChat(turns);
    },
    [openChat]
  );

  const ask = (question: string) => {
    cancelReweight();
    setSheetOpen(false);
    setPageOpen(false);
    if (route.view !== 'answer' || route.id === EXAMPLE_ID) {
      const id = newId();
      clearConversation();
      conversationIdRef.current = id;
      goTo(answerHref(id));
    }
    lastQuestionRef.current = question;
    void search(question, searchOptions, true);
  };

  const keptRef = useRef(kept);
  keptRef.current = kept;

  // The address decides what is open, so Back, a reload and a link all lead to the same place
  const openedRef = useRef('');
  useEffect(() => {
    if (route.view === 'answer') {
      const example = route.id === EXAMPLE_ID;
      const key = example ? `${route.id}-${language}` : route.id;
      if (key === openedRef.current || (route.id === conversationIdRef.current && !example)) return;
      if (!example && !keptReady) return;
      const found = example ? { scope: [], turns: [exampleTurn(t)] } : keptRef.current.conversations.find((c) => c.id === route.id);
      if (!found) {
        replaceWith('');
        return;
      }
      openedRef.current = key;
      conversationIdRef.current = route.id;
      clearConversation(found.turns.map((turn) => ({ ...turn, sources: turn.sources.map((cand) => ({ cand, index: -1 })) })));
      setScopeIds(found.scope);
      const last = found.turns[found.turns.length - 1];
      if (last.sources[0]) showSource(last.sources[0]);
      return;
    }
    openedRef.current = '';
    if (route.view === 'document') {
      conversationIdRef.current = null;
      clearConversation();
      setScopeIds([route.id]);
      // On a phone the page is what was asked for, so it opens over the question box
      setPageOpen(true);
      void showDocument(route.id, route.page, route.chunkId ? { chunkId: route.chunkId, sample: sampleNumber(route.chunkId) } : null);
    }
  }, [route, keptReady, language, t, clearConversation, showSource, showDocument]);

  // An answer is kept as soon as its question is asked, and again when it is finished
  const { current, turns: pastTurns } = chat;
  useEffect(() => {
    const id = conversationIdRef.current;
    if (!id || id === EXAMPLE_ID || !current || !keptReady || current.status === 'streaming') return;
    const turns = [...pastTurns, current].map(({ question, answer, model, sources }) => ({
      question,
      answer,
      model,
      sources: sources.map((s) => slimSource(s.cand)),
    }));
    const before = keptRef.current.conversations.find((c) => c.id === id);
    const same = (a: typeof turns, b: typeof turns) =>
      JSON.stringify(a.map((x) => [x.question, x.answer])) === JSON.stringify(b.map((x) => [x.question, x.answer]));
    // Opening an old conversation must not date it today, and a failed retry must not lose the answer it replaces
    if (before && (same(before.turns, turns) || (!current.answer.trim() && before.turns.length >= turns.length))) return;
    keep({ type: 'putConversation', item: { id, updatedAt: new Date().toISOString(), scope: scopeIds, turns } });
  }, [current, pastTurns, keptReady, keep, scopeIds]);

  // --- Quotes ---
  const [quoteDraft, setQuoteDraft] = useState<SavedQuote | null>(null);
  const isSaved = (chunkId: string) => kept.quotes.some((q) => q.id === quoteId(chunkId));

  const draftQuote = (passage: Passage & { documentId: string; documentName: string; page: number }) =>
    setQuoteDraft(
      kept.quotes.find((q) => q.id === quoteId(passage.chunkId)) ?? {
        id: quoteId(passage.chunkId),
        savedAt: new Date().toISOString(),
        note: '',
        ...passage,
      }
    );

  const answerQuoteId = conversationIdRef.current ? `a-${conversationIdRef.current}-${pastTurns.length}` : null;
  const toggleAnswerSaved = () => {
    const source = current?.sources[0]?.cand;
    if (!answerQuoteId || !conversationIdRef.current || !current || !source) return;
    if (kept.quotes.some((q) => q.id === answerQuoteId)) {
      keep({ type: 'remove', from: 'quotes', id: answerQuoteId });
      return;
    }
    keep({
      type: 'putQuote',
      item: {
        id: answerQuoteId,
        savedAt: new Date().toISOString(),
        text: `${current.question}\n\n${current.answer.trim()}`,
        note: '',
        documentId: source.chunk.documentId,
        documentName: source.documentName,
        page: source.chunk.pageNumber,
        chunkId: source.chunk.id,
        conversationId: conversationIdRef.current,
      },
    });
  };

  // --- Other actions ---
  const leaveAccount = () => {
    // The conversation belongs to the account that has just been left
    conversationIdRef.current = null;
    clearConversation();
    setScopeIds([]);
    // So do the private documents: the open page, the list, and replies still on their way
    openSeqRef.current++;
    listSeqRef.current++;
    setSelectedDocId(null);
    setDocumentName(null);
    setPageChunks([]);
    setDocuments(null);
    setAuthUser(null);
  };
  leaveAccountRef.current = leaveAccount;

  const handleLogout = async () => {
    await fetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
    leaveAccount();
    dismissReport();
    goTo('');
  };

  const handleDocumentsDeleted = (docIds: string[]) => {
    setScopeIds((ids) => ids.filter((id) => !docIds.includes(id)));
    for (const folder of kept.folders) {
      if (folder.documentIds.some((id) => docIds.includes(id))) {
        keep({ type: 'putFolder', item: { ...folder, documentIds: folder.documentIds.filter((id) => !docIds.includes(id)) } });
      }
    }
    if (selectedDocId && docIds.includes(selectedDocId)) {
      setSelectedDocId(null);
      setDocumentName(null);
    }
    void refreshDocuments();
  };

  const askInDocuments = (docIds: string[]) => {
    setScopeIds(docIds);
    goTo('');
  };

  const [tourRequest, setTourRequest] = useState(0);
  const handleShowExample = () => {
    goTo(answerHref(EXAMPLE_ID));
    if (window.matchMedia(TOUR_MEDIA).matches) setTourRequest((n) => n + 1);
  };
  useEffect(() => {
    if (tourRequest === 0) return;
    let cancelled = false;
    let destroy: (() => void) | undefined;
    // Runs after the example has rendered, so every step finds its panel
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

  const handleZoomChange = useCallback((delta: number) => setZoomPercent((z) => Math.min(Math.max(z + delta, 60), 200)), []);
  const handleZoomReset = useCallback(() => setZoomPercent(100), []);

  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
    if (route.view !== 'home') dismissReport();
  }, [route.view, dismissReport]);

  // A document that has been deleted cannot limit a question
  const knownScope = useMemo(
    () => (documents ? scopeIds.filter((id) => documents.some((d) => d.id === id)) : scopeIds),
    [documents, scopeIds]
  );
  const scope: ScopeProps = {
    documents: documents ?? [],
    folders: kept.folders,
    scopeIds: knownScope,
    onScopeChange: setScopeIds,
    openDocumentId: reading ? selectedDocId : null,
  };
  const activeSource = current?.sources.find((s) => s.cand.chunk.id === activeCandidateId)?.cand ?? null;

  return (
    <div className="flex flex-col h-[100dvh] w-full max-w-[100vw] overflow-hidden bg-obsidian text-textPrimary text-[15px] leading-[1.55]">
      <AppChrome view={route.view} authUser={authUser ?? null} onOpenAuth={() => setIsAuthOpen(true)} onLogout={handleLogout} />

      {library.notSaved && (
        <p role="alert" data-testid="not-saved" className="shrink-0 px-4 py-2.5 text-center text-[14px] bg-paper text-[#18181B]">
          {t(authUser ? 'library.not_saved_account' : 'library.not_saved_browser')}
        </p>
      )}

      {reading ? (
        <main className="flex-1 min-h-0 relative flex flex-col">
          <div className="flex-1 min-h-0 flex">
            <ResearchStream
              chat={chat}
              searchResult={searchResult}
              pendingQuestion={pendingQuestion}
              searchError={searchError}
              scope={scope}
              settings={settings}
              onSettingsChange={changeSettings}
              blockTypes={blockTypes}
              onBlockTypesChange={setBlockTypes}
              activeCandidateId={activeCandidateId}
              onSelectCandidate={handleSelectCandidate}
              onAsk={ask}
              onRetry={() => (searchResult ? chat.retry() : current && ask(current.question))}
              answerSaved={kept.quotes.some((q) => q.id === answerQuoteId)}
              onToggleSaved={toggleAnswerSaved}
              documentName={documentName}
              sheetOpen={sheetOpen && activeSource !== null}
            />
            <EvidenceCanvas
              documentName={documentName}
              missing={documentMissing}
              currentPage={currentPage}
              totalPages={totalPages}
              onPageChange={(page) => {
                if (page < 1 || page > totalPages) return;
                setCurrentPage(page);
                setActiveCitation(null);
              }}
              activeCitation={activeCitation}
              showAllBboxes={showAllBboxes}
              onToggleAllBboxes={() => setShowAllBboxes(!showAllBboxes)}
              zoomPercent={zoomPercent}
              onZoomChange={handleZoomChange}
              onZoomReset={handleZoomReset}
              pageChunks={pageChunks}
              pageMetric={pageMetric}
              columnCount={columnCount}
              selectedChunkId={selectedChunkId}
              onSelectChunk={setSelectedChunkId}
              queryHitTerms={searchResult?.candidates.find((c) => c.chunk.id === selectedChunkId)?.matchedTerms ?? []}
              onAskAbout={({ text }) => {
                const short = text.length > 320 ? `${text.slice(0, 320).trimEnd()}...` : text;
                ask(t('canvas.explain_question', { text: short }));
              }}
              onSaveQuote={(passage) =>
                selectedDocId && documentName && draftQuote({ ...passage, documentId: selectedDocId, documentName, page: currentPage })
              }
              isSaved={isSaved}
              onClose={() => setPageOpen(false)}
              open={pageOpen}
              className={`${pageOpen ? 'flex absolute inset-0 z-20' : 'hidden'} lg:flex lg:static lg:flex-1 lg:basis-1/2 lg:border-l border-panelBorder`}
            />
          </div>
          {sheetOpen && activeSource && !pageOpen && (
            <SourceSheet
              source={activeSource}
              onClose={() => setSheetOpen(false)}
              onOpenPage={() => setPageOpen(true)}
              onSaveQuote={() =>
                draftQuote({
                  text: activeSource.chunk.content,
                  chunkId: activeSource.chunk.id,
                  documentId: activeSource.chunk.documentId,
                  documentName: activeSource.documentName,
                  page: activeSource.chunk.pageNumber,
                })
              }
              saved={isSaved(activeSource.chunk.id)}
            />
          )}
        </main>
      ) : (
        <main ref={mainRef} className="flex-1 min-h-0 overflow-y-auto flex flex-col">
          <div className="flex-1 shrink-0">
            {route.view === 'home' && (
              <HomeView
                scope={scope}
                onAsk={ask}
                uploader={uploader}
                signedIn={signedIn}
                conversations={kept.conversations}
                documents={documents}
                onShowExample={handleShowExample}
              />
            )}
            {route.view === 'library' && (
              <CorpusView
                documents={documents}
                folders={kept.folders}
                uploader={uploader}
                signedIn={signedIn}
                onPutFolder={(item) => keep({ type: 'putFolder', item })}
                onRemoveFolder={(id) => keep({ type: 'remove', from: 'folders', id })}
                onAskInDocuments={askInDocuments}
                onDocumentsChanged={refreshDocuments}
                onDocumentsDeleted={handleDocumentsDeleted}
              />
            )}
            {route.view === 'history' && (
              <HistoryView
                data={kept}
                ready={keptReady}
                signedIn={signedIn === true}
                onEditQuote={setQuoteDraft}
                onRemove={(from, id) => keep({ type: 'remove', from, id })}
              />
            )}
            {route.view === 'benchmarks' && <EvalsView />}
            {route.view === 'settings' && <ConfigView settings={settings} onChange={changeSettings} chat={chat} />}
          </div>
          <SiteFooter onStartTour={handleShowExample} />
        </main>
      )}

      {quoteDraft && (
        <QuoteDialog
          quote={quoteDraft}
          onSave={(item) => {
            keep({ type: 'putQuote', item });
            setQuoteDraft(null);
          }}
          onClose={() => setQuoteDraft(null)}
        />
      )}
      {isAuthOpen && (
        <AuthModal
          onClose={() => setIsAuthOpen(false)}
          onAuthenticated={(user) => {
            setAuthUser(user);
            setIsAuthOpen(false);
            // The address may lead to a document that only this user sees
            if (route.view === 'document' && documentMissing) {
              void showDocument(route.id, route.page, route.chunkId ? { chunkId: route.chunkId } : null);
            }
          }}
        />
      )}
    </div>
  );
}

const sampleNumber = (chunkId: string) => {
  const n = chunkId.match(/^cuda_kernel-chunk-(\d)$/)?.[1];
  return n === undefined ? undefined : SAMPLE_CITATIONS[Number(n)];
};
