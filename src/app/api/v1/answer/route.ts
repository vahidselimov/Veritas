import { NextRequest, NextResponse } from 'next/server';
import { createTextStreamResponse, streamText, toTextStream } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { buildGroundedPrompt, type GroundingSource } from '@/lib/grounded-answer';

/** Any OpenAI-compatible server works; the default is a local Ollama. */
const BASE_URL = process.env.LLM_BASE_URL || 'http://localhost:11434/v1';
const MODEL = process.env.LLM_MODEL || 'qwen2.5:7b';
const API_KEY = process.env.LLM_API_KEY;

const MAX_QUESTION = 1000;
const MAX_SOURCES = 10;
const MAX_SOURCE_CHARS = 4000;

function isSource(value: unknown): value is GroundingSource {
  const s = value as GroundingSource | null;
  return typeof s?.documentName === 'string' && typeof s.content === 'string' && typeof s.page === 'number';
}

async function modelAvailable(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE_URL}/models`, {
      headers: API_KEY ? { Authorization: `Bearer ${API_KEY}` } : undefined,
      signal: AbortSignal.timeout(2000),
      cache: 'no-store',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { question?: unknown; sources?: unknown } | null;
  const question = typeof body?.question === 'string' ? body.question.trim().slice(0, MAX_QUESTION) : '';
  const sources = Array.isArray(body?.sources) ? body.sources.filter(isSource).slice(0, MAX_SOURCES) : [];
  if (!question || sources.length === 0) {
    return NextResponse.json(
      { error: 'A question and at least one source are required.', code: 'INVALID_PAYLOAD' },
      { status: 400 }
    );
  }

  if (!(await modelAvailable())) {
    return NextResponse.json({ error: 'No language model is reachable.', code: 'MODEL_UNAVAILABLE' }, { status: 503 });
  }

  const provider = createOpenAICompatible({ name: 'veritas-llm', baseURL: BASE_URL, apiKey: API_KEY });
  const { instructions, prompt } = buildGroundedPrompt(
    question,
    sources.map((s) => ({ ...s, content: s.content.slice(0, MAX_SOURCE_CHARS) }))
  );
  const result = streamText({
    model: provider.chatModel(MODEL),
    instructions,
    prompt,
    temperature: 0.1,
    maxOutputTokens: 500,
    abortSignal: req.signal,
    onError: ({ error }) => console.error('[answer] generation failed:', error),
  });

  return createTextStreamResponse({
    stream: toTextStream({ stream: result.stream }),
    headers: { 'X-Veritas-Model': MODEL, 'Cache-Control': 'no-store' },
  });
}
