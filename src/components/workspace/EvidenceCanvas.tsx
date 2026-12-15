'use client';

import { useT, useTerm } from '@/lib/i18n';
import React, { useRef, useEffect, useState, useMemo } from 'react';
import { BoxSelect, Layers, AlignLeft, Crosshair, X } from 'lucide-react';
import type { DocumentChunkDto, PageMetricDto, SpanBoundingBox } from '@/types/document';

const SPATIAL_BLOCK_FILTERS = [
  'ALL',
  'HEADING',
  'PARAGRAPH',
  'EQUATION',
  'TABLE',
  'CODE',
  'HEADER_FOOTER',
] as const;

interface EvidenceCanvasProps {
  documentName: string;
  currentPage: number;
  totalPages: number;
  onPageChange: (newPage: number) => void;
  activeCitation: number | null;
  showAllBboxes: boolean;
  onToggleAllBboxes: () => void;
  zoomPercent: number;
  onZoomChange: (delta: number) => void;
  onZoomReset?: () => void;
  pageChunks?: DocumentChunkDto[];
  pageMetric?: PageMetricDto | null;
  cacheTelemetry?: {
    cacheHit: boolean;
    lookupMs: number;
    columnCount: number;
  } | null;
  selectedChunkId?: string | null;
  onSelectChunk?: (chunkId: string) => void;
  queryHitTerms?: string[];
  className?: string;
}

const ReticleCorners: React.FC<{ active: boolean; inset?: boolean }> = ({
  active,
  inset = false,
}) => {
  if (!active) return null;
  const posOffset = inset ? '1px' : '-2px';
  return (
    <span
      data-testid="optical-reticle"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-30 animate-reticle-lock"
    >
      <span
        style={{ top: posOffset, left: posOffset }}
        className="absolute w-2.5 h-2.5 border-t-2 border-l-2 border-accent"
      />
      <span
        style={{ top: posOffset, right: posOffset }}
        className="absolute w-2.5 h-2.5 border-t-2 border-r-2 border-accent"
      />
      <span
        style={{ bottom: posOffset, left: posOffset }}
        className="absolute w-2.5 h-2.5 border-b-2 border-l-2 border-accent"
      />
      <span
        style={{ bottom: posOffset, right: posOffset }}
        className="absolute w-2.5 h-2.5 border-b-2 border-r-2 border-accent"
      />
    </span>
  );
};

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
        className="bg-accent/35 text-zinc-950 border-b-[1.5px] border-accent px-0.5 rounded-[1px]"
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
        className="bg-accent/35 text-zinc-950 border-b-[1.5px] border-accent px-0.5 rounded-[1px]"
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

