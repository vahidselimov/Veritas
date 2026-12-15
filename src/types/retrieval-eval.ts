export interface RetrievalScores {
  recallAt5: number;
  mrrAt10: number;
  hitAt1: number;
}

export interface RetrievalEvalCase {
  id: string;
  kind: 'keyword' | 'paraphrase';
  question: string;
  expectedTitle: string;
  expectedText: string;
  page: number | null;
  /** Rank of the correct passage, or null when it was not retrieved. */
  rank: number | null;
  /** True when the correct passage is one of the final cited sources. */
  inSources: boolean;
  denseScore: number | null;
  denseRank: number | null;
  sparseScore: number | null;
  sparseRank: number | null;
  rrfScore: number | null;
  rerankScore: number | null;
  matchedTerms: string[];
}

export interface RetrievalEvalEngine {
  id: 'dotnet' | 'node';
  label: string;
  scores: Record<'hybridRerank' | 'hybrid' | 'denseOnly' | 'sparseOnly', RetrievalScores>;
  byKind: Record<'keyword' | 'paraphrase', RetrievalScores>;
  /** Questions in Azerbaijani and Russian about the same English passages; not part of the scores above. */
  crossLanguage: Record<'az' | 'ru', RetrievalScores>;
  latency: {
    samples: number;
    p50: number;
    p95: number;
    p99: number;
    histogram: Array<{ fromMs: number; toMs: number; count: number }>;
  };
  cases: RetrievalEvalCase[];
}

export interface RetrievalEvalReport {
  generatedAt: string;
  dataset: string;
  passages: number;
  questions: number;
  chunks: number;
  embeddingModel: string;
  crossLanguageQuestions: number;
  denseWeight: number;
  topK: number;
  sourceLimit: number;
  rrfK: number;
  engines: RetrievalEvalEngine[];
}
