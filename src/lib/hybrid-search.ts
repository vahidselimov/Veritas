import type {
  DocumentChunkDto,
  HybridSearchResponseDto,
  SearchCandidateDto,
} from '@/types/document';
import { getCloudCorpusChunks } from '@/lib/cloud-store';

export const EMBEDDING_DIMENSIONS = 1536;
export const DEFAULT_RRF_K = 60;

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const TOKEN_REGEX = /[a-z0-9_]{2,}/g;
const LEXICAL_TOKEN_REGEX = /[a-z0-9]{2,}/g;

const textEncoder = new TextEncoder();

function computeFnv1a(input: string): number {
  const bytes = textEncoder.encode(input);
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash >>> 0;
}

function projectFeature(vec: Float32Array, feature: string, weight: number): void {
  const h1 = computeFnv1a(feature);
  const h2 = computeFnv1a(`${feature}#2`);

  const idx1 = h1 % EMBEDDING_DIMENSIONS;
  const idx2 = h2 % EMBEDDING_DIMENSIONS;
  const s1 = ((h1 >>> 31) & 1) === 0 ? 1.0 : -1.0;
  const s2 = ((h2 >>> 31) & 1) === 0 ? 1.0 : -1.0;

  vec[idx1] += s1 * weight;
  vec[idx2] += s2 * (weight * 0.75);
}

function normalizeL2(vec: Float32Array): void {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  if (sumSq <= 1e-12) {
    vec[0] = 1.0;
    return;
  }
  const invNorm = 1.0 / Math.sqrt(sumSq);
  for (let i = 0; i < vec.length; i++) {
    vec[i] *= invNorm;
  }
}

/**
 * Deterministic 1536d FNV-1a signed feature hashing synced bit-for-bit with .NET DeterministicEmbeddingService.
 */
export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Float32Array(EMBEDDING_DIMENSIONS);
  const safe = (text || '').trim().toLowerCase();
  if (!safe) {
    vec[0] = 1.0;
    return Array.from(vec);
  }

  const tokens = safe.match(TOKEN_REGEX) ?? [];
  if (tokens.length === 0) {
    projectFeature(vec, `raw:${safe}`, 1.0);
    normalizeL2(vec);
    return Array.from(vec);
  }

  let prev: string | null = null;
  for (const tok of tokens) {
    projectFeature(vec, `w:${tok}`, 2.0);
    if (prev !== null) {
      projectFeature(vec, `b:${prev}_${tok}`, 1.4);
    }
    if (tok.length >= 4) {
      const gramLimit = Math.min(tok.length - 2, 18);
      for (let i = 0; i < gramLimit; i++) {
        projectFeature(vec, `g:${tok.slice(i, i + 3)}`, 0.65);
      }
    }
    prev = tok;
  }

  normalizeL2(vec);
  return Array.from(vec);
}

export function cosineSimilarity(a: number[] | Float32Array, b: number[] | Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
  }
  return Math.max(0, Math.min(1, dot));
}

export function normalizeRrfWeights(rawDenseWeight: number): {
  denseWeight: number;
  sparseWeight: number;
} {
  const normalized = rawDenseWeight > 1.0 ? rawDenseWeight / 100.0 : rawDenseWeight;
  const denseWeight = Number(Math.max(0, Math.min(1, normalized)).toFixed(4));
  const sparseWeight = Number((1 - denseWeight).toFixed(4));
  return { denseWeight, sparseWeight };
}

export interface RankedCorpusItem {
  chunk: DocumentChunkDto;
  documentName: string;
  rank: number;
  score: number;
}

export function fuseRrfResults(
  denseResults: RankedCorpusItem[],
  sparseResults: RankedCorpusItem[],
  rawDenseWeight = 0.65,
  topK = 40,
  rrfK = DEFAULT_RRF_K
): SearchCandidateDto[] {
  const { denseWeight: wDense, sparseWeight: wSparse } = normalizeRrfWeights(rawDenseWeight);
  const effectiveK = Math.max(1, topK);

  const merged = new Map<string, SearchCandidateDto>();

  for (const d of denseResults) {
    let entry = merged.get(d.chunk.id);
    if (!entry) {
      entry = {
        chunk: d.chunk,
        documentName: d.documentName,
        denseScore: 0,
        sparseScore: 0,
        rrfScore: 0,
        denseRank: null,
        sparseRank: null,
      };
      merged.set(d.chunk.id, entry);
    }
    entry.denseScore = Number(d.score.toFixed(6));
    entry.denseRank = d.rank;
  }

  for (const s of sparseResults) {
    let entry = merged.get(s.chunk.id);
    if (!entry) {
      entry = {
        chunk: s.chunk,
        documentName: s.documentName,
        denseScore: 0,
        sparseScore: 0,
        rrfScore: 0,
        denseRank: null,
        sparseRank: null,
      };
      merged.set(s.chunk.id, entry);
    }
    entry.sparseScore = Number(s.score.toFixed(6));
    entry.sparseRank = s.rank;
  }

  for (const cand of merged.values()) {
    const denseTerm =
      cand.denseRank != null && wDense > 0 ? wDense / (rrfK + cand.denseRank) : 0;
    const sparseTerm =
      cand.sparseRank != null && wSparse > 0 ? wSparse / (rrfK + cand.sparseRank) : 0;
    cand.rrfScore = Number((denseTerm + sparseTerm).toFixed(8));
  }

  return Array.from(merged.values())
    .filter((c) => c.rrfScore > 0)
    .sort((a, b) => {
      if (b.rrfScore !== a.rrfScore) return b.rrfScore - a.rrfScore;
      const maxA = Math.max(a.denseScore, a.sparseScore);
      const maxB = Math.max(b.denseScore, b.sparseScore);
      if (maxB !== maxA) return maxB - maxA;
      if (a.chunk.pageNumber !== b.chunk.pageNumber) {
        return a.chunk.pageNumber - b.chunk.pageNumber;
      }
      return a.chunk.chunkIndex - b.chunk.chunkIndex;
    })
    .slice(0, effectiveK);
}

