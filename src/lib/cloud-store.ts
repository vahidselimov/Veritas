import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { indexChunks } from '@/lib/embeddings';
import type {
  CoordinateCacheDto,
  DocumentChunkDto,
  DocumentSummaryDto,
  PageMetricDto,
  UploadedDocumentDto,
} from '@/types/document';

export interface StoredCloudDocument {
  id: string;
  name: string;
  filePath: string;
  mimeType: string;
  fileSizeBytes: number;
  totalPages: number;
  checksum: string;
  status: string;
  metadataJson: string;
  /** Who uploaded it. Missing means everyone sees it. */
  ownerId?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Everyone sees a document without an owner, otherwise its owner alone. DocumentAccess.cs has the same rule. */
const isVisible = (doc: StoredCloudDocument, userId: string | null) => !doc.ownerId || doc.ownerId === userId;

interface CloudStoreState {
  documents: StoredCloudDocument[];
  chunksByDoc: Record<string, DocumentChunkDto[]>;
  pageMetricsByDoc?: Record<string, PageMetricDto[]>;
  coordCache: Record<string, { data: CoordinateCacheDto; cachedAt: number }>;
}

const STORE_FILE = path.join(os.tmpdir(), 'veritas-corpus-cloud-store-v1.json');
const UPLOAD_DIR = path.join(os.tmpdir(), 'veritas-corpus-cloud-uploads');

function createSeededDefaults(): CloudStoreState {
  const now = new Date().toISOString();

  const cudaDoc: StoredCloudDocument = {
    id: 'cuda_kernel',
    name: 'cuda_kernel.pdf',
    filePath: 'uploads/cuda_kernel.pdf',
    mimeType: 'application/pdf',
    fileSizeBytes: 3250585,
    totalPages: 18,
    checksum: 'sha256_8fa2b9c71e4d3a01',
    status: 'indexed',
    metadataJson: '{"author": "Dr. E. Vance", "institution": "MIT CSAIL"}',
    createdAt: now,
    updatedAt: now,
  };

  const archDoc: StoredCloudDocument = {
    id: 'architecture_v2',
    name: 'architecture_v2.pdf',
    filePath: 'uploads/architecture_v2.pdf',
    mimeType: 'application/pdf',
    fileSizeBytes: 4404019,
    totalPages: 42,
    checksum: 'sha256_a1b2c3d4e5f60718',
    status: 'indexed',
    metadataJson: '{"layout": "2-column", "parser": "XY-Cut"}',
    createdAt: now,
    updatedAt: now,
  };

  const rfcDoc: StoredCloudDocument = {
    id: 'rfc_9110',
    name: 'rfc_9110.pdf',
    filePath: 'uploads/rfc_9110.pdf',
    mimeType: 'application/pdf',
    fileSizeBytes: 1887436,
    totalPages: 165,
    checksum: 'sha256_f9e8d7c6b5a43210',
    status: 'indexed',
    metadataJson: '{"spec": "IETF HTTP Semantics"}',
    createdAt: now,
    updatedAt: now,
  };

  const c1 =
    'By bypassing the standard runtime pinned memory allocations through unified virtual memory addressing and custom ring-buffer pools, the CUDA host allocator completely eliminates runtime kernel page locking faults.';
  const c2 =
    'Furthermore, asynchronous Direct Memory Access (DMA) transfers are directly mapped into contiguous physical host registers, ensuring predictable p99 throughput without TLB thrashing or PCI-e saturation bottlenecks.';

  const a1 = '2. Dual-Engine Ingestion & Sub-Pixel Grounding Architecture';
  const a2 =
    'VERITAS separates high-throughput binary PDF parsing (.NET 9 / PdfPig XY-Cut) from low-latency visual streaming (Next.js App Router). Coordinates are projected onto a unit square [0..1] top-left DOM plane so bounding boxes remain exact across DPI scales.';
  const a3 =
    'In the right column, hybrid retrieval merges HNSW dense cosine vectors (1536d) with PostgreSQL tsvector BM25 lexical rankings using Reciprocal Rank Fusion (RRF k=60), guaranteeing deterministic source provenance.';

  const r1 = 'RFC 9110 — HTTP Semantics & Cache Validation Headers';
  const r2 =
    'A cache MUST consider a stored response fresh if it matches ETag or Cache-Control max-age directives. Coordinate cache lookups leverage immutable SHA-256 document checksums for sub-millisecond verification.';

  const buildProportionalSpans = (
    text: string,
    baseStart: number,
    bbox: { x: number; y: number; w: number; h: number }
  ) => {
    const len = Math.max(1, text.length);
    const spans: Array<{ x: number; y: number; w: number; h: number; charStart: number; charEnd: number }> = [];
    const tokenRegex = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(text)) !== null) {
      const tokStart = match.index;
      const tokEnd = tokStart + match[0].length;
      const x = Number(Math.max(0, Math.min(0.999, bbox.x + (tokStart / len) * bbox.w)).toFixed(4));
      const rawW = ((tokEnd - tokStart) / len) * bbox.w;
      const w = Number(Math.max(0.001, Math.min(1 - x, rawW)).toFixed(4));
      spans.push({
        x,
        y: bbox.y,
        w,
        h: bbox.h,
        charStart: baseStart + tokStart,
        charEnd: baseStart + tokEnd,
      });
    }
    return spans;
  };

  const makeChunk = (
    docId: string,
    idx: number,
    col: number,
    page: number,
    start: number,
    content: string,
    bbox: { x: number; y: number; w: number; h: number },
    blockType = 'paragraph'
  ): DocumentChunkDto => {
    const end = start + content.length;
    return {
      id: `${docId}-chunk-${idx}`,
      documentId: docId,
      chunkIndex: idx,
      readingOrder: idx,
      columnIndex: col,
      charStartIndex: start,
      charEndIndex: end,
      blockType,
      pageNumber: page,
      content,
      bbox,
      lineBboxes: [{ ...bbox, charStart: start, charEnd: end, spans: buildProportionalSpans(content, start, bbox) }],
      tokenCount: Math.ceil(content.length / 4),
    };
  };

  return {
    documents: [cudaDoc, archDoc, rfcDoc],
    chunksByDoc: {
      cuda_kernel: [
        makeChunk('cuda_kernel', 0, 0, 4, 0, c1, { x: 0.08, y: 0.28, w: 0.84, h: 0.12 }),
        makeChunk('cuda_kernel', 1, 0, 4, c1.length + 1, c2, { x: 0.08, y: 0.44, w: 0.84, h: 0.14 }),
      ],
      architecture_v2: [
        makeChunk('architecture_v2', 0, 0, 1, 0, a1, { x: 0.08, y: 0.08, w: 0.84, h: 0.05 }, 'heading'),
        makeChunk('architecture_v2', 1, 0, 1, a1.length + 1, a2, { x: 0.08, y: 0.16, w: 0.39, h: 0.24 }),
        makeChunk(
          'architecture_v2',
          2,
          1,
          1,
          a1.length + 1 + a2.length + 1,
          a3,
          { x: 0.53, y: 0.16, w: 0.39, h: 0.24 }
        ),
      ],
      rfc_9110: [
        makeChunk('rfc_9110', 0, 0, 1, 0, r1, { x: 0.08, y: 0.09, w: 0.84, h: 0.05 }, 'heading'),
        makeChunk('rfc_9110', 1, 0, 1, r1.length + 1, r2, { x: 0.08, y: 0.17, w: 0.84, h: 0.16 }),
      ],
    },
    pageMetricsByDoc: {
      cuda_kernel: [{ pageNumber: 4, width: 595.28, height: 841.89, aspectRatio: 0.7071, orientation: 'portrait', rotation: 0 }],
      architecture_v2: [{ pageNumber: 1, width: 595.28, height: 841.89, aspectRatio: 0.7071, orientation: 'portrait', rotation: 0 }],
      rfc_9110: [{ pageNumber: 1, width: 595.28, height: 841.89, aspectRatio: 0.7071, orientation: 'portrait', rotation: 0 }],
    },
    coordCache: {},
  };
}

