'use client';

import { useT, useTerm } from '@/lib/i18n';
import React, { useRef, useEffect, useState, useMemo } from 'react';
import { X } from 'lucide-react';
import type { DocumentChunkDto, PageMetricDto, SpanBoundingBox } from '@/types/document';
import { SAMPLE_PAGE } from '@/lib/example';
import { ReticleCorners } from './ReticleCorners';
import { SamplePaper } from './SamplePaper';
import { BTN, BTN_INK, BTN_PRIMARY } from './ui';

const SPATIAL_BLOCK_FILTERS = [
  'ALL',
  'HEADING',
  'PARAGRAPH',
  'EQUATION',
  'TABLE',
  'CODE',
  'HEADER_FOOTER',
] as const;

export interface Passage {
  text: string;
  chunkId: string;
}

interface EvidenceCanvasProps {
  documentName: string | null;
  /** The address names a document that is no longer there. */
  missing: boolean;
  currentPage: number;
  totalPages: number;
  onPageChange: (newPage: number) => void;
  /** Which passage of the built-in sample page is cited. */
  activeCitation: number | null;
  showAllBboxes: boolean;
  onToggleAllBboxes: () => void;
  zoomPercent: number;
  onZoomChange: (delta: number) => void;
  onZoomReset: () => void;
  pageChunks: DocumentChunkDto[];
  pageMetric: PageMetricDto | null;
  columnCount: number;
  selectedChunkId: string | null;
  onSelectChunk: (chunkId: string) => void;
  queryHitTerms: string[];
  onAskAbout: (passage: Passage) => void;
  onSaveQuote: (passage: Passage) => void;
  isSaved: (chunkId: string) => boolean;
  /** On a narrow screen the page covers the answer until it is closed. */
  onClose: () => void;
  /** On a narrow screen: whether the page is shown now. */
  open: boolean;
  className?: string;
}

function getChunkSpans(chunk: DocumentChunkDto): SpanBoundingBox[] {
  if (!chunk.lineBboxes || chunk.lineBboxes.length === 0) return [];
  const all: SpanBoundingBox[] = [];
  for (const lb of chunk.lineBboxes) {
    if (lb.spans && lb.spans.length > 0) {
      for (const sp of lb.spans) {
        all.push(sp);
      }
    }
  }
  return all;
}

function getMatchingSpans(
  chunk: DocumentChunkDto,
  normalizedQuery: string
): SpanBoundingBox[] {
  if (!normalizedQuery) return [];
  const spans = getChunkSpans(chunk);
  return spans.filter((sp) => {
    const relStart = sp.charStart - chunk.charStartIndex;
    const relEnd = sp.charEnd - chunk.charStartIndex;
    if (relStart < 0 || relEnd > chunk.content.length || relEnd <= relStart) {
      return false;
    }
    const token = chunk.content.slice(relStart, relEnd).toLowerCase();
    return token.includes(normalizedQuery);
  });
}

function isFullWidthSpanningChunk(chunk: DocumentChunkDto, detectedCols: number): boolean {
  if (detectedCols <= 1) return true;
  return chunk.bbox.x < 0.4 && chunk.bbox.x + chunk.bbox.w > 0.6;
}

type FlowSegment =
  | { kind: 'spanning'; chunk: DocumentChunkDto }
  | { kind: 'columns'; columns: DocumentChunkDto[][] };

function partitionFlowSegments(
  chunks: DocumentChunkDto[],
  detectedCols: number
): FlowSegment[] {
  if (detectedCols <= 1) {
    return chunks.map((chunk) => ({ kind: 'spanning', chunk }));
  }

  const segments: FlowSegment[] = [];
  let pendingCols: DocumentChunkDto[] = [];
  let prevCol = -1;

  const flushCols = () => {
    if (pendingCols.length === 0) return;
    const byCol = new Map<number, DocumentChunkDto[]>();
    for (const item of pendingCols) {
      const bucket = byCol.get(item.columnIndex) ?? [];
      bucket.push(item);
      byCol.set(item.columnIndex, bucket);
    }
    const columns = Array.from(byCol.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, list]) => list);
    if (columns.length <= 1) {
      for (const chunk of pendingCols) {
        segments.push({ kind: 'spanning', chunk });
      }
    } else {
      segments.push({
        kind: 'columns',
        columns,
      });
    }
    pendingCols = [];
    prevCol = -1;
  };

  for (const chunk of chunks) {
    if (isFullWidthSpanningChunk(chunk, detectedCols)) {
      flushCols();
      segments.push({ kind: 'spanning', chunk });
    } else {
      if (pendingCols.length > 0 && chunk.columnIndex < prevCol) {
        flushCols();
      }
      pendingCols.push(chunk);
      prevCol = chunk.columnIndex;
    }
  }
  flushCols();
  return segments;
}

