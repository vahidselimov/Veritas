import type {
  DocumentChunkDto,
  HybridSearchResponseDto,
  SearchCandidateDto,
} from '@/types/document';
import { getCloudCorpusChunks } from '@/lib/cloud-store';
import { EMBEDDING_DIMENSIONS, semanticVectorsFor, type SemanticVectors } from '@/lib/embeddings';

/** Name of the built-in vectors. Synced with .NET DeterministicEmbeddingService.ModelName. */
export const HASHED_MODEL = 'deterministic-fnv1a-1536d';
export const DEFAULT_RRF_K = 60;
export const DEFAULT_SOURCE_LIMIT = 5;
export const MAX_SOURCE_LIMIT = 10;

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const TOKEN_REGEX = /[a-z0-9_]{2,}/g;
const LEXICAL_TOKEN_REGEX = /[a-z0-9]{2,}/g;

/** Question words and fillers that carry no topic. Synced with .NET RrfFusionEngine.StopWords. */
const STOP_WORDS = new Set(
  'an and are as at be by can do does for from how if in is it its of on or that the their this to was what when where which who why will with you your'.split(
    ' '
  )
);

/** Distinct query terms without stop words; a query made only of stop words keeps them all. */
function extractQueryTerms(query: string): string[] {
  const terms = Array.from(new Set(query.toLowerCase().match(LEXICAL_TOKEN_REGEX) ?? []));
  const content = terms.filter((t) => !STOP_WORDS.has(t));
  return content.length > 0 ? content : terms;
}

/** The square of the share of question words found in the passage. Synced with .NET RrfFusionEngine.LexicalTrust. */
const lexicalTrust = (matched: number, queryTerms: number) => (queryTerms === 0 ? 0 : (matched / queryTerms) ** 2);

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

interface ChunkFeatures {
  content: string;
  termCounts: Map<string, number>;
  length: number;
}

/** Word counts and built-in vector of each chunk, kept as long as the chunk itself: they depend only on its text. */
const featuresByChunk = new WeakMap<DocumentChunkDto, ChunkFeatures>();
const hashedByChunk = new WeakMap<DocumentChunkDto, { content: string; vector: Float32Array }>();

function hashedVectorOf(chunk: DocumentChunkDto): Float32Array {
  const known = hashedByChunk.get(chunk);
  if (known?.content === chunk.content) return known.vector;
  const vector = Float32Array.from(computeDeterministicEmbedding(chunk.content));
  hashedByChunk.set(chunk, { content: chunk.content, vector });
  return vector;
}

