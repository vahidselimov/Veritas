'use client';

import { useT, useTerm } from '@/lib/i18n';
import React, { useState, useEffect, useRef } from 'react';
import { ExternalLink, Download, Check, X } from 'lucide-react';
import { newId, type Folder } from '@/lib/library';
import { documentHref } from '@/lib/routes';
import type { CoordinateCacheDto, DocumentSummaryDto, PageMetricDto } from '@/types/document';
import { BTN, BTN_INK, BTN_PAPER, BTN_PRIMARY, FIELD, H1, Modal, PAGE, titleFromName } from './ui';
import { UploadAudience, UploadButton, UploadReport, type Uploader } from './Upload';
import { goTo } from './useRoute';

interface CorpusViewProps {
  /** Null until the list has been read. */
  documents: DocumentSummaryDto[] | null;
  folders: Folder[];
  uploader: Uploader;
  signedIn: boolean | undefined;
  onPutFolder: (folder: Folder) => void;
  onRemoveFolder: (id: string) => void;
  onAskInDocuments: (docIds: string[]) => void;
  onDocumentsChanged: () => void;
  onDocumentsDeleted: (docIds: string[]) => void;
}

export const CorpusView: React.FC<CorpusViewProps> = ({
  documents,
  folders,
  uploader,
  signedIn,
  onPutFolder,
  onRemoveFolder,
  onAskInDocuments,
  onDocumentsChanged,
  onDocumentsDeleted,
}) => {
  const t = useT();
  const term = useTerm();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [filterText, setFilterText] = useState('');
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [folderDialog, setFolderDialog] = useState<'new' | 'choose' | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const [inspectedCache, setInspectedCache] = useState<CoordinateCacheDto | null>(null);
  const [inspectedDocName, setInspectedDocName] = useState<string>('');
  const [inspectedDocId, setInspectedDocId] = useState<string>('');
  const [inspectedDocPages, setInspectedDocPages] = useState<number>(1);
  const [inspectedPageFilter, setInspectedPageFilter] = useState<number | null>(null);
  const [inspectedAllMetrics, setInspectedAllMetrics] = useState<PageMetricDto[]>([]);
  const [isInspecting, setIsInspecting] = useState(false);
  const [isReparsing, setIsReparsing] = useState<string | null>(null);
  const [copiedCoords, setCopiedCoords] = useState(false);

  // The details open below the covers, which can be far from the one that was pressed
  useEffect(() => {
    if (inspectedDocId) inspectorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [inspectedDocId, inspectedCache]);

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
        onDocumentsChanged();
      }
    } finally {
      setIsReparsing(null);
    }
  };

  const selected = selectedIds.filter((id) => documents?.some((d) => d.id === id));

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
    setConfirmingDelete(false);
    setIsDeleting(false);
    if (deleted.length > 0) onDocumentsDeleted(deleted);
  };

  const openFolder = folders.find((f) => f.id === openFolderId) ?? null;
  const shown = (documents ?? []).filter(
    (d) => d.name.toLowerCase().includes(filterText.trim().toLowerCase()) && (!openFolder || openFolder.documentIds.includes(d.id))
  );
  const megabytes = ((documents ?? []).reduce((sum, d) => sum + (d.fileSizeBytes || 0), 0) / (1024 * 1024)).toFixed(2);
  const inOpenFolder = openFolder?.documentIds.filter((id) => documents?.some((d) => d.id === id)) ?? [];

  const createFolder = (name: string) => {
    const folder: Folder = { id: newId(), name, documentIds: selected };
    onPutFolder(folder);
    setFolderDialog(null);
    setSelectedIds([]);
    setOpenFolderId(folder.id);
  };

  const addToFolder = (folder: Folder) => {
    onPutFolder({ ...folder, documentIds: [...new Set([...folder.documentIds, ...selected])] });
    setFolderDialog(null);
    setSelectedIds([]);
    setOpenFolderId(folder.id);
  };

  const status = (doc: DocumentSummaryDto) => {
    const state = doc.status.toLowerCase();
    return state === 'indexed' ? t('library.ready') : state === 'ocr_required' ? t('library.needs_ocr') : doc.status;
  };

  return (
    <div className={`${PAGE} py-6 sm:py-8 flex flex-col gap-5`}>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
        <div>
          <h1 className={H1}>{t('nav.library')}</h1>
          {documents && (
            <p data-testid="library-totals" className="mt-2 text-[14px] text-textSecondary">
              {t('library.totals', { n: documents.length, mb: megabytes })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2.5 flex-[0_1_520px] max-w-full lg:justify-end">
          <input
            type="search"
            data-testid="library-search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            aria-label={t('library.search')}
            placeholder={t('library.search')}
            className={`${FIELD} !w-auto flex-[1_1_200px] min-w-0`}
          />
          <UploadButton uploader={uploader} className={`${BTN_PRIMARY} !min-h-[46px] lg:!min-h-[40px]`} />
          <UploadAudience signedIn={signedIn} />
        </div>
      </div>

      <UploadReport uploader={uploader} />
      {deleteError && (
        <p role="alert" className="border border-status-fail/60 px-4 py-3 text-red-300">
          {deleteError}
        </p>
      )}

      <div role="group" aria-label={t('library.folders')} className="flex flex-wrap gap-2.5">
        {[{ id: null, name: t('library.all') }, ...folders].map((folder) => {
          const active = folder.id === (openFolder?.id ?? null);
          return (
            <button
              key={folder.id ?? 'all'}
              type="button"
              data-testid={folder.id === null ? 'folder-all' : 'folder'}
              aria-pressed={active}
              onClick={() => setOpenFolderId(folder.id)}
              className={active ? BTN_PRIMARY : BTN}
            >
              {folder.name}
            </button>
          );
        })}
        <button type="button" data-testid="folder-new" onClick={() => setFolderDialog('new')} className={`${BTN} border-dashed !border-zinc-600 text-zinc-300`}>
          {t('library.new_folder')}
        </button>
      </div>

      {openFolder && (
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            data-testid="folder-ask"
            disabled={inOpenFolder.length === 0}
            onClick={() => onAskInDocuments(inOpenFolder)}
            className={BTN}
          >
            {t('library.ask_in_folder')}
          </button>
          {selected.some((id) => openFolder.documentIds.includes(id)) && (
            <button
              type="button"
              data-testid="folder-take-out"
              onClick={() => {
                onPutFolder({ ...openFolder, documentIds: openFolder.documentIds.filter((id) => !selected.includes(id)) });
                setSelectedIds([]);
              }}
              className={BTN}
            >
              {t('library.take_out')}
            </button>
          )}
          <button
            type="button"
            data-testid="folder-remove"
            onClick={() => {
              onRemoveFolder(openFolder.id);
              setOpenFolderId(null);
            }}
            className={`${BTN} text-zinc-300`}
          >
            {t('library.remove_folder')}
          </button>
          <span className="text-[14px] text-textSecondary">{t('library.remove_folder_note')}</span>
        </div>
      )}

      {selected.length > 0 && (
        <div
          data-testid="selection-bar"
          className="sticky top-3 z-10 bg-paper text-[#18181B] rounded-[2px] px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="font-medium">
            {confirmingDelete ? t('corpus.delete_the_files_and') : t('library.selected', { n: selected.length })}
          </span>
          <div className="flex flex-wrap gap-2.5">
            {confirmingDelete ? (
              <>
                <button type="button" data-testid="corpus-delete-cancel" onClick={() => setConfirmingDelete(false)} disabled={isDeleting} className={BTN_PAPER}>
                  {t('corpus.cancel')}
                </button>
                <button
                  type="button"
                  data-testid="corpus-delete-confirm"
                  onClick={handleDeleteSelected}
                  disabled={isDeleting}
                  className={`${BTN_PAPER} !bg-[#B42318] !border-[#B42318] !text-white font-medium`}
                >
                  {isDeleting ? t('corpus.deleting') : t('library.delete_n', { n: selected.length })}
                </button>
              </>
            ) : (
              <>
                <button type="button" data-testid="corpus-search-selected" onClick={() => onAskInDocuments(selected)} className={`${BTN_INK} font-medium`}>
                  {t('library.ask_in_these')}
                </button>
                <button type="button" data-testid="selection-add-to-folder" onClick={() => setFolderDialog(folders.length > 0 ? 'choose' : 'new')} className={BTN_PAPER}>
                  {t('library.add_to_folder')}
                </button>
                <button type="button" data-testid="corpus-delete-selected" onClick={() => setConfirmingDelete(true)} className={`${BTN_PAPER} !text-[#B42318]`}>
                  {t('corpus.delete')}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {documents && shown.length === 0 && (filterText || openFolder) && (
        <p className="text-textSecondary">{filterText ? t('library.no_match') : t('library.folder_empty')}</p>
      )}

      <ul className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-x-5 gap-y-6">
        {shown.map((doc) => {
          const checked = selected.includes(doc.id);
          const inFolders = folders.filter((f) => f.documentIds.includes(doc.id)).map((f) => f.name);
          return (
            <li key={doc.id} data-testid="document-card" className="min-w-0 flex flex-col">
              <a
                href={documentHref(doc.id)}
                aria-label={`${t('library.open')}: ${doc.name}${doc.isPrivate ? `, ${t('library.only_you')}` : ''}`}
                className={`h-[124px] p-3.5 flex flex-col justify-between overflow-hidden bg-paper hover:bg-white text-[#18181B] outline-offset-[3px] ${
                  checked ? 'outline outline-[3px] outline-textSecondary' : ''
                }`}
              >
                <span className="font-editorial text-[18px] leading-[1.15] font-medium break-words line-clamp-3">{titleFromName(doc.name)}</span>
                <span className="flex flex-wrap justify-between gap-x-3 text-[13px] text-[#5B5A55]">
                  <span>{t('library.pages', { n: doc.totalPages })}</span>
                  {doc.isPrivate && (
                    <span data-testid="document-private" className="font-medium text-[#18181B]">
                      {t('library.only_you')}
                    </span>
                  )}
                </span>
              </a>
              <div className="pt-2.5 flex items-start gap-2.5">
                <input
                  type="checkbox"
                  data-testid={`corpus-select-${doc.id}`}
                  aria-label={`${t('corpus.select')} ${doc.name}`}
                  checked={checked}
                  onChange={(e) => toggleSelected([doc.id], e.target.checked)}
                  className="w-[18px] h-[18px] shrink-0 accent-zinc-200 cursor-pointer"
                />
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-[1.35] break-words">{doc.name}</p>
                  <p className="text-[14px] text-textSecondary break-words">{[...inFolders, status(doc)].join(', ')}</p>
                  <button
                    type="button"
                    data-testid={`document-details-${doc.id}`}
                    onClick={() => handleInspectCoordinates(doc)}
                    className="min-h-[36px] text-[13px] text-textSecondary underline underline-offset-4 hover:text-textPrimary"
                  >
                    {t('library.details')}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
        {documents && !filterText && !openFolder && (
          <li
            data-testid="drop-zone"
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (!uploader.busy) void uploader.upload([...e.dataTransfer.files]);
            }}
            className={`min-h-[124px] p-4 flex flex-col items-center justify-center gap-1.5 text-center border border-dashed rounded-[2px] ${
              isDragging ? 'border-textPrimary bg-panelHover' : 'border-zinc-600'
            }`}
          >
            <span className="text-[16px] font-medium">{t('library.drop_here')}</span>
            <span className="text-[14px] text-textSecondary">{t('library.file_types')}</span>
          </li>
        )}
      </ul>

        {(isInspecting || inspectedCache) && (
          <div ref={inspectorRef} data-testid="inspector" className="border border-[#333338] bg-panel rounded-[2px] overflow-hidden text-[13px] scroll-mt-4">
            <div className="px-4 py-2.5 bg-obsidian border-b border-panelBorder flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
                <span className="font-semibold break-all">
                  {t('corpus.coordinate_offset_inspector')}{' '}{inspectedDocName}
                </span>
                {inspectedCache && (
                  <>
                    <span className="px-2.5 py-1 border border-panelBorder bg-panel text-[13px]">
                      {t('corpus.cache')}{' '}{inspectedCache.cacheHit ? t('corpus.hit') : t('corpus.miss')} (
                      {inspectedCache.lookupMs.toFixed(2)}ms)
                    </span>
                    <span className="px-2.5 py-1 border border-panelBorder bg-panel text-[13px]">
                      XY-CUT: {inspectedCache.columnCount} COL
                    </span>
                    <span className="px-2.5 py-1 border border-panelBorder bg-panel text-[13px]">
                      {t('corpus.chars_0')}{inspectedCache.totalCharacters}
                    </span>
                    <span className="px-2.5 py-1 border border-panelBorder bg-panel text-[13px]">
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
                      className={`px-2.5 py-1 border bg-panel text-[13px] ${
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
                        className="px-2.5 py-1 border border-panelBorder bg-panel text-[13px] text-zinc-300"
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
                            className="px-2.5 py-1 border border-panelBorder bg-panel text-[13px] text-zinc-400"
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
                      className={`px-2.5 py-1 border text-[13px] rounded-[1px] ${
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
                        className={`px-2.5 py-1 border text-[13px] rounded-[1px] ${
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
                {inspectedDocName.endsWith('.pdf') && (
                  <button
                    type="button"
                    onClick={() => handleReparse(inspectedDocId, inspectedDocName)}
                    disabled={isReparsing !== null}
                    title={t('corpus.re_extract_xy_cut')}
                    className="min-h-[36px] lg:min-h-[32px] px-3 border border-panelBorder hover:border-zinc-500 rounded-[2px] text-[13px] disabled:opacity-50"
                  >
                    {isReparsing ? t('corpus.reparsing') : t('corpus.reparse')}
                  </button>
                )}
                {inspectedCache && (
                  <button
                    type="button"
                    data-testid="export-coords-json"
                    onClick={handleExportCoordinates}
                    className="min-h-[36px] lg:min-h-[32px] px-3 border border-panelBorder hover:border-zinc-500 bg-panel text-zinc-200 font-mono text-[13px] rounded-[1px] inline-flex items-center gap-1 transition-colors"
                  >
                    {copiedCoords ? (
                      <>
                        <Check className="w-4 h-4 text-status-pass" />
                        <span className="text-status-pass">{t('corpus.exported_json')}</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        <span>{t('corpus.export_json')}</span>
                      </>
                    )}
                  </button>
                )}
                {inspectedCache && (
                  <button
                    onClick={() =>
                      goTo(documentHref(inspectedCache.documentId, inspectedPageFilter ?? inspectedCache.chunks[0]?.pageNumber ?? 1))
                    }
                    className="min-h-[36px] lg:min-h-[32px] px-3 bg-textPrimary text-obsidian font-semibold text-[13px] rounded-[1px] inline-flex items-center gap-1"
                  >
                    <span>{t('corpus.open_canvas')}</span>
                    <ExternalLink className="w-4 h-4" />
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
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-zinc-400">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-textPrimary font-semibold">
                          {t('corpus.ord')}{c.readingOrder + 1}
                        </span>
                        <span>{t('corpus.page')}{' '}{c.pageNumber}</span>
                        <span>COL {c.columnIndex + 1}</span>
                        <span>{t('corpus.type')}{' '}{term(c.blockType)}</span>
                        <span className="text-textSecondary">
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
                    <p className="text-[14px] font-sans text-zinc-300 line-clamp-2">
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

      {folderDialog && (
        <FolderDialog
          folders={folderDialog === 'choose' ? folders : []}
          onChoose={addToFolder}
          onCreate={createFolder}
          onClose={() => setFolderDialog(null)}
        />
      )}
    </div>
  );
};

interface FolderDialogProps {
  folders: Folder[];
  onChoose: (folder: Folder) => void;
  onCreate: (name: string) => void;
  onClose: () => void;
}

const FolderDialog: React.FC<FolderDialogProps> = ({ folders, onChoose, onCreate, onClose }) => {
  const t = useT();
  const [name, setName] = useState('');
  return (
    <Modal title={t(folders.length > 0 ? 'library.add_to_folder' : 'library.new_folder')} testId="folder-dialog" onClose={onClose}>
      {folders.length > 0 && (
        <div className="max-h-[40dvh] overflow-y-auto flex flex-wrap gap-2.5">
          {folders.map((folder) => (
            <button key={folder.id} type="button" onClick={() => onChoose(folder)} className={BTN}>
              {folder.name}
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onCreate(name.trim());
        }}
        className="flex flex-wrap gap-2.5"
      >
        <input
          type="text"
          data-testid="folder-name"
          autoFocus={folders.length === 0}
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={t('library.folder_name')}
          placeholder={t('library.folder_name')}
          className={`${FIELD} !w-auto flex-[1_1_200px] min-w-0 bg-obsidian`}
        />
        <button type="submit" data-testid="folder-create" disabled={!name.trim()} className={`${BTN_PRIMARY} !min-h-[46px] lg:!min-h-[40px]`}>
          {t('library.create')}
        </button>
      </form>
    </Modal>
  );
};