export const EvidenceCanvas: React.FC<EvidenceCanvasProps> = ({
  documentName,
  currentPage,
  totalPages,
  onPageChange,
  activeCitation,
  showAllBboxes,
  onToggleAllBboxes,
  zoomPercent,
  onZoomChange,
  onZoomReset,
  pageChunks = [],
  pageMetric = null,
  cacheTelemetry = null,
  selectedChunkId = null,
  onSelectChunk,
  queryHitTerms = [],
  className = '',
}) => {
  const t = useT();
  const term = useTerm();
  const canvasScrollRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const target1Ref = useRef<HTMLDivElement>(null);
  const target2Ref = useRef<HTMLDivElement>(null);
  const target3Ref = useRef<HTMLDivElement>(null);
  const selectedChunkRef = useRef<HTMLDivElement | null>(null);
  const selectedSpatialRef = useRef<HTMLButtonElement | null>(null);
  const [canvasMode, setCanvasMode] = useState<'flow' | 'spatial'>('flow');
  const [spanQuery, setSpanQuery] = useState<string>('');
  const [blockFilter, setBlockFilter] = useState<string>('ALL');
  const [sheetDims, setSheetDims] = useState<{ baseWidth: number; height: number }>({
    baseWidth: 0,
    height: 0,
  });

  const isSeededCudaView =
    documentName === 'cuda_kernel.pdf' && currentPage === 4;

  const sortedChunks = useMemo(
    () =>
      [...pageChunks].sort(
        (a, b) => a.readingOrder - b.readingOrder || a.chunkIndex - b.chunkIndex
      ),
    [pageChunks]
  );

  const normalizedSpanQuery = spanQuery.trim().toLowerCase();

  const totalPageSpans = useMemo(
    () => sortedChunks.reduce((sum, ch) => sum + getChunkSpans(ch).length, 0),
    [sortedChunks]
  );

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
  }, [currentPage, documentName, sortedChunks.length, canvasMode, pageMetric?.aspectRatio]);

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
  }, [onZoomChange]);

  // Sitat və ya zoom dəyişdikdə aktiv BBox reticle nişangahını mərkəzə sürüşdür
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      if (isSeededCudaView) {
        const target =
          activeCitation === 1
            ? target1Ref.current
            : activeCitation === 2
            ? target2Ref.current
            : activeCitation === 3
            ? target3Ref.current
            : null;
        target?.scrollIntoView({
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
  }, [activeCitation, selectedChunkId, zoomPercent, canvasMode, isSeededCudaView]);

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
      if (onZoomReset) {
        onZoomReset();
      } else {
        onZoomChange(100 - zoomPercent);
      }
    }
  };

  const detectedCols =
    cacheTelemetry?.columnCount ||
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
    const chunkSpanCount = getChunkSpans(chunk).length;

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
          <div className="p-2.5 bg-zinc-50 border border-zinc-300 font-mono text-[11px] text-zinc-900 leading-relaxed rounded-[1px] divide-y divide-zinc-200/80">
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
          <div className="p-2.5 bg-zinc-100 border border-zinc-300 font-mono text-xs text-zinc-950 text-center rounded-[1px]">
            {inlineBody}
          </div>
        );
      }

      if (normalizedType === 'code') {
        return (
          <pre className="p-2.5 bg-zinc-900 text-zinc-100 font-mono text-[11px] overflow-x-auto rounded-[1px] whitespace-pre-wrap">
            {inlineBody}
          </pre>
        );
      }

      if (normalizedType === 'table') {
        return (
          <div className="p-2.5 bg-zinc-50 border border-zinc-300 font-mono text-[11px] text-zinc-900 leading-relaxed rounded-[1px]">
            {inlineBody}
          </div>
        );
      }

      return (
        <p
          className={`text-zinc-900 leading-relaxed ${
            normalizedType === 'heading'
              ? 'font-sans font-semibold text-sm text-zinc-950'
              : normalizedType === 'caption'
              ? 'font-sans text-[11px] text-zinc-600 italic'
              : normalizedType === 'header_footer'
              ? 'font-mono text-[10px] text-zinc-500'
              : normalizedType === 'list_item'
              ? 'font-serif text-[13px] pl-3 border-l-2 border-zinc-400'
              : 'font-serif text-[13px]'
          }`}
        >
          {inlineBody}
        </p>
      );
    };

    return (
      <div
        key={chunk.id}
        data-chunk-id={chunk.id}
        data-selected={isSelected ? 'true' : 'false'}
        ref={isSelected ? selectedChunkRef : undefined}
        onClick={() => onSelectChunk?.(chunk.id)}
        className={`relative p-3.5 rounded-[1px] cursor-pointer transition-all duration-150 ${
          isSelected
            ? 'bg-accent/20 border-[1.5px] border-accent outline outline-1 outline-accent/50 animate-reticle-lock'
            : hasSpanHit
            ? 'border-[1.5px] border-accent/80 bg-accent/10'
            : normalizedType === 'header_footer'
            ? 'border border-dashed border-zinc-300 bg-zinc-100/50 opacity-75'
            : showAllBboxes
            ? 'border border-zinc-400 bg-zinc-100/70'
            : 'border border-zinc-200 hover:border-zinc-400 bg-white/60'
        }`}
      >
        <ReticleCorners active={isSelected || hasSpanHit} />
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2 font-mono text-[9px] text-zinc-600">
          <span className="px-1.5 py-0.5 bg-zinc-900 text-zinc-100 rounded-[1px]">
            #{chunk.readingOrder + 1}{' '}{t('canvas.col')}{' '}{chunk.columnIndex + 1} •{' '}
            {term(chunk.blockType)}
          </span>
          <span className="px-1.5 py-0.5 bg-white border border-zinc-300 rounded-[1px]">
            {t('corpus.chars')}{' '}{chunk.charStartIndex}..{chunk.charEndIndex}
          </span>
        </div>

        {renderBodyContent()}

        {(showAllBboxes || isSelected || hasSpanHit) && (
          <div className="mt-2 pt-1.5 border-t border-zinc-300/80 font-mono text-[9px] text-zinc-600 flex flex-wrap justify-between gap-2">
            <span>
              BBox: X:{chunk.bbox.x.toFixed(3)} Y:{chunk.bbox.y.toFixed(3)} W:
              {chunk.bbox.w.toFixed(3)} H:{chunk.bbox.h.toFixed(3)}
            </span>
            <span>
              {chunk.lineBboxes?.length ?? 0}{' '}{t('corpus.lines')}{' '}{chunkSpanCount}{' '}{t('corpus.spans2')}
            </span>
          </div>
        )}
      </div>
    );
  };

  const scale = zoomPercent / 100;
  const useScaledWrapper = zoomPercent !== 100 && sheetDims.baseWidth > 0;

  return (
    <section
data-tour="evidence"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className={`flex-1 min-w-0 bg-[#151518] flex flex-col overflow-hidden relative select-none focus:outline-none ${className}`}
    >
      {/* Evidence Canvas İdarəetmə Zolağı */}
      <div className="min-h-10 border-b border-panelBorder bg-panel px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono shrink-0">
        {/* The basis leaves room for the name; when it does not fit, the controls move to a second row */}
        <div className="flex items-center gap-1.5 text-xs font-sans min-w-0 flex-[1_1_300px] 2xl:flex-[1_1_440px]">
          <span className="text-zinc-500 shrink-0 hidden 2xl:inline">{t('canvas.document')}</span>
          <span
            data-testid="canvas-document-name"
            className="font-medium text-textPrimary font-mono text-[11px] truncate max-w-[165px] sm:max-w-[240px]"
            title={documentName}
          >
            {documentName}
          </span>
          <span className="px-1.5 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] text-[10px] text-zinc-400 font-mono shrink-0 whitespace-nowrap">
            {t('canvas.p')}{' '}{String(currentPage).padStart(2, '0')}/{totalPages}
          </span>
          {cacheTelemetry && (
            <>
              <span
                className="hidden 2xl:inline-flex items-center gap-1 px-1.5 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] text-[10px] text-zinc-400 font-mono shrink-0 whitespace-nowrap"
                title={t('canvas.normalized_coordinate_cache_telemetry')}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    cacheTelemetry.cacheHit ? 'bg-status-pass' : 'bg-accent'
                  }`}
                />
                <span>
                  {cacheTelemetry.cacheHit ? t('corpus.hit') : t('corpus.miss')} •{' '}
                  {cacheTelemetry.lookupMs.toFixed(2)}ms • {detectedCols}C
                </span>
              </span>
              <span
                className="hidden sm:inline-flex 2xl:hidden items-center gap-1 px-1.5 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] text-[10px] text-zinc-400 font-mono shrink-0 whitespace-nowrap"
                title={`${term(cacheTelemetry.cacheHit ? 'HIT' : 'MISS')} • ${cacheTelemetry.lookupMs.toFixed(2)}ms • ${detectedCols}C`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    cacheTelemetry.cacheHit ? 'bg-status-pass' : 'bg-accent'
                  }`}
                />
                <span>{cacheTelemetry.cacheHit ? t('corpus.hit') : t('corpus.miss')}</span>
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs font-sans shrink-0 whitespace-nowrap">
          {/* Reading Flow vs Spatial 2D Plane */}
          {!isSeededCudaView && sortedChunks.length > 0 && (
            <div data-testid="canvas-mode" className="flex items-center border border-panelBorder rounded-[2px] bg-obsidian p-0.5 font-mono text-[10px] shrink-0">
              <button
                type="button"
                onClick={() => setCanvasMode('flow')}
                className={`px-1.5 py-0.5 flex items-center gap-1 rounded-[1px] transition ${
                  canvasMode === 'flow'
                    ? 'bg-panelElevated text-textPrimary'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                <AlignLeft className="w-3 h-3" />
                <span>{t('canvas.flow')}</span>
              </button>
              <button
                type="button"
                onClick={() => setCanvasMode('spatial')}
                className={`px-1.5 py-0.5 flex items-center gap-1 rounded-[1px] transition ${
                  canvasMode === 'spatial'
                    ? 'bg-panelElevated text-textPrimary'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span className="hidden sm:inline">{t('canvas.spatial_bbox')}</span>
                <span className="sm:hidden">{t('canvas.spatial')}</span>
              </button>
            </div>
          )}

          {/* Səhifələmə */}
          <div className="flex items-center gap-1 border border-panelBorder rounded-[2px] bg-obsidian px-1.5 py-0.5 font-mono text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => onPageChange(currentPage - 1)}
              disabled={currentPage <= 1}
              aria-label={t('canvas.previous_page')}
              className="text-zinc-400 hover:text-textPrimary px-1 disabled:opacity-40"
            >
              &lt;
            </button>
            <span className="text-zinc-300 px-1">
              {t('canvas.p')}{' '}{String(currentPage).padStart(2, '0')}
            </span>
            <button
              type="button"
              onClick={() => onPageChange(currentPage + 1)}
              disabled={currentPage >= totalPages}
              aria-label={t('canvas.next_page')}
              className="text-zinc-400 hover:text-textPrimary px-1 disabled:opacity-40"
            >
              &gt;
            </button>
          </div>

          {/* Optik Zoom İdarəetməsi (60% - 200%, Reset 100%) */}
          <div className="flex items-center gap-0.5 border border-panelBorder rounded-[2px] bg-obsidian px-1 py-0.5 text-[11px] font-mono text-zinc-400 shrink-0">
            <button
              type="button"
              onClick={() => onZoomChange(-10)}
              disabled={zoomPercent <= 60}
              aria-label={t('canvas.zoom_out')}
              className="hover:text-textPrimary px-1 disabled:opacity-40"
            >
              -
            </button>
            <button
              type="button"
              onClick={() => (onZoomReset ? onZoomReset() : onZoomChange(100 - zoomPercent))}
              aria-label={t('canvas.reset_zoom')}
              title={t('canvas.reset_zoom_to_100')}
              className={`px-1 min-w-[40px] text-center transition ${
                zoomPercent !== 100
                  ? 'text-accent hover:text-amber-300'
                  : 'text-zinc-200 hover:text-textPrimary'
              }`}
            >
              {zoomPercent}%
            </button>
            <button
              type="button"
              onClick={() => onZoomChange(10)}
              disabled={zoomPercent >= 200}
              aria-label={t('canvas.zoom_in')}
              className="hover:text-textPrimary px-1 disabled:opacity-40"
            >
              +
            </button>
          </div>

          {/* BBox Aç/Bağla Keçidi */}
          <button
            type="button"
            onClick={onToggleAllBboxes}
            aria-label={t('canvas.show_all_bounding_boxes')}
            title={t('canvas.show_all_bounding_boxes')}
            className={`px-2 py-0.5 border border-panelBorder rounded-[2px] flex items-center gap-1.5 transition font-sans text-[11px] shrink-0 whitespace-nowrap ${
              showAllBboxes
                ? 'bg-panelElevated text-textPrimary border-zinc-500'
                : 'bg-obsidian text-zinc-400 hover:text-textPrimary'
            }`}
          >
            <BoxSelect className="w-3 h-3 text-zinc-400 shrink-0" />
            <span className="hidden 2xl:inline">{t('canvas.show_all_bounding_boxes')}</span>
            <span className="2xl:hidden">{t('canvas.bboxes')}</span>
          </button>
        </div>
      </div>

      {/* Kağız Vərəqinin Mərkəzləşdirilmiş Görünüşü (#F8F7F4) */}
      <div
        ref={canvasScrollRef}
        className="flex-1 overflow-auto p-4 sm:p-6 md:p-8"
      >
        <div
          style={
            useScaledWrapper
              ? {
                  width: `${Math.round(sheetDims.baseWidth * scale)}px`,
                  height:
                    sheetDims.height > 0
                      ? `${Math.round(sheetDims.height * scale)}px`
                      : undefined,
                }
              : undefined
          }
          className={
            useScaledWrapper
              ? 'mx-auto relative shrink-0'
              : 'w-full max-w-[680px] mx-auto'
          }
        >
          <article
            ref={articleRef}
            style={
              useScaledWrapper
                ? {
                    width: `${sheetDims.baseWidth}px`,
                    transform: `scale(${scale})`,
                    transformOrigin: 'top left',
                  }
                : { transform: 'scale(1)', transformOrigin: 'top center' }
            }
            className="paper-sheet w-full text-zinc-900 rounded-[2px] p-6 sm:p-10 md:p-12 font-editorial relative transition-transform duration-150"
          >
          {isSeededCudaView ? (
            <>
              {/* Məqalə Meta Başlığı */}
              <div className="border-b border-zinc-300 pb-3 mb-6 font-mono text-[10px] text-zinc-500 uppercase tracking-wider flex justify-between items-center">
                <div>
                  <span>MIT CSAIL Technical Report TR-2024-4409</span>
                  <span className="mx-2">•</span>
                  <span>ISSN: 2190-5541</span>
                </div>
                <div className="text-zinc-600 font-mono">
                  Page {currentPage} of {totalPages}
                </div>
              </div>

              {/* Məqalə Əsas Başlığı */}
              <header className="mb-6 text-left">
                <h1 className="text-2xl font-bold font-serif tracking-tight text-zinc-950 mb-2 leading-tight">
                  Zero-Copy Asynchronous Pinned Allocations in High-Throughput GPGPU Kernels
                </h1>
                <p className="font-sans text-xs text-zinc-600 mt-1">
                  Dr. E. Vance • System Architecture Laboratory, Department of Electrical
                  Engineering &amp; Computer Science
                </p>
              </header>

              {/* Abstract */}
              <div className="bg-[#f2efe9] border-l-2 border-zinc-700 p-3.5 mb-6 text-xs font-sans text-zinc-700 leading-relaxed rounded-r-[1px]">
                <span className="font-semibold text-zinc-900 block mb-1 font-mono text-[10px] uppercase tracking-wider">
                  Abstract
                </span>
                Synchronous page-locking mechanisms introduce significant tail latencies
                in multi-gigabyte continuous tensor streaming workflows. In this paper, we
                evaluate a non-blocking allocation topology combining kernel-space unified
                memory rings with ring-pointer arbitration to overcome conventional
                host-to-device PCIe bottlenecks.
              </div>

              {/* Əsas Elmi Mətn və Bounding Box-lar */}
              <section className="space-y-4 text-sm leading-relaxed text-zinc-800 font-serif">
                <h2 className="font-sans font-semibold text-sm text-zinc-900 uppercase tracking-wide border-b border-zinc-200 pb-1">
                  1. Foundations &amp; Virtual Memory Architecture
                </h2>
                <p className="leading-relaxed">
                  Traditional GPGPU pipelines require memory to be explicit host-pinned
                  prior to initiating direct memory access (DMA) transfers. When
                  executing high-concurrency micro-batch streams, frequent calls to
                  standard memory locking APIs (e.g.,{' '}
                  <code className="font-mono text-xs bg-zinc-200 px-1 py-0.5 rounded-[1px] text-zinc-800">
                    cudaHostRegister
                  </code>
                  ) incur kernel-mode transitions and thread serialization.
                </p>

                {/* BBOX 1: Citation [1] Target */}
                <div
                  ref={target1Ref}
                  className={`relative p-3 rounded-[1px] transition-all duration-150 ${
                    activeCitation === 1
                      ? 'bg-accent/20 border-[1.5px] border-accent outline outline-1 outline-accent/50 animate-reticle-lock'
                      : showAllBboxes
                      ? 'border border-zinc-300 bg-zinc-100/60'
                      : 'border border-transparent'
                  }`}
                >
                  <ReticleCorners active={activeCitation === 1} />
                  <div className="inline-block md:absolute md:-left-14 md:top-1 mb-1 md:mb-0 text-[10px] font-mono text-zinc-600 bg-white border border-zinc-300 px-1 py-0.5 rounded-[1px]">
                    [Ref 1]
                  </div>
                  <div className="absolute right-2 -top-2.5 text-[9px] font-mono text-zinc-700 bg-white/95 px-1.5 py-0.5 rounded-[1px] border border-zinc-300">
                    Y: 142.4, X: 48.0, W: 540
                  </div>
                  <p className="text-zinc-950 font-normal leading-relaxed">
                    By bypassing the standard runtime pinned memory allocations through
                    unified virtual memory addressing and custom ring-buffer pools, the
                    CUDA host allocator completely eliminates runtime kernel page locking
                    faults. In typical synchronous drivers, operating systems incur
                    non-trivial TLB invalidation and mprotect overhead when pinning
                    memory slabs.
                  </p>
                </div>

                {/* BBOX 2: Citation [2] Target */}
                <div
                  ref={target2Ref}
                  className={`relative p-3 rounded-[1px] transition-all duration-150 ${
                    activeCitation === 2
                      ? 'bg-accent/20 border-[1.5px] border-accent outline outline-1 outline-accent/50 animate-reticle-lock'
                      : showAllBboxes
                      ? 'border border-zinc-300 bg-zinc-100/60'
                      : 'border border-transparent'
                  }`}
                >
                  <ReticleCorners active={activeCitation === 2} />
                  <div className="inline-block md:absolute md:-left-14 md:top-1 mb-1 md:mb-0 text-[10px] font-mono text-zinc-600 bg-white border border-zinc-300 px-1 py-0.5 rounded-[1px]">
                    [Ref 2]
                  </div>
                  <div className="absolute right-2 -top-2.5 text-[9px] font-mono text-zinc-700 bg-white px-1.5 py-0.5 rounded-[1px] border border-zinc-300">
                    Y: 280.1, X: 48.0, W: 540
                  </div>
                  <p className="text-zinc-900 leading-relaxed">
                    Furthermore, asynchronous Direct Memory Access (DMA) transfers are
                    directly mapped into contiguous physical host registers, ensuring
                    predictable p99 throughput without TLB thrashing or PCI-e saturation
                    bottlenecks during massive mini-batch pipelining.
                  </p>
                </div>

                {/* BBOX 3: Citation [3] Target */}
                <div
                  ref={target3Ref}
                  className={`relative p-3 rounded-[1px] transition-all duration-150 ${
                    activeCitation === 3
                      ? 'bg-accent/20 border-[1.5px] border-accent outline outline-1 outline-accent/50 animate-reticle-lock'
                      : showAllBboxes
                      ? 'border border-zinc-300 bg-zinc-100/60'
                      : 'border border-transparent'
                  }`}
                >
                  <ReticleCorners active={activeCitation === 3} />
                  <div className="inline-block md:absolute md:-left-14 md:top-1 mb-1 md:mb-0 text-[10px] font-mono text-zinc-600 bg-white border border-zinc-300 px-1 py-0.5 rounded-[1px]">
                    [Ref 3]
                  </div>
                  <p className="text-zinc-900 leading-relaxed">
                    Benchmarking on eight interconnected H100 SXM5 nodes demonstrates that
                    zero-copy ring arbiter streaming achieves 98.4% of peak PCIe Gen5
                    line-rate bandwidth (62.8 GB/s), compared to only 71.2% observed in
                    default unified memory drivers under heavy thrash conditions.
                  </p>
                </div>

                {/* Riyazi Düstur (Equation 4.2) */}
                <div className="my-5 p-3.5 bg-zinc-100 border border-zinc-300 text-center font-mono text-xs text-zinc-900 rounded-[1px]">
                  <div className="text-[10px] text-zinc-500 mb-1 font-sans">
                    Equation 4.2 — Stream Arbitration Bandwidth
                  </div>
                  <span>
                    Γ(t) = lim_{'{Δt→0}'} [ Σ_{'{k=1}^N'} (B_k · η_k) / (T_DMA + δ_TLB) ] ≈ 62.84 GB/s
                  </span>
                </div>

                <p className="text-zinc-800 leading-relaxed">
                  This behavior confirms that separating buffer lifecycle from driver
                  interrupt scheduling guarantees deterministic execution bounds for
                  real-time model serving.
                </p>
              </section>

              {/* Vərəq Altlığı */}
              <div className="mt-10 pt-4 border-t border-zinc-300 flex flex-wrap justify-between items-center gap-2 text-[10px] font-mono text-zinc-500">
                <span>Corpus Grounding Engine • Verified Checksum: 0x8fa2b9</span>
                <span>MIT CSAIL Systems</span>
              </div>
            </>
          ) : (
            <>
              {/* Live Uploaded / Real PDF Spatial Chunks View */}
              <div className="border-b border-zinc-300 pb-3 mb-4 font-mono text-[10px] text-zinc-500 uppercase tracking-wider flex flex-wrap justify-between items-center gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="truncate max-w-[200px] sm:max-w-[260px]" title={documentName}>
                    {documentName}
                  </span>
                  <span className="shrink-0">•</span>
                  <span className="shrink-0">XY-CUT {detectedCols}{t('canvas.column_layout')}</span>
                </div>
                <div className="text-zinc-600 font-mono shrink-0 whitespace-nowrap flex items-center gap-2">
                  {pageMetric && (
                    <span
                      data-testid="page-geometry-badge"
                      className="text-zinc-500"
                    >
                      {Math.round(pageMetric.width)}×{Math.round(pageMetric.height)}pt •{' '}
                      {term(pageMetric.orientation)}
                      {pageMetric.rotation ? ` • ${pageMetric.rotation}°` : ''}
                    </span>
                  )}
                  <span>
                    {t('canvas.page')}{' '}{currentPage}{' '}{t('evals.of')}{' '}{totalPages}
                  </span>
                </div>
              </div>

              {sortedChunks.length > 0 && (
                <div className="mb-5 border border-zinc-300 bg-white/85 px-2.5 py-1.5 rounded-[1px] flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                  <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                    <Crosshair className="w-3 h-3 text-zinc-600 shrink-0" />
                    <span className="text-zinc-600 shrink-0">{t('canvas.sub_line_span')}</span>
                    <input
                      type="text"
                      data-testid="span-filter-input"
                      value={spanQuery}
                      onChange={(e) => setSpanQuery(e.target.value)}
                      placeholder={t('canvas.locate_word_or_token')}
                      className="bg-transparent text-zinc-900 placeholder-zinc-400 outline-none flex-1 min-w-[120px] font-mono text-[11px]"
                    />
                    {spanQuery && (
                      <button
                        type="button"
                        onClick={() => setSpanQuery('')}
                        aria-label={t('canvas.clear_span_search')}
                        className="text-zinc-500 hover:text-zinc-900 p-0.5"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-zinc-600 shrink-0">
                    {normalizedSpanQuery ? (
                      <>
                        <span
                          data-testid="span-match-count"
                          className={`px-1.5 py-0.5 border rounded-[1px] ${
                            matchedPageSpans.length > 0
                              ? 'border-accent bg-accent/20 text-zinc-950 font-semibold'
                              : 'border-zinc-300 bg-zinc-100 text-zinc-600'
                          }`}
                        >
                          {matchedPageSpans.length}{' '}{t('canvas.span')}{' '}
                          {matchedPageSpans.length === 1 ? t('canvas.hit') : t('canvas.hits')}
                        </span>
                        {matchedPageSpans[0] && (
                          <span className="hidden sm:inline text-[9px] text-zinc-700">
                            X:{matchedPageSpans[0].span.x.toFixed(3)} Y:
                            {matchedPageSpans[0].span.y.toFixed(3)} W:
                            {matchedPageSpans[0].span.w.toFixed(3)}
                          </span>
                        )}
                      </>
                    ) : (
                      <span>{totalPageSpans}{' '}{t('canvas.word_spans_indexed')}</span>
                    )}
                  </div>
                </div>
              )}

              {sortedChunks.length === 0 ? (
                <div className="py-16 text-center font-mono text-xs text-zinc-500 border border-dashed border-zinc-300 rounded-[2px]">
                  <p className="font-semibold text-zinc-700 mb-1">
                    {t('canvas.no_extracted_text_chunks')}{' '}{currentPage}
                  </p>
                  <p className="text-[11px]">
                    {t('canvas.try_switching_pages_or')}
                  </p>
                </div>
              ) : canvasMode === 'spatial' ? (
                /* Normalized 2D Coordinate Map (Dynamic Page Aspect Ratio + Block Filters) */
                <div>
                  <div
                    data-testid="spatial-block-filter"
                    className="mb-3 flex flex-wrap items-center gap-1 font-mono text-[9px]"
                  >
                    <span className="text-zinc-500 mr-1 uppercase">{t('canvas.filter')}</span>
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
                          className={`px-1.5 py-0.5 border rounded-[1px] transition-colors ${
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
                /* Canonical Reading Flow View (Spanning Bands + Multi-Column Groups) */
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

              <div className="mt-10 pt-4 border-t border-zinc-300 flex flex-wrap justify-between items-center gap-2 text-[10px] font-mono text-zinc-500">
                <span>
                  {t('canvas.xy_cut_coordinate_parser')}{' '}{sortedChunks.length}{' '}{t('canvas.blocks_on_page')}{' '}{currentPage}
                </span>
                <span>VERITAS // CORPUS</span>
              </div>
            </>
          )}
          </article>
        </div>
      </div>
    </section>
  );
};