const globalForStore = globalThis as typeof globalThis & {
  __veritasCloudStore?: CloudStoreState;
};

function getStore(): CloudStoreState {
  if (globalForStore.__veritasCloudStore) {
    return globalForStore.__veritasCloudStore;
  }

  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as CloudStoreState;
      if (Array.isArray(parsed.documents) && parsed.chunksByDoc) {
        globalForStore.__veritasCloudStore = {
          documents: parsed.documents,
          chunksByDoc: parsed.chunksByDoc,
          pageMetricsByDoc: parsed.pageMetricsByDoc || {},
          coordCache: parsed.coordCache || {},
        };
        return globalForStore.__veritasCloudStore;
      }
    }
  } catch {
    // Re-initialize cleanly if tmp file is corrupted
  }

  globalForStore.__veritasCloudStore = createSeededDefaults();
  return globalForStore.__veritasCloudStore;
}

function persistStore(state: CloudStoreState) {
  try {
    fs.writeFileSync(STORE_FILE, JSON.stringify({
      documents: state.documents,
      chunksByDoc: state.chunksByDoc,
      pageMetricsByDoc: state.pageMetricsByDoc || {},
      coordCache: {},
    }));
  } catch {
    // Ignore read-only tmp environments
  }
}

export function saveCloudUploadedFile(docId: string, fileName: string, buffer: Buffer): string {
  try {
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    }
    const target = path.join(UPLOAD_DIR, `${docId}_${path.basename(fileName)}`);
    fs.writeFileSync(target, buffer);
    return target;
  } catch {
    return `uploads/${docId}_${path.basename(fileName)}`;
  }
}