function renderTextWithQueryHits(
  text: string,
  terms: string[]
): React.ReactNode {
  if (!terms || terms.length === 0) return text;
  const escaped = terms
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return text;

  const regex = new RegExp(`\\b(${escaped.join('|')})\\b`, 'gi');
  const parts = text.split(regex);
  if (parts.length <= 1) return text;

  const termSet = new Set(terms.map((t) => t.toLowerCase()));
  return parts.map((part, idx) =>
    termSet.has(part.toLowerCase()) ? (
      <mark
        key={`qhit-${idx}`}
        data-testid="query-hit-highlight"
        data-query-hit="true"
        className="bg-accent/60 text-zinc-950"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={`qhit-${idx}`}>{part}</React.Fragment>
    )
  );
}

function renderTextWithHighlightedSpans(
  text: string,
  textGlobalStart: number,
  matchedSpans: SpanBoundingBox[],
  normalizedQuery: string
): React.ReactNode {
  if (!normalizedQuery) return text;

  const ranges: Array<{ start: number; end: number }> = [];
  for (const sp of matchedSpans) {
    const relStart = sp.charStart - textGlobalStart;
    const relEnd = sp.charEnd - textGlobalStart;
    if (relStart >= 0 && relEnd <= text.length && relEnd > relStart) {
      ranges.push({ start: relStart, end: relEnd });
    }
  }

  if (ranges.length === 0) return text;
  ranges.sort((a, b) => a.start - b.start);

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i++) {
    const { start, end } = ranges[i];
    if (start < cursor) continue;
    if (start > cursor) {
      nodes.push(text.slice(cursor, start));
    }
    nodes.push(
      <mark
        key={`hl-${start}-${end}-${i}`}
        data-testid="flow-span-highlight"
        className="bg-accent/60 text-zinc-950"
      >
        {text.slice(start, end)}
      </mark>
    );
    cursor = end;
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
}

interface PassageActionsProps extends Pick<EvidenceCanvasProps, 'onAskAbout' | 'onSaveQuote' | 'isSaved'> {
  passage: Passage;
}

const PassageActions: React.FC<PassageActionsProps> = ({ passage, onAskAbout, onSaveQuote, isSaved }) => {
  const t = useT();
  return (
    <div className="mt-3 mb-1 flex flex-wrap gap-2 font-sans">
      <button type="button" data-testid="canvas-ask-selection" onClick={() => onAskAbout(passage)} className={BTN_INK}>
        {t('canvas.ask_selection')}
      </button>
      <button type="button" data-testid="canvas-save-quote" onClick={() => onSaveQuote(passage)} className={BTN_INK}>
        {isSaved(passage.chunkId) ? t('canvas.edit_note') : t('canvas.write_note')}
      </button>
    </div>
  );
};