export function searchHybridInMemoryCorpus(
  corpus: Array<{ chunk: DocumentChunkDto; documentName: string }>,
  options: {
    query: string;
    embedding?: number[] | null;
    denseWeight?: number;
    topK?: number;
    documentId?: string | null;
    blockTypes?: string[] | null;
  }
): HybridSearchResponseDto {
  const startMs = performance.now();
  const safeQuery = (options.query || '').trim();
  const { denseWeight: wDense, sparseWeight: wSparse } = normalizeRrfWeights(
    options.denseWeight ?? 0.65
  );
  const boundedTopK = Math.max(1, Math.min(200, Math.round(options.topK ?? 40)));
  const poolSize = Math.max(40, Math.min(250, boundedTopK * 2));

  const blockFilter =
    options.blockTypes && options.blockTypes.length > 0
      ? new Set(options.blockTypes.map((b) => b.trim().toLowerCase()).filter(Boolean))
      : null;

  const eligible = corpus.filter(({ chunk }) => {
    if (options.documentId && chunk.documentId !== options.documentId) return false;
    if (blockFilter && !blockFilter.has((chunk.blockType || 'paragraph').toLowerCase())) {
      return false;
    }
    return true;
  });

  const queryVec =
    options.embedding && options.embedding.length === EMBEDDING_DIMENSIONS
      ? options.embedding
      : computeDeterministicEmbedding(safeQuery);

  let denseRanked: RankedCorpusItem[] = [];
  if (wDense > 0) {
    const scored = eligible.map(({ chunk, documentName }) => {
      const vec = computeDeterministicEmbedding(chunk.content);
      return {
        chunk,
        documentName,
        score: cosineSimilarity(queryVec, vec),
      };
    });
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.chunk.pageNumber - b.chunk.pageNumber ||
        a.chunk.chunkIndex - b.chunk.chunkIndex
    );
    denseRanked = scored.slice(0, poolSize).map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));
  }

  let sparseRanked: RankedCorpusItem[] = [];
  if (wSparse > 0 && safeQuery) {
    const queryTerms = Array.from(new Set(safeQuery.toLowerCase().match(LEXICAL_TOKEN_REGEX) ?? []));
    if (queryTerms.length > 0) {
      const tokenizedDocs = eligible.map((entry) => {
        const terms = entry.chunk.content.toLowerCase().match(LEXICAL_TOKEN_REGEX) ?? [];
        const tfMap = new Map<string, number>();
        for (const t of terms) {
          tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
        }
        return { ...entry, len: terms.length, tfMap };
      });

      const docCount = Math.max(1, tokenizedDocs.length);
      const avgDocLen =
        tokenizedDocs.reduce((sum, d) => sum + d.len, 0) / docCount || 1;
      const k1 = 1.2;
      const b = 0.75;

      const dfMap = new Map<string, number>();
      for (const term of queryTerms) {
        let df = 0;
        for (const d of tokenizedDocs) {
          if (d.tfMap.has(term)) df++;
        }
        dfMap.set(term, df);
      }

      const bm25Scored: Array<{ chunk: DocumentChunkDto; documentName: string; score: number }> = [];
      for (const d of tokenizedDocs) {
        let score = 0;
        let matchedTerms = 0;
        for (const term of queryTerms) {
          const tf = d.tfMap.get(term) ?? 0;
          if (tf <= 0) continue;
          matchedTerms++;
          const df = dfMap.get(term) ?? 0;
          const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
          const norm = tf + k1 * (1 - b + b * (d.len / avgDocLen));
          score += idf * ((tf * (k1 + 1)) / Math.max(1e-6, norm));
        }
        if (score > 0) {
          const coverageBoost = matchedTerms === queryTerms.length && queryTerms.length > 1 ? 1.25 : 1.0;
          bm25Scored.push({
            chunk: d.chunk,
            documentName: d.documentName,
            score: score * coverageBoost,
          });
        }
      }

      bm25Scored.sort(
        (a, b) =>
          b.score - a.score ||
          a.chunk.pageNumber - b.chunk.pageNumber ||
          a.chunk.chunkIndex - b.chunk.chunkIndex
      );
      sparseRanked = bm25Scored.slice(0, poolSize).map((item, idx) => ({
        ...item,
        rank: idx + 1,
      }));
    }
  }

  const candidates = fuseRrfResults(denseRanked, sparseRanked, wDense, boundedTopK, DEFAULT_RRF_K);
  const consideredIds = new Set<string>();
  for (const d of denseRanked) consideredIds.add(d.chunk.id);
  for (const s of sparseRanked) consideredIds.add(s.chunk.id);

  const lookupMs = Number((performance.now() - startMs).toFixed(3));
  return {
    query: safeQuery,
    effectiveDenseWeight: wDense,
    effectiveSparseWeight: wSparse,
    rrfK: DEFAULT_RRF_K,
    topK: boundedTopK,
    engine: 'node-cosine+bm25-rrf (deterministic-fnv1a-1536d)',
    lookupMs,
    totalCandidatesConsidered: consideredIds.size,
    candidates,
  };
}

export function searchCloudCorpusHybrid(options: {
  query: string;
  embedding?: number[] | null;
  denseWeight?: number;
  topK?: number;
  documentId?: string | null;
  blockTypes?: string[] | null;
}): HybridSearchResponseDto {
  return searchHybridInMemoryCorpus(getCloudCorpusChunks(), options);
}
