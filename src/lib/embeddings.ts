import type { DocumentChunkDto } from '@/types/document';
import type { EmbeddingState } from '@/types/system';

/** The size of the database column. */
export const EMBEDDING_DIMENSIONS = 1536;

/** Same limit in .NET RemoteEmbeddingService. */
const MAX_CHARACTERS = 6000;
const BATCH_SIZE = 16;
const QUERY_TIMEOUT_MS = 4000;
const BATCH_TIMEOUT_MS = 180_000;
const RETRY_AFTER_MS = 20_000;
const MAX_CACHED_QUERIES = 500;

export interface EmbeddingSettings {
  model: string;
  baseUrl: string;
  apiKey: string | null;
}

/** Null when no model is configured: the built-in hashed vectors are used then. Synced with .NET EmbeddingSettings. */
export function embeddingSettings(env: Record<string, string | undefined> = process.env): EmbeddingSettings | null {
  const value = (name: string) => env[name]?.trim() || null;
  const model = value('EMBEDDING_MODEL');
  if (model) {
    const ownServer = value('EMBEDDING_BASE_URL');
    return {
      model,
      baseUrl: (ownServer ?? value('LLM_BASE_URL') ?? 'http://localhost:11434/v1').replace(/\/+$/, ''),
      // The key of the answer model goes only to the server it belongs to.
      apiKey: value('EMBEDDING_API_KEY') ?? (ownServer ? null : value('LLM_API_KEY')),
    };
  }
  const openAiKey = value('OPENAI_API_KEY');
  return openAiKey
    ? { model: 'text-embedding-3-small', baseUrl: 'https://api.openai.com/v1', apiKey: openAiKey }
    : null;
}

class TextRefusedError extends Error {}

/** Unit length, padded with zeros to the size of the database column, which keeps the cosine. */
function toStoredVector(values: number[], model: string): Float32Array {
  if (values.length === 0 || values.length > EMBEDDING_DIMENSIONS) {
    throw new Error(`Model '${model}' returns ${values.length} dimensions; 1 to ${EMBEDDING_DIMENSIONS} are supported.`);
  }
  const norm = Math.hypot(...values);
  if (!(norm > 1e-9)) throw new Error('The embedding server returned an empty vector.');
  const vector = new Float32Array(EMBEDDING_DIMENSIONS);
  vector.set(values.map((v) => v / norm));
  return vector;
}