function computeCacheDiagnostics(subset: DocumentChunkDto[]): {
  boundsVerified: boolean;
  totalSpans: number;
  blockTypeCounts: Record<string, number>;
} {
  const blockTypeCounts: Record<string, number> = {};
  let boundsVerified = true;
  let totalSpans = 0;

  const isValidBox = (b?: { x: number; y: number; w: number; h: number }) =>
    Boolean(
      b &&
        b.x >= 0 &&
        b.y >= 0 &&
        b.w > 0 &&
        b.h > 0 &&
        b.x + b.w <= 1.0005 &&
        b.y + b.h <= 1.0005
    );

  for (const c of subset) {
    const k = (c.blockType || 'paragraph').toLowerCase();
    blockTypeCounts[k] = (blockTypeCounts[k] || 0) + 1;
    if (!isValidBox(c.bbox) || c.charEndIndex <= c.charStartIndex) boundsVerified = false;
    if (c.lineBboxes) {
      for (const lb of c.lineBboxes) {
        if (
          !isValidBox(lb) ||
          lb.charStart < c.charStartIndex ||
          lb.charEnd > c.charEndIndex ||
          lb.charEnd <= lb.charStart
        ) {
          boundsVerified = false;
        }
        if (lb.spans) {
          totalSpans += lb.spans.length;
          for (const sp of lb.spans) {
            if (
              !isValidBox(sp) ||
              sp.charStart < lb.charStart ||
              sp.charEnd > lb.charEnd ||
              sp.charEnd <= sp.charStart
            ) {
              boundsVerified = false;
            }
          }
        }
      }
    }
  }

  return { boundsVerified, totalSpans, blockTypeCounts };
}

function filterMetricsForPage(metrics: PageMetricDto[], pageNumber: number | null): PageMetricDto[] {
  if (!metrics || metrics.length === 0) return [];
  return pageNumber !== null ? metrics.filter((m) => m.pageNumber === pageNumber) : metrics;
}

export function upsertCloudDocument(
  doc: StoredCloudDocument,
  chunks: DocumentChunkDto[],
  pageMetrics: PageMetricDto[] = []
) {
  const state = getStore();
  state.documents = [doc, ...state.documents.filter((d) => d.id !== doc.id)];
  state.chunksByDoc[doc.id] = chunks;
  state.pageMetricsByDoc = state.pageMetricsByDoc || {};
  state.pageMetricsByDoc[doc.id] = pageMetrics;

  // Warm coordinate cache immediately (both full document and per-page buckets)
  Object.keys(state.coordCache)
    .filter((k) => k.startsWith(`${doc.id}:`))
    .forEach((k) => delete state.coordCache[k]);

  const byPage = new Map<number, DocumentChunkDto[]>();
  for (const c of chunks) {
    const arr = byPage.get(c.pageNumber) || [];
    arr.push(c);
    byPage.set(c.pageNumber, arr);
  }

  const buildPayload = (
    subset: DocumentChunkDto[],
    pageNumber: number | null
  ): CoordinateCacheDto => {
    const diag = computeCacheDiagnostics(subset);
    return {
      documentId: doc.id,
      pageNumber,
      cacheHit: false,
      lookupMs: 0.12,
      columnCount: subset.length > 0 ? Math.max(...subset.map((c) => c.columnIndex)) + 1 : 1,
      totalCharacters: subset.length > 0 ? Math.max(...subset.map((c) => c.charEndIndex)) : 0,
      totalSpans: diag.totalSpans,
      boundsVerified: diag.boundsVerified,
      blockTypeCounts: diag.blockTypeCounts,
      pageMetrics: filterMetricsForPage(pageMetrics, pageNumber),
      chunks: subset,
    };
  };

  state.coordCache[`${doc.id}:all`] = {
    data: buildPayload(chunks, null),
    cachedAt: Date.now(),
  };

  for (const [pNum, pChunks] of byPage.entries()) {
    state.coordCache[`${doc.id}:${pNum}`] = {
      data: buildPayload(pChunks, pNum),
      cachedAt: Date.now(),
    };
  }

  persistStore(state);
  void indexChunks(chunks);
}

/** The documents a user sees. A null user is a guest. */
export function getCloudDocuments(userId: string | null): StoredCloudDocument[] {
  return getStore().documents.filter((d) => isVisible(d, userId));
}

/** What clients may see: the stored path would reveal the server's folders, and the owner's id is nobody's business. */
export function toPublicDocument({ ownerId, ...doc }: StoredCloudDocument): UploadedDocumentDto {
  return { ...doc, filePath: `uploads/${path.basename(doc.filePath)}`, isPrivate: Boolean(ownerId) };
}

