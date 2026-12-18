export interface BoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SpanBoundingBox extends BoundingBox {
  charStart: number;
  charEnd: number;
}

export interface LineBoundingBox extends BoundingBox {
  charStart: number;
  charEnd: number;
  spans?: SpanBoundingBox[];
}

export interface PageMetricDto {
  pageNumber: number;
  width: number;
  height: number;
  aspectRatio: number;
  orientation: 'portrait' | 'landscape';
  rotation: number;
}

export interface DocumentChunkDto {
  id: string;
  documentId: string;
  chunkIndex: number;
  readingOrder: number;
  columnIndex: number;
  charStartIndex: number;
  charEndIndex: number;
  blockType: string;
  pageNumber: number;
  content: string;
  bbox: BoundingBox;
  lineBboxes?: LineBoundingBox[];
  tokenCount: number;
}

export interface CoordinateCacheDto {
  documentId: string;
  pageNumber: number | null;
  cacheHit: boolean;
  lookupMs: number;
  columnCount: number;
  totalCharacters: number;
  totalSpans?: number;
  boundsVerified?: boolean;
  blockTypeCounts?: Record<string, number>;
  pageMetrics?: PageMetricDto[];
  chunks: DocumentChunkDto[];
}

export interface DocumentSummaryDto {
  id: string;
  name: string;
  filePath: string;
  mimeType: string;
  fileSizeBytes: number;
  totalPages: number;
  checksum: string;
  status: string;
  /** Only its owner sees it. */
  isPrivate: boolean;
  chunkCount: number;
  columnCount: number;
  totalCharacters: number;
  createdAt: string;
}

export interface UploadedDocumentDto {
  id: string;
  name: string;
  filePath: string;
  mimeType: string;
  fileSizeBytes: number;
  totalPages: number;
  checksum: string;
  status: string;
  /** Only its owner sees it. */
  isPrivate: boolean;
  metadataJson?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BatchIngestionItemResult {
  fileName: string;
  status: 'indexed' | 'duplicate' | 'ocr_required' | 'rejected';
  isDuplicate: boolean;
  chunkCount: number;
  totalPages: number;
  errorCode?: string | null;
  errorMessage?: string | null;
  document?: UploadedDocumentDto | null;
}

export interface BatchIngestionResponse {
  totalFiles: number;
  indexedCount: number;
  duplicateCount: number;
  ocrRequiredCount: number;
  rejectedCount: number;
  results: BatchIngestionItemResult[];
}

export interface SearchCandidateDto {
  chunk: DocumentChunkDto;
  documentName: string;
  denseScore: number;
  sparseScore: number;
  rrfScore: number;
  rerankScore?: number;
  finalScore?: number;
  matchedTerms?: string[];
  denseRank?: number | null;
  sparseRank?: number | null;
}

export interface HybridSearchResponseDto {
  query: string;
  effectiveDenseWeight: number;
  effectiveSparseWeight: number;
  rrfK: number;
  topK: number;
  engine: string;
  /** 'indexing' while passages wait for their vectors, 'unavailable' when the embedding model does not answer. */
  semanticStatus: 'ready' | 'indexing' | 'unavailable';
  reranked?: boolean;
  rerankerModel?: string;
  lookupMs: number;
  totalCandidatesConsidered: number;
  candidates: SearchCandidateDto[];
  /** Ids of the candidates an answer may cite, best first. */
  sourceChunkIds: string[];
}