/** Throws when the server gives no vectors. It never returns vectors of another kind, which could not be compared. */
export async function embedTexts(
  settings: EmbeddingSettings,
  texts: string[],
  timeoutMs = BATCH_TIMEOUT_MS
): Promise<Float32Array[]> {
  const res = await fetch(`${settings.baseUrl}/embeddings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
    },
    body: JSON.stringify({ model: settings.model, input: texts.map((t) => t.slice(0, MAX_CHARACTERS)) }),
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  });
  if (!res.ok) {
    const message = `The embedding server answered ${res.status} for model '${settings.model}'.`;
    throw res.status === 400 ? new TextRefusedError(message) : new Error(message);
  }
  const { data } = (await res.json()) as { data: Array<{ embedding: number[] }> };
  if (data?.length !== texts.length) throw new Error('The embedding server returned a different number of vectors.');
  return data.map((d) => toStoredVector(d.embedding, settings.model));
}

/** Ollama lists "bge-m3" as "bge-m3:latest". */
const isSameModel = (listed: string, name: string) => listed === name || listed === `${name}:latest`;

/** Model servers list both kinds together, and an embedding model cannot write an answer. */
export function isEmbeddingModel(listed: string, configured = embeddingSettings()?.model): boolean {
  return (
    /embed|(^|\/)(bge|gte|e5|multilingual-e5|all-minilm)\b/i.test(listed) ||
    (configured !== undefined && isSameModel(listed, configured))
  );
}

export type EmbeddingProbe = 'ready' | 'missing' | 'offline';

/** Asks the server for its models, which costs nothing, instead of embedding a text. */
export async function probeEmbeddingModel(settings: EmbeddingSettings): Promise<EmbeddingProbe> {
  try {
    const res = await fetch(`${settings.baseUrl}/models`, {
      headers: settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : undefined,
      signal: AbortSignal.timeout(2000),
      cache: 'no-store',
    });
    if (!res.ok) return 'offline';
    const { data } = (await res.json()) as { data?: Array<{ id: string }> };
    return data?.some(({ id }) => isSameModel(id, settings.model)) ? 'ready' : 'missing';
  } catch {
    return 'offline';
  }
}

/** A null probe means that no model is configured. */
export function embeddingState(input: {
  sameModel: boolean;
  probe: EmbeddingProbe | null;
  pending: number;
}): EmbeddingState {
  if (!input.sameModel) return 'mismatch';
  if (input.probe === null) return 'builtin';
  if (input.probe !== 'ready') return input.probe;
  return input.pending > 0 ? 'indexing' : 'ready';
}

interface StoredVector {
  model: string;
  content: string;
  /** Null for a passage the model refuses; words still find it. */
  vector: Float32Array | null;
}

interface VectorState {
  byChunk: WeakMap<DocumentChunkDto, StoredVector>;
  queries: Map<string, Float32Array>;
  indexing: Promise<void> | null;
  retryAt: number;
}

// Kept outside the module, like the document store, so a development reload does not embed everything again.
const globalForVectors = globalThis as typeof globalThis & { __veritasVectors?: VectorState };
const state: VectorState = (globalForVectors.__veritasVectors ??= {
  byChunk: new WeakMap(),
  queries: new Map(),
  indexing: null,
  retryAt: 0,
});

function storedVector(settings: EmbeddingSettings, chunk: DocumentChunkDto): StoredVector | undefined {
  const known = state.byChunk.get(chunk);
  return known?.model === settings.model && known.content === chunk.content ? known : undefined;
}

async function embedChunks(settings: EmbeddingSettings, chunks: DocumentChunkDto[]): Promise<void> {
  const store = (chunk: DocumentChunkDto, vector: Float32Array | null) =>
    state.byChunk.set(chunk, { model: settings.model, content: chunk.content, vector });
  try {
    const vectors = await embedTexts(settings, chunks.map((c) => c.content));
    chunks.forEach((chunk, i) => store(chunk, vectors[i]));
  } catch (error) {
    if (!(error instanceof TextRefusedError)) throw error;
    if (chunks.length === 1) {
      store(chunks[0], null);
      return;
    }
    for (const chunk of chunks) await embedChunks(settings, [chunk]);
  }
}

/** Gives the passages vectors in the background. Uploads and searches may both ask; one run works at a time. */
export function indexChunks(chunks: DocumentChunkDto[], settings = embeddingSettings()): Promise<void> {
  if (!settings) return Promise.resolve();
  if (state.indexing) return state.indexing;
  const missing = chunks.filter((c) => !storedVector(settings, c));
  if (missing.length === 0 || Date.now() < state.retryAt) return Promise.resolve();

  state.indexing = (async () => {
    try {
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        await embedChunks(settings, missing.slice(i, i + BATCH_SIZE));
      }
    } catch (error) {
      state.retryAt = Date.now() + RETRY_AFTER_MS;
      console.warn('[embeddings] Passages wait for their vectors:', error instanceof Error ? error.message : error);
    } finally {
      state.indexing = null;
    }
  })();
  return state.indexing;
}

/** Null when the model cannot be reached. */
async function embedQuery(settings: EmbeddingSettings, query: string): Promise<Float32Array | null> {
  const key = `${settings.model}\n${query}`;
  const known = state.queries.get(key);
  if (known) return known; // moving a search slider asks for the same question again
  try {
    const [vector] = await embedTexts(settings, [query], QUERY_TIMEOUT_MS);
    if (state.queries.size >= MAX_CACHED_QUERIES) state.queries.delete(state.queries.keys().next().value!);
    state.queries.set(key, vector);
    return vector;
  } catch {
    return null;
  }
}

export interface SemanticVectors {
  model: string;
  /** Null when the model cannot be reached: the search then uses words alone. */
  query: Float32Array | null;
  /** Null while a passage waits for its vector. */
  ofChunk: (chunk: DocumentChunkDto) => Float32Array | null;
  /** Passages that still wait. */
  pending: number;
}

/**
 * What a search over these passages needs from the model, or null when the built-in vectors are in use.
 * A null query skips the model, for a search that uses words alone.
 */
export async function semanticVectorsFor(
  query: string | null,
  chunks: DocumentChunkDto[],
  settings = embeddingSettings()
): Promise<SemanticVectors | null> {
  if (!settings) return null;
  const queryVector = query === null ? null : await embedQuery(settings, query);
  if (queryVector) {
    // A short document is ready within this time, so its first search already uses the model.
    await Promise.race([indexChunks(chunks, settings), new Promise((resolve) => setTimeout(resolve, 2000))]);
  }
  return {
    model: settings.model,
    query: queryVector,
    ofChunk: (chunk) => storedVector(settings, chunk)?.vector ?? null,
    pending: chunks.filter((c) => !storedVector(settings, c)).length,
  };
}