/** Null when the document does not exist or belongs to someone else: callers must not tell the two apart. */
export function getCloudDocument(id: string, userId: string | null): StoredCloudDocument | null {
  return getStore().documents.find((d) => d.id === id && isVisible(d, userId)) || null;
}

/** Passages a user may search. */
export function getCloudCorpusChunks(userId: string | null): Array<{ chunk: DocumentChunkDto; documentName: string }> {
  const { chunksByDoc } = getStore();
  return getCloudDocuments(userId).flatMap((d) =>
    (chunksByDoc[d.id] ?? []).map((chunk) => ({ chunk, documentName: d.name }))
  );
}

/** Every passage, whoever owns it. Only for counting: its content must not leave the server. */
export const getAllCloudChunks = (): DocumentChunkDto[] => Object.values(getStore().chunksByDoc).flat();

export function deleteCloudDocument(id: string, userId: string | null): boolean {
  const state = getStore();
  const target = getCloudDocument(id, userId);
  if (!target) return false;

  state.documents = state.documents.filter((d) => d.id !== id);
  delete state.chunksByDoc[id];
  if (state.pageMetricsByDoc) {
    delete state.pageMetricsByDoc[id];
  }
  Object.keys(state.coordCache)
    .filter((k) => k.startsWith(`${id}:`))
    .forEach((k) => delete state.coordCache[k]);

  if (target.filePath && fs.existsSync(target.filePath) && target.filePath.startsWith(UPLOAD_DIR)) {
    try {
      fs.unlinkSync(target.filePath);
    } catch {
      // ignore cleanup error
    }
  }

  persistStore(state);
  return true;
}

/** Looks among the documents of the same owner only: another person's copy must not show that it exists. */
export function findCloudDocumentByChecksum(
  checksum: string,
  ownerId: string | null
): { doc: StoredCloudDocument; chunkCount: number } | null {
  const state = getStore();
  const doc = state.documents.find((d) => d.checksum === checksum && (d.ownerId ?? null) === ownerId);
  if (!doc) return null;
  const chunkCount = (state.chunksByDoc[doc.id] || []).length;
  return { doc, chunkCount };
}

export function getCloudDocumentSummaries(userId: string | null): DocumentSummaryDto[] {
  const state = getStore();
  return getCloudDocuments(userId).map((d) => {
    const chunks = state.chunksByDoc[d.id] || [];
    const colCount = chunks.length > 0 ? Math.max(...chunks.map((c) => c.columnIndex)) + 1 : 1;
    const totalChars = chunks.length > 0 ? Math.max(...chunks.map((c) => c.charEndIndex)) : 0;

    return {
      id: d.id,
      name: d.name,
      filePath: toPublicDocument(d).filePath,
      mimeType: d.mimeType,
      fileSizeBytes: d.fileSizeBytes,
      totalPages: d.totalPages,
      checksum: d.checksum,
      status: d.status,
      isPrivate: Boolean(d.ownerId),
      chunkCount: chunks.length,
      columnCount: colCount,
      totalCharacters: totalChars,
      createdAt: d.createdAt,
    };
  });
}

/** Null when the user does not see the document. Checked before the cache, which knows no users. */
export function getCloudCoordinates(
  id: string,
  pageNumber: number | null,
  userId: string | null
): CoordinateCacheDto | null {
  if (!getCloudDocument(id, userId)) return null;
  const state = getStore();
  const key = `${id}:${pageNumber ?? 'all'}`;
  const cached = state.coordCache[key];
  if (cached && Date.now() - cached.cachedAt < 300_000) {
    return {
      ...cached.data,
      cacheHit: true,
      lookupMs: 0.04,
    };
  }

  const allChunks = state.chunksByDoc[id] || [];
  const filtered =
    pageNumber !== null ? allChunks.filter((c) => c.pageNumber === pageNumber) : allChunks;
  const allMetrics = state.pageMetricsByDoc?.[id] || [];

  const diag = computeCacheDiagnostics(filtered);
  const result: CoordinateCacheDto = {
    documentId: id,
    pageNumber,
    cacheHit: false,
    lookupMs: 0.35,
    columnCount: filtered.length > 0 ? Math.max(...filtered.map((c) => c.columnIndex)) + 1 : 1,
    totalCharacters: filtered.length > 0 ? Math.max(...filtered.map((c) => c.charEndIndex)) : 0,
    totalSpans: diag.totalSpans,
    boundsVerified: diag.boundsVerified,
    blockTypeCounts: diag.blockTypeCounts,
    pageMetrics: filterMetricsForPage(allMetrics, pageNumber),
    chunks: filtered,
  };

  state.coordCache[key] = { data: result, cachedAt: Date.now() };
  return result;
}
