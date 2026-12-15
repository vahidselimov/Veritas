import { NextRequest, NextResponse } from 'next/server';
import { createTextStreamResponse, streamText, toTextStream } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { isEmbeddingModel } from '@/lib/embeddings';
import { buildGroundedPrompt, type GroundingSource, type PreviousTurn } from '@/lib/grounded-answer';

/** Any OpenAI-compatible server works; the default is a local Ollama. */
const BASE_URL = process.env.LLM_BASE_URL || 'http://localhost:11434/v1';
const MODEL = process.env.LLM_MODEL || 'qwen2.5:7b';
const API_KEY = process.env.LLM_API_KEY;

const MAX_QUESTION = 1000;
const MAX_SOURCES = 10;
const MAX_SOURCE_CHARS = 4000;
const MAX_TURNS = 3;
const MAX_TURN_CHARS = 1000;

function isSource(value: unknown): value is GroundingSource {
  const s = value as GroundingSource | null;
  return typeof s?.documentName === 'string' && typeof s.content === 'string' && typeof s.page === 'number';
}

function isTurn(value: unknown): value is PreviousTurn {
  const t = value as PreviousTurn | null;
  return typeof t?.question === 'string' && typeof t.answer === 'string';
}

/** Chat models the server offers, or null when it cannot be reached. */
async function listModels(): Promise<string[] | null> {
  try {
    const res = await fetch(`${BASE_URL}/models`, {
      headers: API_KEY ? { Authorization: `Bearer ${API_KEY}` } : undefined,
      signal: AbortSignal.timeout(2000),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { data?: Array<{ id?: unknown }> };
    return (data.data ?? [])
      .map((m) => m.id)
      .filter((id): id is string => typeof id === 'string' && !isEmbeddingModel(id));
  } catch {
    return null;
  }
}

const preferred = (models: string[]) => (models.includes(MODEL) || models.length === 0 ? MODEL : models[0]);

export async function GET() {
  const models = await listModels();
  // A hosted API can list hundreds of models on a paid key, so only a keyless server offers a choice.
  const offered = models === null ? [] : API_KEY ? [MODEL] : models;
  return NextResponse.json(
    { available: models !== null, model: preferred(offered), models: offered },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as
    | { question?: unknown; sources?: unknown; history?: unknown; model?: unknown }
    | null;
  const question = typeof body?.question === 'string' ? body.question.trim().slice(0, MAX_QUESTION) : '';
  const sources = Array.isArray(body?.sources) ? body.sources.filter(isSource).slice(0, MAX_SOURCES) : [];
  if (!question || sources.length === 0) {
    return NextResponse.json(
      { error: 'A question and at least one source are required.', code: 'INVALID_PAYLOAD' },
      { status: 400 }
    );
  }

  const models = await listModels();
  if (models === null) {
    return NextResponse.json({ error: 'No language model is reachable.', code: 'MODEL_UNAVAILABLE' }, { status: 503 });
  }

  const requested = typeof body?.model === 'string' ? body.model : '';
  const model = !API_KEY && models.includes(requested) ? requested : preferred(API_KEY ? [MODEL] : models);
  const history = (Array.isArray(body?.history) ? body.history.filter(isTurn) : [])
    .slice(-MAX_TURNS)
    .map((t) => ({ question: t.question.slice(0, MAX_TURN_CHARS), answer: t.answer.slice(0, MAX_TURN_CHARS) }));
  const provider = createOpenAICompatible({ name: 'veritas-llm', baseURL: BASE_URL, apiKey: API_KEY });
  const { instructions, prompt } = buildGroundedPrompt(
    question,
    sources.map((s) => ({ ...s, content: s.content.slice(0, MAX_SOURCE_CHARS) })),
    history
  );
  const result = streamText({
    model: provider.chatModel(model),
    instructions,
    prompt,
    temperature: 0.1,
    maxOutputTokens: 500,
    abortSignal: req.signal,
    onError: ({ error }) => console.error('[answer] generation failed:', error),
  });

  return createTextStreamResponse({
    stream: toTextStream({ stream: result.stream }),
    headers: { 'X-Veritas-Model': model, 'Cache-Control': 'no-store' },
  });
}
