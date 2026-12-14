'use client';

import { useT, useTerm } from '@/lib/i18n';
import React, { useState, useEffect } from 'react';
import {
  Database,
  Plus,
  Search,
  FileText,
  CheckCircle2,
  RefreshCw,
  ExternalLink,
  Download,
  Check,
  X,
} from 'lucide-react';
import type {
  BatchIngestionResponse,
  CoordinateCacheDto,
  DocumentSummaryDto,
  PageMetricDto,
} from '@/types/document';
import { uploadDocumentsBatch } from '@/lib/batch-upload-client';

interface CorpusViewProps {
  onInspectInWorkspace?: (docId: string, pageNumber?: number) => void;
  onSearchDocuments?: (docIds: string[]) => void;
  onDocumentsDeleted?: (docIds: string[]) => void;
}

export const CorpusView: React.FC<CorpusViewProps> = ({
  onInspectInWorkspace,
  onSearchDocuments,
  onDocumentsDeleted,
}) => {
  const t = useT();
  const term = useTerm();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [liveDocs, setLiveDocs] = useState<DocumentSummaryDto[]>([]);
  const [inspectedCache, setInspectedCache] = useState<CoordinateCacheDto | null>(null);
  const [inspectedDocName, setInspectedDocName] = useState<string>('');
  const [inspectedDocId, setInspectedDocId] = useState<string>('');
  const [inspectedDocPages, setInspectedDocPages] = useState<number>(1);
  const [inspectedPageFilter, setInspectedPageFilter] = useState<number | null>(null);
  const [inspectedAllMetrics, setInspectedAllMetrics] = useState<PageMetricDto[]>([]);
  const [isInspecting, setIsInspecting] = useState(false);
  const [isReparsing, setIsReparsing] = useState<string | null>(null);
  const [isIngesting, setIsIngesting] = useState(false);
  const [batchSummary, setBatchSummary] = useState<BatchIngestionResponse | null>(null);
  const [copiedCoords, setCopiedCoords] = useState(false);

  const handleExportCoordinates = async () => {
    if (!inspectedCache) return;
    const payload = JSON.stringify(inspectedCache, null, 2);
    try {
      await navigator.clipboard?.writeText(payload);
    } catch {
      // Clipboard write may be restricted in headless contexts; download still triggers below
    }
    try {
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `veritas-coords-${inspectedCache.documentId.slice(0, 8)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    } catch {
      // Ignore file download failures
    }
    setCopiedCoords(true);
    setTimeout(() => setCopiedCoords(false), 2000);
  };

  const loadSummaries = async () => {
    try {
      const res = await fetch('/api/v1/documents/summary', { cache: 'no-store' });
      if (res.ok) {
        const data: DocumentSummaryDto[] = await res.json();
        if (Array.isArray(data)) {
          setLiveDocs(data);
        }
      }
    } catch {
      // Silent fallback to baseline list
    }
  };

  const handleCorpusUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    setIsIngesting(true);
    try {
      const report = await uploadDocumentsBatch(e.target.files);
      setBatchSummary(report);
      await loadSummaries();
      const ready = report.results.find((r) => r.document);
      if (ready?.document) {
        await handleInspectCoordinates({
          id: ready.document.id,
          name: ready.document.name,
          totalPages: ready.document.totalPages,
        });
      }
    } finally {
      setIsIngesting(false);
      e.target.value = '';
    }
  };

  useEffect(() => {
    loadSummaries();
  }, []);

  const handleInspectCoordinates = async (
    doc: { id: string; name: string; totalPages?: number },
    pageNumber: number | null = null
  ) => {
    setIsInspecting(true);
    setInspectedDocId(doc.id);
    setInspectedDocName(doc.name);
    if (typeof doc.totalPages === 'number' && doc.totalPages > 0) {
      setInspectedDocPages(doc.totalPages);
    }
    setInspectedPageFilter(pageNumber);
    try {
      const qs = pageNumber !== null ? `?pageNumber=${pageNumber}` : '';
      const res = await fetch(`/api/v1/documents/${doc.id}/coordinates${qs}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const data: CoordinateCacheDto = await res.json();
        setInspectedCache(data);
        if (pageNumber === null) {
          setInspectedAllMetrics(data.pageMetrics ?? []);
        }
      }
    } finally {
      setIsInspecting(false);
    }
  };

  const handleReparse = async (docId: string, docName: string) => {
    setIsReparsing(docId);
    try {
      const res = await fetch(`/api/v1/documents/${docId}/reparse`, {
        method: 'POST',
      });
      if (res.ok) {
        const data: CoordinateCacheDto = await res.json();
        setInspectedDocId(docId);
        setInspectedDocName(docName);
        setInspectedPageFilter(null);
        setInspectedAllMetrics(data.pageMetrics ?? []);
        setInspectedCache(data);
        await loadSummaries();
      }
    } finally {
      setIsReparsing(null);
    }
  };

  // Only real documents can be selected, never the sample rows
  const selected = selectedIds.filter((id) => liveDocs.some((d) => d.id === id));

  const toggleSelected = (ids: string[], on: boolean) => {
    setConfirmingDelete(false);
    setSelectedIds((current) =>
      on ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id))
    );
  };

  const handleDeleteSelected = async () => {
    setIsDeleting(true);
    setDeleteError(null);
    const results = await Promise.all(
      selected.map(async (id) => {
        try {
          const res = await fetch(`/api/v1/documents/${id}`, { method: 'DELETE' });
          return { id, ok: res.ok };
        } catch {
          return { id, ok: false };
        }
      })
    );
    const deleted = results.filter((r) => r.ok).map((r) => r.id);
    const failed = results.length - deleted.length;
    if (failed > 0) setDeleteError(t('corpus.delete_failed', { n: failed, total: results.length }));
    setSelectedIds((current) => current.filter((id) => !deleted.includes(id)));
    if (deleted.includes(inspectedDocId)) {
      setInspectedCache(null);
      setInspectedDocId('');
    }
    await loadSummaries();
    setConfirmingDelete(false);
    setIsDeleting(false);
    if (deleted.length > 0) onDocumentsDeleted?.(deleted);
  };

  const fallbackRows: DocumentSummaryDto[] = [
    {
      id: 'cuda_kernel',
      name: 'cuda_kernel.pdf',
      filePath: 'uploads/cuda_kernel.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 3250585,
      totalPages: 18,
      checksum: 'sha256_8fa2b9c71e4d3a01',
      status: 'indexed',
      chunkCount: 342,
      columnCount: 1,
      totalCharacters: 18420,
      createdAt: '',
    },
    {
      id: 'architecture_v2',
      name: 'architecture_v2.pdf',
      filePath: 'uploads/architecture_v2.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 4404019,
      totalPages: 42,
      checksum: 'sha256_a1b2c3d4e5f60718',
      status: 'indexed',
      chunkCount: 710,
      columnCount: 2,
      totalCharacters: 41200,
      createdAt: '',
    },
    {
      id: 'rfc_9110',
      name: 'rfc_9110.pdf',
      filePath: 'uploads/rfc_9110.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 1887436,
      totalPages: 165,
      checksum: 'sha256_f9e8d7c6b5a43210',
      status: 'indexed',
      chunkCount: 1890,
      columnCount: 1,
      totalCharacters: 94100,
      createdAt: '',
    },
    {
      id: 'pgvector_bench',
      name: 'pgvector_bench.md',
      filePath: 'uploads/pgvector_bench.md',
      mimeType: 'text/markdown',
      fileSizeBytes: 860160,
      totalPages: 12,
      checksum: 'sha256_pgvector',
      status: 'Processing (78%)',
      chunkCount: 148,
      columnCount: 1,
      totalCharacters: 6420,
      createdAt: '',
    },
  ];

  const rows = liveDocs.length > 0 ? liveDocs : fallbackRows;
  const filteredRows = rows.filter(
    (d) =>
      d.name.toLowerCase().includes(filterText.toLowerCase()) ||
      d.checksum.toLowerCase().includes(filterText.toLowerCase())
  );

  const liveStorageMb = (
    rows.reduce((sum, r) => sum + (r.fileSizeBytes || 0), 0) /
    (1024 * 1024)
  ).toFixed(2);

  return (
    <div className="flex-1 bg-obsidian flex flex-col overflow-hidden select-none">
      {/* Corpus Alt Başlığı */}
      <div className="min-h-12 border-b border-panelBorder bg-panel px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono shrink-0">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
          <Database className="w-4 h-4 text-accent shrink-0" />
          <span className="text-textPrimary font-bold break-words">
            {t('corpus.corpus_management_chunk_coordinate')}
          </span>
          <span className="text-panelBorder hidden sm:inline">|</span>
          <span data-testid="corpus-total-storage" className="text-textMuted whitespace-nowrap">
            {t('corpus.total_storage')}{' '}{liveStorageMb} MB
          </span>
          <span className="text-panelBorder hidden xl:inline">|</span>
          <span className="text-zinc-400 hidden xl:inline whitespace-nowrap">
            {rows.length}{' '}{t('corpus.sources')}{liveDocs.length === 0 && ` ${t('corpus.sample')}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full lg:w-auto">
          <div className="flex items-center gap-1.5 bg-obsidian border border-panelBorder px-2.5 py-1 rounded-[2px] flex-1 sm:flex-initial min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder={t('corpus.filter_documents_or_hashes')}
              className="bg-transparent text-xs text-textPrimary placeholder-textMuted outline-none w-full"
            />
          </div>

          <label className="px-3 py-1 bg-accent text-obsidian font-mono font-bold text-xs rounded-[2px] hover:brightness-105 transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0">
            <Plus className="w-3.5 h-3.5" />
            <span>{isIngesting ? t('corpus.batch_parsing') : t('corpus.ingest_document')}</span>
            <input
              type="file"
              multiple
              accept=".pdf,.md,.txt"
              onChange={handleCorpusUpload}
              disabled={isIngesting}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Sənədlər Cədvəli + Coordinate Inspector */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
        {batchSummary && (
          <div className="border border-panelBorder bg-panel rounded-[2px] p-3 font-mono text-xs space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-panelBorder pb-2">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <span className="text-accent font-bold">{t('corpus.batch_ingestion_validation_report')}</span>
                <span className="text-zinc-400">
                  {t('corpus.total')}{' '}{batchSummary.totalFiles}{' '}{t('corpus.indexed')}{' '}{batchSummary.indexedCount}{' '}{t('corpus.dup')}{' '}
                  {batchSummary.duplicateCount}{' '}{t('corpus.ocr')}{' '}{batchSummary.ocrRequiredCount}{' '}{t('corpus.rejected')}{' '}
                  {batchSummary.rejectedCount}
                </span>
              </div>
              <button
                onClick={() => setBatchSummary(null)}
                className="text-zinc-500 hover:text-textPrimary shrink-0"
                aria-label={t('corpus.close_batch_summary')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-1">
              {batchSummary.results.map((item, idx) => (
                <div
                  key={`${item.fileName}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <span className="text-zinc-200 break-all">{item.fileName}</span>
                  <div className="flex items-center gap-3">
                    {item.errorMessage && (
                      <span className="text-red-400 text-[10px]">
                        [{item.errorCode}] {term(item.errorCode ?? '', 'error', item.errorMessage)}
                      </span>
                    )}
                    <span
                      className={`font-semibold ${
                        item.status === 'indexed'
                          ? 'text-status-pass'
                          : item.status === 'duplicate' || item.status === 'ocr_required'
                          ? 'text-amber-400'
                          : 'text-red-400'
                      }`}
                    >
                      {term(item.status)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {selected.length > 0 && (
          <div className="border border-panelBorder bg-panel rounded-[2px] px-3 py-2 flex flex-wrap items-center gap-2 font-mono text-xs">
            <span className="text-textSecondary mr-auto">{selected.length}{' '}{t('corpus.selected')}</span>
            {confirmingDelete ? (
              <>
                <span className="text-status-fail">{t('corpus.delete_the_files_and')}</span>
                <button
                  type="button"
                  data-testid="corpus-delete-confirm"
                  onClick={handleDeleteSelected}
                  disabled={isDeleting}
                  className="px-2 py-0.5 border border-status-fail text-status-fail rounded-[2px] hover:bg-status-fail/10"
                >
                  {isDeleting ? t('corpus.deleting') : `${t('corpus.delete')} ${selected.length}`}
                </button>
                <button
                  type="button"
                  data-testid="corpus-delete-cancel"
                  onClick={() => setConfirmingDelete(false)}
                  disabled={isDeleting}
                  className="px-2 py-0.5 border border-panelBorder text-textSecondary rounded-[2px] hover:text-textPrimary"
                >
                  {t('corpus.cancel')}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="corpus-search-selected"
                  onClick={() => onSearchDocuments?.(selected)}
                  className="px-2 py-0.5 border border-panelBorder text-textPrimary rounded-[2px] hover:border-zinc-500"
                >
                  {t('corpus.search_these')}
                </button>
                <button
                  type="button"
                  data-testid="corpus-delete-selected"
                  onClick={() => setConfirmingDelete(true)}
                  className="px-2 py-0.5 border border-panelBorder text-textSecondary rounded-[2px] hover:text-status-fail hover:border-status-fail"
                >
                  {t('corpus.delete')}
                </button>
              </>
            )}
          </div>
        )}
        {deleteError && (
          <div className="border border-status-fail/50 bg-panel px-3 py-2 text-xs font-mono text-status-fail rounded-[2px]">
            {deleteError}
          </div>
        )}
        <div className="border border-panelBorder bg-panel rounded-[2px] overflow-x-auto">
          <table className="w-full min-w-[780px] text-left font-mono text-xs">
            <thead className="bg-obsidian border-b border-panelBorder text-textMuted text-[11px]">
              <tr>
                <th className="py-3 pl-4 w-6 font-normal">
                  <input
                    type="checkbox"
                    aria-label={t('corpus.select_all_listed_documents')}
                    disabled={liveDocs.length === 0}
                    checked={filteredRows.length > 0 && filteredRows.every((d) => selected.includes(d.id))}
                    onChange={(e) => toggleSelected(filteredRows.map((d) => d.id), e.target.checked)}
                    className="w-3 h-3 accent-zinc-400 cursor-pointer"
                  />
                </th>
                <th className="py-3 px-4 font-normal">{t('corpus.document_name')}</th>
                <th className="py-3 px-4 font-normal">{t('corpus.pages')}</th>
                <th className="py-3 px-4 font-normal">{t('corpus.chunks_layout')}</th>
                <th className="py-3 px-4 font-normal">{t('corpus.char_offsets')}</th>
                <th className="py-3 px-4 font-normal">{t('corpus.index_size')}</th>
                <th className="py-3 px-4 font-normal">{t('corpus.status')}</th>
                <th className="py-3 px-4 font-normal text-right">{t('corpus.action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-panelBorder text-textPrimary">
              {filteredRows.map((doc) => (
                <tr
                  key={doc.id}
                  className="hover:bg-panelHover transition bg-panel/50"
                >
                  <td className="py-3.5 pl-4">
                    <input
                      type="checkbox"
                      data-testid={`corpus-select-${doc.id}`}
                      aria-label={`${t('corpus.select')} ${doc.name}`}
                      disabled={liveDocs.length === 0}
                      checked={selected.includes(doc.id)}
                      onChange={(e) => toggleSelected([doc.id], e.target.checked)}
                      className="w-3 h-3 accent-zinc-400 cursor-pointer"
                    />
                  </td>
                  <td className="py-3.5 px-4 font-semibold text-textPrimary flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>{doc.name}</span>
                  </td>
                  <td className="py-3.5 px-4 text-zinc-300">{doc.totalPages}</td>
                  <td className="py-3.5 px-4">
                    <span className="px-1.5 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] mr-1.5">
                      {doc.chunkCount}{' '}{t('corpus.chunks')}
                    </span>
                    <span className="text-[10px] text-zinc-400">
                      {doc.columnCount}{t('corpus.col_xy_cut')}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-textMuted">
                    {doc.totalCharacters > 0
                      ? `0..${doc.totalCharacters.toLocaleString()} ${t('corpus.chars')}`
                      : t('corpus.unmapped')}
                  </td>
                  <td className="py-3.5 px-4 text-zinc-300">
                    {(doc.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB
                  </td>
                  <td className="py-3.5 px-4">
                    <span
                      className={`font-semibold flex items-center gap-1 ${
                        doc.status.toLowerCase() === 'indexed'
                          ? 'text-status-pass'
                          : doc.status.toLowerCase() === 'ocr_required'
                          ? 'text-amber-400'
                          : 'text-zinc-400'
                      }`}
                    >
                      {doc.status.toLowerCase() === 'indexed' && (
                        <CheckCircle2 className="w-3 h-3 text-status-pass" />
                      )}
                      <span>
                        {doc.status.toLowerCase() === 'indexed'
                          ? t('corpus.indexed2')
                          : doc.status.toLowerCase() === 'ocr_required'
                          ? t('corpus.ocr_needed')
                          : doc.status}
                      </span>
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                    <button
                      onClick={() => handleInspectCoordinates(doc)}
                      className="px-2 py-0.5 bg-obsidian border border-panelBorder text-textMuted hover:text-textPrimary rounded-[1px] transition text-[10px]"
                    >
                      {t('corpus.inspect_bbox')}
                    </button>
                    {doc.name.endsWith('.pdf') && (
                      <button
                        onClick={() => handleReparse(doc.id, doc.name)}
                        disabled={isReparsing === doc.id}
                        className="px-2 py-0.5 bg-obsidian border border-panelBorder text-zinc-400 hover:text-accent rounded-[1px] transition text-[10px] inline-flex items-center gap-1"
                        title={t('corpus.re_extract_xy_cut')}
                      >
                        <RefreshCw
                          className={`w-2.5 h-2.5 ${
                            isReparsing === doc.id ? 'animate-spin' : ''
                          }`}
                        />
                        <span>{t('corpus.reparse')}</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Live Coordinate & Offset Inspector Drawer */}
        {(isInspecting || inspectedCache) && (
          <div className="border border-panelBorder bg-panel rounded-[2px] overflow-hidden font-mono text-xs">
            <div className="px-4 py-2.5 bg-obsidian border-b border-panelBorder flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
                <span className="text-accent font-semibold break-all">
                  {t('corpus.coordinate_offset_inspector')}{' '}{inspectedDocName}
                </span>
                {inspectedCache && (
                  <>
                    <span className="px-1.5 py-0.5 border border-panelBorder bg-panel text-[10px]">
                      {t('corpus.cache')}{' '}{inspectedCache.cacheHit ? t('corpus.hit') : t('corpus.miss')} (
                      {inspectedCache.lookupMs.toFixed(2)}ms)
                    </span>
                    <span className="px-1.5 py-0.5 border border-panelBorder bg-panel text-[10px]">
                      XY-CUT: {inspectedCache.columnCount} COL
                    </span>
                    <span className="px-1.5 py-0.5 border border-panelBorder bg-panel text-[10px]">
                      {t('corpus.chars_0')}{inspectedCache.totalCharacters}
                    </span>
                    <span className="px-1.5 py-0.5 border border-panelBorder bg-panel text-[10px]">
                      {t('corpus.spans')}{' '}
                      {inspectedCache.totalSpans ??
                        inspectedCache.chunks.reduce(
                          (acc, ch) =>
                            acc +
                            (ch.lineBboxes?.reduce(
                              (ls, lb) => ls + (lb.spans?.length ?? 0),
                              0
                            ) ?? 0),
                          0
                        )}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 border bg-panel text-[10px] ${
                        inspectedCache.boundsVerified !== false
                          ? 'border-status-pass/60 text-status-pass'
                          : 'border-amber-500 text-amber-400'
                      }`}
                    >
                      {inspectedCache.boundsVerified !== false
                        ? t('corpus.bounds_0_1_verified')
                        : t('corpus.bounds_clamp_warning')}
                    </span>
                    {inspectedCache.pageMetrics && inspectedCache.pageMetrics.length > 0 && (
                      <span
                        data-testid="inspector-geometry-badge"
                        className="px-1.5 py-0.5 border border-panelBorder bg-panel text-[10px] text-zinc-300"
                      >
                        {inspectedCache.pageMetrics.length === 1
                          ? `GEOM: ${Math.round(inspectedCache.pageMetrics[0].width)}×${Math.round(inspectedCache.pageMetrics[0].height)}pt ${term(inspectedCache.pageMetrics[0].orientation)}${inspectedCache.pageMetrics[0].rotation ? ` ${inspectedCache.pageMetrics[0].rotation}°` : ''}`
                          : `GEOM: ${inspectedCache.pageMetrics.length} ${t('corpus.pages')}`}
                      </span>
                    )}
                    {inspectedCache.blockTypeCounts &&
                      Object.entries(inspectedCache.blockTypeCounts)
                        .slice(0, 4)
                        .map(([bType, cnt]) => (
                          <span
                            key={bType}
                            className="px-1.5 py-0.5 border border-panelBorder bg-panel text-[10px] text-zinc-400"
                          >
                            {term(bType)}: {cnt}
                          </span>
                        ))}
                  </>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {inspectedCache && (inspectedAllMetrics.length > 1 || inspectedDocPages > 1) && (
                  <div
                    data-testid="inspector-page-filter"
                    className="flex items-center gap-1 mr-1"
                  >
                    <button
                      type="button"
                      data-testid="inspector-page-all"
                      onClick={() =>
                        handleInspectCoordinates(
                          { id: inspectedDocId, name: inspectedDocName, totalPages: inspectedDocPages },
                          null
                        )
                      }
                      className={`px-1.5 py-0.5 border text-[10px] rounded-[1px] ${
                        inspectedPageFilter === null
                          ? 'border-zinc-200 bg-zinc-200 text-obsidian font-semibold'
                          : 'border-panelBorder bg-panel text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {t('corpus.all')}
                    </button>
                    {(inspectedAllMetrics.length > 0
                      ? inspectedAllMetrics.slice(0, 8).map((m) => m.pageNumber)
                      : Array.from({ length: Math.min(8, inspectedDocPages) }, (_, idx) => idx + 1)
                    ).map((pNum) => (
                      <button
                        key={pNum}
                        type="button"
                        data-testid={`inspector-page-${pNum}`}
                        onClick={() =>
                          handleInspectCoordinates(
                            { id: inspectedDocId, name: inspectedDocName, totalPages: inspectedDocPages },
                            pNum
                          )
                        }
                        className={`px-1.5 py-0.5 border text-[10px] rounded-[1px] ${
                          inspectedPageFilter === pNum
                            ? 'border-zinc-200 bg-zinc-200 text-obsidian font-semibold'
                            : 'border-panelBorder bg-panel text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        P{pNum}
                      </button>
                    ))}
                  </div>
                )}
                {inspectedCache && (
                  <button
                    type="button"
                    data-testid="export-coords-json"
                    onClick={handleExportCoordinates}
                    className="px-2 py-0.5 border border-panelBorder hover:border-zinc-500 bg-panel text-zinc-200 font-mono text-[10px] rounded-[1px] inline-flex items-center gap-1 transition-colors"
                  >
                    {copiedCoords ? (
                      <>
                        <Check className="w-2.5 h-2.5 text-status-pass" />
                        <span className="text-status-pass">{t('corpus.exported_json')}</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-2.5 h-2.5" />
                        <span>{t('corpus.export_json')}</span>
                      </>
                    )}
                  </button>
                )}
                {inspectedCache && onInspectInWorkspace && (
                  <button
                    onClick={() =>
                      onInspectInWorkspace(
                        inspectedCache.documentId,
                        inspectedPageFilter ?? inspectedCache.chunks[0]?.pageNumber ?? 1
                      )
                    }
                    className="px-2 py-0.5 bg-accent text-obsidian font-semibold text-[10px] rounded-[1px] inline-flex items-center gap-1"
                  >
                    <span>{t('corpus.open_canvas')}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </button>
                )}
                <button
                  onClick={() => setInspectedCache(null)}
                  className="text-zinc-400 hover:text-textPrimary"
                  aria-label={t('corpus.close_inspector')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {isInspecting ? (
              <div className="p-6 text-zinc-400 text-center">
                {t('corpus.querying_imemorycache_coordinate_store')}
              </div>
            ) : inspectedCache && inspectedCache.chunks.length > 0 ? (
              <div className="max-h-72 overflow-y-auto divide-y divide-panelBorder">
                {inspectedCache.chunks.map((c) => (
                  <div
                    key={c.id}
                    className="px-4 py-2.5 flex flex-col gap-1 hover:bg-panelHover"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-textPrimary font-semibold">
                          {t('corpus.ord')}{c.readingOrder + 1}
                        </span>
                        <span>{t('corpus.page')}{' '}{c.pageNumber}</span>
                        <span>COL {c.columnIndex + 1}</span>
                        <span>{t('corpus.type')}{' '}{term(c.blockType)}</span>
                        <span className="text-accent">
                          {t('corpus.chars2')}{c.charStartIndex}..{c.charEndIndex}]
                        </span>
                      </div>
                      <span>
                        BBox({c.bbox.x.toFixed(3)}, {c.bbox.y.toFixed(3)},{' '}
                        {c.bbox.w.toFixed(3)}, {c.bbox.h.toFixed(3)}) •{' '}
                        {c.lineBboxes?.length ?? 0}{' '}{t('corpus.lines')}{' '}
                        {c.lineBboxes?.reduce((ls, lb) => ls + (lb.spans?.length ?? 0), 0) ?? 0}{' '}
                        {t('corpus.spans2')}
                      </span>
                    </div>
                    <p className="text-[11px] font-sans text-zinc-300 line-clamp-2">
                      {c.content}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-6 text-zinc-500 text-center">
                {t('corpus.no_spatial_chunks_cached')}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