function featuresOf(chunk: DocumentChunkDto): ChunkFeatures {
  const known = featuresByChunk.get(chunk);
  if (known?.content === chunk.content) return known;
  const terms = chunk.content.toLowerCase().match(LEXICAL_TOKEN_REGEX) ?? [];
  const termCounts = new Map<string, number>();
  for (const term of terms) termCounts.set(term, (termCounts.get(term) ?? 0) + 1);
  const features = {
    content: chunk.content,
    termCounts,
    length: terms.length,
  };
  featuresByChunk.set(chunk, features);
  return features;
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
  rrfK = DEFAULT_RRF_K,
  trustInWords: (chunk: DocumentChunkDto) => number = () => 1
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
      cand.sparseRank != null && wSparse > 0
        ? (wSparse * trustInWords(cand.chunk)) / (rrfK + cand.sparseRank)
        : 0;
    cand.rrfScore = Number((denseTerm + sparseTerm).toFixed(8));
    cand.finalScore = cand.rrfScore;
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

/**
 * Deterministic second-stage reranker synced with .NET RrfFusionEngine.ApplySecondStageRerank.
 */
export function applySecondStageRerank(
  candidates: SearchCandidateDto[],
  query: string,
  enableRerank = true,
  weighWords = false
): SearchCandidateDto[] {
  if (candidates.length === 0) return candidates;

  const safeLower = (query || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const queryTerms = extractQueryTerms(safeLower);

  let maxRrf = 0;
  for (const c of candidates) {
    if (c.rrfScore > maxRrf) maxRrf = c.rrfScore;
  }
  if (maxRrf <= 0) maxRrf = 1.0;

  for (const cand of candidates) {
    const contentLower = (cand.chunk.content || '').toLowerCase().replace(/\s+/g, ' ');
    const docTokens = contentLower.match(LEXICAL_TOKEN_REGEX) ?? [];
    const docSet = new Set(docTokens);

    const matched = queryTerms.filter((t) => docSet.has(t));
    cand.matchedTerms = matched;

    const coverageScore =
      queryTerms.length > 0 ? 0.25 * (matched.length / queryTerms.length) : 0;

    let phraseScore = 0;
    if (queryTerms.length > 1 && safeLower) {
      if (contentLower.includes(safeLower)) {
        phraseScore = 0.35;
      } else {
        // Pairs come from the original wording, so "rate of change" still counts.
        const words = safeLower.match(LEXICAL_TOKEN_REGEX) ?? [];
        const bigrams = Array.from(
          new Set(
            words
              .slice(1)
              .flatMap((word, i) => (STOP_WORDS.has(words[i]) && STOP_WORDS.has(word) ? [] : [`${words[i]} ${word}`]))
          )
        );
        if (bigrams.length > 0) {
          phraseScore = 0.25 * (bigrams.filter((b) => contentLower.includes(b)).length / bigrams.length);
        }
      }
    } else if (matched.length === 1) {
      phraseScore = 0.15;
    }

    let proximityScore = 0;
    if (matched.length >= 2) {
      const matchedSet = new Set(matched);
      const positions = new Map<string, number>();
      let minSpan = Number.POSITIVE_INFINITY;
      for (let idx = 0; idx < docTokens.length; idx++) {
        const tok = docTokens[idx];
        if (!matchedSet.has(tok)) continue;
        positions.set(tok, idx);
        if (positions.size === matchedSet.size) {
          let minPos = idx;
          for (const p of positions.values()) {
            if (p < minPos) minPos = p;
          }
          const span = idx - minPos + 1;
          if (span < minSpan) minSpan = span;
        }
      }
      if (Number.isFinite(minSpan)) {
        const extraGap = Math.max(0, minSpan - matched.length);
        proximityScore = 0.3 / (1.0 + extraGap * 0.2);
      }
    } else if (matched.length === 1) {
      proximityScore = 0.1;
    }

    const blockType = (cand.chunk.blockType || 'paragraph').trim().toLowerCase();
    // Next to vectors that carry meaning, a bonus for headings only pushes the passage that answers behind its title.
    const structuralPrior =
      weighWords && blockType !== 'header_footer'
        ? 0.06
        : blockType === 'heading'
        ? 0.1
        : blockType === 'equation' ||
          blockType === 'table' ||
          blockType === 'code' ||
          blockType === 'caption'
        ? 0.09
        : blockType === 'header_footer'
        ? 0.0
        : 0.06;

    const trust = weighWords ? lexicalTrust(matched.length, queryTerms.length) : 1;
    const rawRerank = Math.max(
      0,
      Math.min(1, trust * (coverageScore + phraseScore + proximityScore) + structuralPrior)
    );
    cand.rerankScore = Number(rawRerank.toFixed(6));

    const normalizedRrf = cand.rrfScore / maxRrf;
    cand.finalScore = enableRerank
      ? Number((0.6 * normalizedRrf + 0.4 * cand.rerankScore).toFixed(6))
      : Number(normalizedRrf.toFixed(6));
  }

  if (!enableRerank) {
    return candidates;
  }

  return [...candidates].sort((a, b) => {
    const finDiff = (b.finalScore ?? 0) - (a.finalScore ?? 0);
    if (finDiff !== 0) return finDiff;
    if (b.rrfScore !== a.rrfScore) return b.rrfScore - a.rrfScore;
    if (a.chunk.pageNumber !== b.chunk.pageNumber) {
      return a.chunk.pageNumber - b.chunk.pageNumber;
    }
    return a.chunk.chunkIndex - b.chunk.chunkIndex;
  });
}

/**
 * Reranks the whole fused pool and only then cuts to topK. With vectors that carry meaning, shared words count only
 * as far as the passage holds the words of the question: one common word must not outvote the meaning.
 * Synced with .NET RrfFusionEngine.RankCandidates.
 */
export function rankCandidates(
  denseResults: RankedCorpusItem[],
  sparseResults: RankedCorpusItem[],
  query: string,
  options: {
    denseWeight?: number;
    topK?: number;
    rrfK?: number;
    enableRerank?: boolean;
    semanticVectors?: boolean;
  } = {}
): SearchCandidateDto[] {
  const denseWeight = options.denseWeight ?? 0.65;
  // Without vector results, as with a weight of zero, words are all there is.
  const weighWords =
    options.semanticVectors === true && denseResults.length > 0 && normalizeRrfWeights(denseWeight).denseWeight > 0;
  const queryTerms = extractQueryTerms(query);
  const pool = fuseRrfResults(
    denseResults,
    sparseResults,
    denseWeight,
    denseResults.length + sparseResults.length,
    options.rrfK ?? DEFAULT_RRF_K,
    weighWords
      ? (chunk) => {
          const { termCounts } = featuresOf(chunk);
          return lexicalTrust(queryTerms.filter((t) => termCounts.has(t)).length, queryTerms.length);
        }
      : undefined
  );
  return applySecondStageRerank(pool, query, options.enableRerank !== false, weighWords).slice(
    0,
    Math.max(1, options.topK ?? 40)
  );
}

/**
 * Picks the passages an answer may cite: best ranked first, without page furniture or repeated text.
 * Synced with .NET RrfFusionEngine.SelectFinalSources.
 */
export function selectFinalSources(
  ranked: SearchCandidateDto[],
  limit: number | null = DEFAULT_SOURCE_LIMIT
): SearchCandidateDto[] {
  const seen = new Set<string>();
  return ranked
    .filter(({ chunk }) => {
      if ((chunk.blockType || '').trim().toLowerCase() === 'header_footer') return false;
      const key = (chunk.content || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(
      0,
      Number.isFinite(limit) && limit !== null
        ? Math.max(1, Math.min(MAX_SOURCE_LIMIT, Math.round(limit)))
        : DEFAULT_SOURCE_LIMIT
    );
}

export function searchHybridInMemoryCorpus(
  corpus: Array<{ chunk: DocumentChunkDto; documentName: string }>,
  options: {
    query: string;
    embedding?: number[] | null;
    denseWeight?: number;
    topK?: number;
    documentId?: string | null;
    documentIds?: string[] | null;
    blockTypes?: string[] | null;
    enableRerank?: boolean;
    rrfK?: number;
    sourceLimit?: number;
  },
  semantic: SemanticVectors | null = null
): HybridSearchResponseDto {
  const startMs = performance.now();
  const safeQuery = (options.query || '').trim();
  const asked = normalizeRrfWeights(options.denseWeight ?? 0.65);
  // When the model does not answer, this search uses words alone.
  const modelMissing = asked.denseWeight > 0 && semantic !== null && semantic.query === null;
  const { denseWeight: wDense, sparseWeight: wSparse } = modelMissing ? normalizeRrfWeights(0) : asked;
  const boundedTopK = Math.max(1, Math.min(200, Math.round(options.topK ?? 40)));
  const boundedRrfK = Math.max(10, Math.min(200, Math.round(options.rrfK ?? DEFAULT_RRF_K)));
  const enableRerank = options.enableRerank !== false;
  const poolSize = Math.max(40, Math.min(250, boundedTopK * 2));

  const blockFilter =
    options.blockTypes && options.blockTypes.length > 0
      ? new Set(options.blockTypes.map((b) => b.trim().toLowerCase()).filter(Boolean))
      : null;

  // A chosen set of documents wins over the single-document scope.
  const chosen = options.documentIds?.length ? options.documentIds : options.documentId ? [options.documentId] : null;
  const documentFilter = chosen ? new Set(chosen) : null;

  const eligible = corpus.filter(({ chunk }) => {
    if (documentFilter && !documentFilter.has(chunk.documentId)) return false;
    if (blockFilter && !blockFilter.has((chunk.blockType || 'paragraph').toLowerCase())) {
      return false;
    }
    return true;
  });

  let denseRanked: RankedCorpusItem[] = [];
  if (wDense > 0) {
    const queryVec =
      options.embedding && options.embedding.length === EMBEDDING_DIMENSIONS
        ? options.embedding
        : semantic?.query
        ? Array.from(semantic.query)
        : computeDeterministicEmbedding(safeQuery);
    // Most questions leave many of the 1536 dimensions empty, and those add nothing to the product.
    const filled = queryVec.flatMap((value, i) => (value === 0 ? [] : [i]));
    const queryValues = filled.map((i) => queryVec[i]);
    const scored = eligible.flatMap(({ chunk, documentName }) => {
      const vector = semantic ? semantic.ofChunk(chunk) : hashedVectorOf(chunk);
      if (!vector) return [];
      let dot = 0;
      for (let i = 0; i < filled.length; i++) dot += queryValues[i] * vector[filled[i]];
      return [{ chunk, documentName, score: Math.max(0, Math.min(1, dot)) }];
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
    const queryTerms = extractQueryTerms(safeQuery);
    if (queryTerms.length > 0) {
      const tokenizedDocs = eligible.map(({ chunk, documentName }) => {
        const { length, termCounts } = featuresOf(chunk);
        return { chunk, documentName, len: length, tfMap: termCounts };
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

  const candidates = rankCandidates(denseRanked, sparseRanked, safeQuery, {
    denseWeight: wDense,
    topK: boundedTopK,
    rrfK: boundedRrfK,
    enableRerank,
    semanticVectors: semantic !== null,
  });
  const sources = selectFinalSources(candidates, options.sourceLimit);
  const consideredIds = new Set<string>();
  for (const d of denseRanked) consideredIds.add(d.chunk.id);
  for (const s of sparseRanked) consideredIds.add(s.chunk.id);

  const lookupMs = Number((performance.now() - startMs).toFixed(3));
  return {
    query: safeQuery,
    effectiveDenseWeight: wDense,
    effectiveSparseWeight: wSparse,
    rrfK: boundedRrfK,
    topK: boundedTopK,
    engine: `node-cosine+bm25-rrf (${semantic?.model ?? HASHED_MODEL})`,
    semanticStatus: modelMissing ? 'unavailable' : semantic?.pending ? 'indexing' : 'ready',
    reranked: enableRerank,
    rerankerModel: enableRerank ? 'veritas-cross-proximity-v1' : 'disabled',
    lookupMs,
    totalCandidatesConsidered: consideredIds.size,
    candidates,
    sourceChunkIds: sources.map((s) => s.chunk.id),
  };
}

export async function searchCloudCorpusHybrid(options: {
  query: string;
  embedding?: number[] | null;
  denseWeight?: number;
  topK?: number;
  documentId?: string | null;
  documentIds?: string[] | null;
  blockTypes?: string[] | null;
  enableRerank?: boolean;
  rrfK?: number;
  sourceLimit?: number;
}, userId: string | null): Promise<HybridSearchResponseDto> {
  const startMs = performance.now();
  // Filtered first, so neither the ranking nor the word statistics know of other people's passages
  const corpus = getCloudCorpusChunks(userId);
  const usesVectors = normalizeRrfWeights(options.denseWeight ?? 0.65).denseWeight > 0;
  const semantic = await semanticVectorsFor(
    usesVectors ? (options.query || '').trim() : null,
    corpus.map((c) => c.chunk)
  );
  const result = searchHybridInMemoryCorpus(corpus, options, semantic);
  return { ...result, lookupMs: Number((performance.now() - startMs).toFixed(3)) };
}