export const EvidenceCanvas: React.FC<EvidenceCanvasProps> = ({
  documentName,
  missing,
  currentPage,
  totalPages,
  onPageChange,
  activeCitation,
  showAllBboxes,
  onToggleAllBboxes,
  zoomPercent,
  onZoomChange,
  onZoomReset,
  pageChunks,
  pageMetric,
  columnCount,
  selectedChunkId,
  onSelectChunk,
  queryHitTerms,
  onAskAbout,
  onSaveQuote,
  isSaved,
  onClose,
  open,
  className = '',
}) => {
  const passageActions = { onAskAbout, onSaveQuote, isSaved };
  const t = useT();
  const term = useTerm();
  const canvasScrollRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const selectedChunkRef = useRef<HTMLDivElement | null>(null);
  const selectedSpatialRef = useRef<HTMLButtonElement | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [canvasMode, setCanvasMode] = useState<'flow' | 'spatial'>('flow');
  const [spanQuery, setSpanQuery] = useState<string>('');
  const [blockFilter, setBlockFilter] = useState<string>('ALL');
  const [sheetDims, setSheetDims] = useState<{ baseWidth: number; height: number }>({
    baseWidth: 0,
    height: 0,
  });

  const isSampleView = documentName === SAMPLE_PAGE.documentName && currentPage === SAMPLE_PAGE.page;

  const sortedChunks = useMemo(
    () =>
      [...pageChunks].sort(
        (a, b) => a.readingOrder - b.readingOrder || a.chunkIndex - b.chunkIndex
      ),
    [pageChunks]
  );

  const normalizedSpanQuery = spanQuery.trim().toLowerCase();

  const matchedPageSpans = useMemo(() => {
    if (!normalizedSpanQuery) return [];
    const hits: Array<{ chunkId: string; span: SpanBoundingBox }> = [];
    for (const chunk of sortedChunks) {
      for (const span of getMatchingSpans(chunk, normalizedSpanQuery)) {
        hits.push({ chunkId: chunk.id, span });
      }
    }
    return hits;
  }, [sortedChunks, normalizedSpanQuery]);

  const spatialFilteredChunks = useMemo(() => {
    if (blockFilter === 'ALL') return sortedChunks;
    return sortedChunks.filter(
      (chunk) => chunk.blockType.toUpperCase() === blockFilter
    );
  }, [sortedChunks, blockFilter]);

  useEffect(() => {
    setSpanQuery('');
    setBlockFilter('ALL');
  }, [documentName, currentPage]);

  // Vərəqin baza ölçülərini izlə ki, zoom zamanı üfüqi kəsilmə olmasın
  useEffect(() => {
    const scrollEl = canvasScrollRef.current;
    const articleEl = articleRef.current;
    if (!scrollEl || !articleEl) return;

    const updateDims = () => {
      const horizontalPadding = scrollEl.clientWidth >= 640 ? 64 : 32;
      const available = Math.max(
        260,
        Math.min(680, scrollEl.clientWidth - horizontalPadding)
      );
      const nextHeight = articleEl.offsetHeight;
      setSheetDims((prev) =>
        prev.baseWidth === available && prev.height === nextHeight
          ? prev
          : { baseWidth: available, height: nextHeight }
      );
    };

    updateDims();
    const observer = new ResizeObserver(updateDims);
    observer.observe(scrollEl);
    observer.observe(articleEl);
    return () => observer.disconnect();
  }, [currentPage, documentName, missing, sortedChunks.length, canvasMode, pageMetric?.aspectRatio]);

  // Ctrl + Scroll ilə optik yaxınlaşdırma (wheel passive=false)
  useEffect(() => {
    const scrollEl = canvasScrollRef.current;
    if (!scrollEl) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        onZoomChange(e.deltaY < 0 ? 10 : -10);
      }
    };

    scrollEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => scrollEl.removeEventListener('wheel', handleWheel);
  }, [onZoomChange, documentName, missing]);

  // Sitat və ya zoom dəyişdikdə aktiv BBox reticle nişangahını mərkəzə sürüşdür
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      if (isSampleView) {
        articleRef.current?.querySelector(`[data-sample-passage="${activeCitation}"]`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
          inline: 'center',
        });
      } else if (selectedChunkId) {
        const target =
          canvasMode === 'spatial'
            ? selectedSpatialRef.current
            : selectedChunkRef.current;
        target?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
          inline: 'center',
        });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeCitation, selectedChunkId, zoomPercent, canvasMode, isSampleView, pageChunks, open]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === '=' || e.key === '+') {
      e.preventDefault();
      onZoomChange(10);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      onZoomChange(-10);
    } else if (e.key === '0') {
      e.preventDefault();
      onZoomReset();
    }
  };

  const detectedCols =
    columnCount ||
    (sortedChunks.length > 0
      ? Math.max(...sortedChunks.map((c) => c.columnIndex)) + 1
      : 1);

  const flowSegments = useMemo(
    () => partitionFlowSegments(sortedChunks, detectedCols),
    [sortedChunks, detectedCols]
  );

  const renderFlowChunkCard = (chunk: DocumentChunkDto) => {
    const isSelected = selectedChunkId === chunk.id;
    const normalizedType = chunk.blockType.toLowerCase();
    const matchedSpans = getMatchingSpans(chunk, normalizedSpanQuery);
    const hasSpanHit = matchedSpans.length > 0;

    const renderBodyContent = () => {
      const renderChunkInline = (text: string, globalStart: number) =>
        normalizedSpanQuery
          ? renderTextWithHighlightedSpans(
              text,
              globalStart,
              matchedSpans,
              normalizedSpanQuery
            )
          : isSelected && queryHitTerms.length > 0
          ? renderTextWithQueryHits(text, queryHitTerms)
          : text;

      if (
        normalizedType === 'table' &&
        chunk.lineBboxes &&
        chunk.lineBboxes.length > 1
      ) {
        return (
          <div className="font-sans text-[13px] tabular-nums text-zinc-900 leading-relaxed border-y border-zinc-400 divide-y divide-zinc-300">
            {chunk.lineBboxes.map((lb, rIdx) => {
              const relStart = lb.charStart - chunk.charStartIndex;
              const relEnd = lb.charEnd - chunk.charStartIndex;
              const rowText =
                relStart >= 0 && relEnd <= chunk.content.length && relEnd > relStart
                  ? chunk.content.slice(relStart, relEnd)
                  : '';
              if (!rowText) return null;
              return (
                <div key={`${chunk.id}-row-${rIdx}`} className="py-0.5 whitespace-pre-wrap">
                  {renderChunkInline(rowText, lb.charStart)}
                </div>
              );
            })}
          </div>
        );
      }

      const inlineBody = renderChunkInline(chunk.content, chunk.charStartIndex);

      if (normalizedType === 'equation') {
        return (
          <div className="py-2 font-mono text-[13px] text-zinc-950 text-center">
            {inlineBody}
          </div>
        );
      }

      if (normalizedType === 'code') {
        return (
          <pre className="p-3 bg-paperDark text-zinc-900 font-mono text-[13px] overflow-x-auto whitespace-pre-wrap">
            {inlineBody}
          </pre>
        );
      }

      if (normalizedType === 'table') {
        return (
          <div className="font-sans text-[13px] tabular-nums text-zinc-900 leading-relaxed">
            {inlineBody}
          </div>
        );
      }

      return (
        <p
          className={`text-zinc-900 leading-[1.5] break-words ${
            normalizedType === 'heading'
              ? 'font-editorial font-medium text-[19px] leading-[1.25]'
              : normalizedType === 'caption'
              ? 'font-editorial text-[14px] text-zinc-600 italic'
              : normalizedType === 'header_footer'
              ? 'font-sans text-[13px] text-zinc-600'
              : normalizedType === 'list_item'
              ? 'font-editorial text-[15.5px] pl-4 border-l-2 border-zinc-400'
              : 'font-editorial text-[15.5px]'
          }`}
        >
          {inlineBody}
        </p>
      );
    };

    return (
      <div key={chunk.id}>
        <div
          data-chunk-id={chunk.id}
          data-selected={isSelected ? 'true' : 'false'}
          ref={isSelected ? selectedChunkRef : undefined}
          onClick={() => onSelectChunk(chunk.id)}
          className={`relative cursor-pointer ${
            isSelected
              ? 'bg-[#FBE3B4] px-4 py-3 animate-reticle-lock'
              : hasSpanHit
              ? 'px-4 py-3 bg-accent/10'
              : showAllBboxes
              ? 'px-4 py-3 outline outline-1 outline-zinc-400'
              : 'hover:bg-paperDark'
          }`}
        >
          <ReticleCorners active={isSelected || hasSpanHit} />
          {showAllBboxes && (
            <p className="mb-1.5 font-mono text-[12px] text-zinc-600">
              {chunk.readingOrder + 1}. {term(chunk.blockType).toLowerCase()}, {chunk.bbox.x.toFixed(3)} {chunk.bbox.y.toFixed(3)}{' '}
              {chunk.bbox.w.toFixed(3)} {chunk.bbox.h.toFixed(3)}
            </p>
          )}
          {renderBodyContent()}
        </div>
        {isSelected && <PassageActions passage={{ text: chunk.content, chunkId: chunk.id }} {...passageActions} />}
      </div>
    );
  };

  const scale = zoomPercent / 100;
  const useScaledWrapper = zoomPercent !== 100 && sheetDims.baseWidth > 0;

  return (
    <section
      data-tour="evidence"
      aria-label={t('page.paper')}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className={`min-w-0 flex-col bg-panel focus:outline-none ${className}`}
    >
      {documentName === null || missing ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center text-textSecondary">
          <p data-testid="canvas-empty">{t(missing ? 'reader.missing' : 'reader.empty')}</p>
          <button type="button" onClick={onClose} className={`${BTN} lg:!hidden`}>{t('auth.close')}</button>
        </div>
      ) : (
        <>
          <div className="shrink-0 px-4 sm:px-8 pt-3 pb-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span data-testid="canvas-document-name" title={documentName} className="min-w-[120px] flex-[1_1_220px] truncate font-medium">
                {documentName}
              </span>
              <div className="flex flex-wrap items-center gap-2 text-[14px]">
                <button
                  type="button"
                  onClick={() => onPageChange(currentPage - 1)}
                  disabled={currentPage <= 1}
                  aria-label={t('canvas.previous_page')}
                  className={`${BTN} w-[44px] lg:w-[36px] !px-0`}
                >
                  ‹
                </button>
                <span data-testid="canvas-page" className="whitespace-nowrap tabular-nums text-zinc-300">
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => onPageChange(currentPage + 1)}
                  disabled={currentPage >= totalPages}
                  aria-label={t('canvas.next_page')}
                  className={`${BTN} w-[44px] lg:w-[36px] !px-0`}
                >
                  ›
                </button>
                <button
                  type="button"
                  data-testid="view-options-toggle"
                  aria-expanded={optionsOpen}
                  onClick={() => setOptionsOpen(!optionsOpen)}
                  className={optionsOpen ? `${BTN} bg-panelHover` : BTN}
                >
                  {t('canvas.view')}
                </button>
                <button type="button" onClick={onClose} aria-label={t('reader.back_to_answer')} className={`${BTN} lg:!hidden w-[44px] lg:w-[36px] !px-0`}>
                  <X className="w-5 h-5" aria-hidden />
                </button>
              </div>
            </div>

            {optionsOpen && (
              <div data-testid="view-options" className="flex flex-wrap items-center gap-2 text-[14px]">
                <div className="flex items-center">
                  <button type="button" onClick={() => onZoomChange(-10)} disabled={zoomPercent <= 60} aria-label={t('canvas.zoom_out')} className={`${BTN} w-[44px] lg:w-[36px] !px-0`}>
                    -
                  </button>
                  <button type="button" onClick={onZoomReset} aria-label={t('canvas.reset_zoom')} title={t('canvas.reset_zoom_to_100')} className={`${BTN} !px-2 min-w-[68px] tabular-nums`}>
                    {zoomPercent}%
                  </button>
                  <button type="button" onClick={() => onZoomChange(10)} disabled={zoomPercent >= 200} aria-label={t('canvas.zoom_in')} className={`${BTN} w-[44px] lg:w-[36px] !px-0`}>
                    +
                  </button>
                </div>
                {!isSampleView && sortedChunks.length > 0 && (
                  <>
                    <div data-testid="canvas-mode" className="flex">
                      {(['flow', 'spatial'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          data-testid={`canvas-mode-${mode}`}
                          aria-pressed={canvasMode === mode}
                          onClick={() => setCanvasMode(mode)}
                          className={canvasMode === mode ? BTN_PRIMARY : BTN}
                        >
                          {t(mode === 'flow' ? 'canvas.flow' : 'canvas.spatial')}
                        </button>
                      ))}
                    </div>
                    <button type="button" aria-pressed={showAllBboxes} onClick={onToggleAllBboxes} className={showAllBboxes ? `${BTN} bg-panelHover` : BTN}>
                      {t('canvas.show_all_bounding_boxes')}
                    </button>
                    <div className="w-full flex flex-wrap items-center gap-x-4 gap-y-1">
                      <input
                        type="search"
                        data-testid="span-filter-input"
                        value={spanQuery}
                        onChange={(e) => setSpanQuery(e.target.value)}
                        aria-label={t('canvas.find_word')}
                        placeholder={t('canvas.find_word')}
                        className="min-h-[44px] lg:min-h-[36px] flex-[1_1_200px] min-w-0 px-3 bg-obsidian border border-[#333338] rounded-[2px] placeholder:text-textSecondary"
                      />
                      {normalizedSpanQuery && (
                        <span data-testid="span-match-count" role="status" className="text-textSecondary">
                          {t('canvas.found', { n: matchedPageSpans.length })}
                        </span>
                      )}
                      {pageMetric && (
                        <span data-testid="page-geometry-badge" className="text-[13px] font-mono text-textSecondary">
                          {Math.round(pageMetric.width)}×{Math.round(pageMetric.height)} pt, {term(pageMetric.orientation).toLowerCase()}
                          {pageMetric.rotation ? `, ${pageMetric.rotation}°` : ''}
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <div ref={canvasScrollRef} className="flex-1 min-h-0 overflow-auto px-4 sm:px-8 pt-1 pb-12">
            <div
              style={
                useScaledWrapper
                  ? {
                      width: `${Math.round(sheetDims.baseWidth * scale)}px`,
                      height: sheetDims.height > 0 ? `${Math.round(sheetDims.height * scale)}px` : undefined,
                    }
                  : undefined
              }
              className={useScaledWrapper ? 'mx-auto relative shrink-0' : 'w-full max-w-[680px] mx-auto'}
            >
              <article
                ref={articleRef}
                style={
                  useScaledWrapper
                    ? { width: `${sheetDims.baseWidth}px`, transform: `scale(${scale})`, transformOrigin: 'top left' }
                    : undefined
                }
                className="paper-sheet w-full p-5 sm:px-7 sm:py-7 font-editorial relative"
              >
                {isSampleView ? (
                  <SamplePaper activeCitation={activeCitation} renderActions={(passage) => <PassageActions passage={passage} {...passageActions} />} />
                ) : sortedChunks.length === 0 ? (
                  <p className="py-16 text-center text-[15px] text-zinc-600">{t('reader.blank_page')}</p>
                ) : canvasMode === 'spatial' ? (
                <div>
                  <div
                    data-testid="spatial-block-filter"
                    className="mb-3 flex flex-wrap items-center gap-1 text-[13px]"
                  >
                    <span className="text-zinc-600 mr-1">{t('canvas.filter')}</span>
                    {SPATIAL_BLOCK_FILTERS.map((filterKey) => {
                      const count =
                        filterKey === 'ALL'
                          ? sortedChunks.length
                          : sortedChunks.filter(
                              (c) => c.blockType.toUpperCase() === filterKey
                            ).length;
                      const isActive = blockFilter === filterKey;
                      return (
                        <button
                          key={filterKey}
                          type="button"
                          data-testid={`spatial-filter-${filterKey.toLowerCase()}`}
                          onClick={() => setBlockFilter(filterKey)}
                          className={`min-h-[36px] px-2.5 border rounded-[2px] ${
                            isActive
                              ? 'bg-zinc-900 text-white border-zinc-900 font-semibold'
                              : count === 0
                              ? 'bg-zinc-100 border-zinc-300 text-zinc-400 hover:text-zinc-700'
                              : 'bg-white border-zinc-300 text-zinc-700 hover:border-zinc-900'
                          }`}
                        >
                          {term(filterKey)} ({count})
                        </button>
                      );
                    })}
                  </div>
                  <div
                    data-testid="spatial-bbox-canvas"
                    style={{
                      aspectRatio: String(
                        pageMetric?.aspectRatio && pageMetric.aspectRatio > 0
                          ? pageMetric.aspectRatio
                          : 595 / 842
                      ),
                    }}
                    className="relative w-full border border-zinc-300 bg-white overflow-hidden"
                  >
                    {spatialFilteredChunks.map((chunk) => {
                    const isSelected = selectedChunkId === chunk.id;
                    const matchedSpans = getMatchingSpans(chunk, normalizedSpanQuery);
                    const matchedSet = new Set(matchedSpans);
                    const hasSpanMatch = matchedSpans.length > 0;
                    return (
                      <React.Fragment key={chunk.id}>
                        {/* Line-level fine BBoxes & sub-line word Spans */}
                        {(isSelected || showAllBboxes || hasSpanMatch) &&
                          chunk.lineBboxes?.map((lb, lIdx) => (
                            <React.Fragment key={`${chunk.id}-line-${lIdx}`}>
                              <div
                                style={{
                                  left: `${lb.x * 100}%`,
                                  top: `${lb.y * 100}%`,
                                  width: `${lb.w * 100}%`,
                                  height: `${lb.h * 100}%`,
                                }}
                                className="absolute border border-zinc-400/50 bg-zinc-300/15 pointer-events-none z-10"
                              />
                              {lb.spans?.map((sp, sIdx) => {
                                const isSpanHit = matchedSet.has(sp);
                                if (!isSpanHit && !isSelected) return null;
                                return (
                                  <div
                                    key={`${chunk.id}-l${lIdx}-s${sIdx}`}
                                    data-testid={
                                      isSpanHit ? 'spatial-span-highlight' : 'spatial-span-box'
                                    }
                                    title={`Span chars ${sp.charStart}..${sp.charEnd} | X:${sp.x.toFixed(3)} Y:${sp.y.toFixed(3)}`}
                                    style={{
                                      left: `${sp.x * 100}%`,
                                      top: `${sp.y * 100}%`,
                                      width: `${sp.w * 100}%`,
                                      height: `${sp.h * 100}%`,
                                    }}
                                    className={`absolute pointer-events-none ${
                                      isSpanHit
                                        ? 'border-[1.5px] border-accent bg-accent/40 z-30'
                                        : 'border border-zinc-500/40 bg-zinc-400/15 z-20'
                                    }`}
                                  />
                                );
                              })}
                            </React.Fragment>
                          ))}
                        {/* Enclosing Chunk BBox */}
                        <button
                          ref={isSelected ? selectedSpatialRef : undefined}
                          type="button"
                          onClick={() => onSelectChunk?.(chunk.id)}
                          style={{
                            left: `${chunk.bbox.x * 100}%`,
                            top: `${chunk.bbox.y * 100}%`,
                            width: `${chunk.bbox.w * 100}%`,
                            height: `${chunk.bbox.h * 100}%`,
                          }}
                          className={`absolute text-left p-1 overflow-hidden transition-all duration-150 ${
                            isSelected
                              ? 'border-[1.5px] border-accent bg-accent/15 z-20 animate-reticle-lock'
                              : hasSpanMatch
                              ? 'border border-accent/75 bg-accent/5 z-10'
                              : 'border border-zinc-400/70 bg-zinc-200/35 hover:border-accent hover:bg-accent/15 z-10'
                          }`}
                          title={`#${chunk.readingOrder + 1} | Col ${chunk.columnIndex + 1} | Chars ${chunk.charStartIndex}..${chunk.charEndIndex}`}
                        >
                          <ReticleCorners active={isSelected || hasSpanMatch} inset />
                          <span className="inline-block bg-zinc-900 text-white font-mono text-[8px] px-1 leading-tight mr-1">
                            #{chunk.readingOrder + 1} C{chunk.columnIndex + 1} •{' '}
                            {term(chunk.blockType)}
                          </span>
                          <span className="text-[8px] leading-tight text-zinc-800 font-serif line-clamp-3">
                            {chunk.content}
                          </span>
                        </button>
                      </React.Fragment>
                    );
                  })}
                  </div>
                </div>
                ) : (
                <div className="space-y-4">
                  {flowSegments.map((seg, sIdx) =>
                    seg.kind === 'spanning' ? (
                      renderFlowChunkCard(seg.chunk)
                    ) : (
                      <div
                        key={`col-band-${sIdx}`}
                        data-testid="multi-column-flow-band"
                        className={`grid grid-cols-1 gap-4 items-start ${
                          seg.columns.length >= 3
                            ? 'md:grid-cols-3'
                            : seg.columns.length === 2
                            ? 'md:grid-cols-2'
                            : 'md:grid-cols-1'
                        }`}
                      >
                        {seg.columns.map((colChunks, cIdx) => (
                          <div key={`col-${sIdx}-${cIdx}`} className="space-y-4 min-w-0">
                            {colChunks.map((chunk) => renderFlowChunkCard(chunk))}
                          </div>
                        ))}
                      </div>
                    )
                  )}
                </div>
                )}
              </article>
            </div>
          </div>
        </>
      )}
    </section>
  );
};
