import { NextResponse } from 'next/server';
import { getCloudCorpusChunks } from '@/lib/cloud-store';
import { embeddingSettings, embeddingState, probeEmbeddingModel, semanticVectorsFor } from '@/lib/embeddings';
import { HASHED_MODEL } from '@/lib/hybrid-search';
import type { SystemStatusDto } from '@/types/system';

export const dynamic = 'force-dynamic';

const CORE_API_URL = process.env.CORE_API_URL || 'http://localhost:5000';

interface CoreHealth {
  embeddingModel?: string;
  pendingEmbeddings?: number;
}

async function coreHealth(): Promise<CoreHealth | null> {
  try {
    const res = await fetch(`${CORE_API_URL}/health`, { signal: AbortSignal.timeout(1200), cache: 'no-store' });
    return res.ok ? ((await res.json()) as CoreHealth) : null;
  } catch {
    return null;
  }
}

export async function GET() {
  const settings = embeddingSettings();
  const [core, probe] = await Promise.all([coreHealth(), settings ? probeEmbeddingModel(settings) : null]);
  const own = settings?.model ?? HASHED_MODEL;
  const model = core?.embeddingModel ?? own;
  const pending = core
    ? (core.pendingEmbeddings ?? 0)
    : ((await semanticVectorsFor(null, getCloudCorpusChunks().map((c) => c.chunk)))?.pending ?? 0);

  const status: SystemStatusDto = {
    engine: core ? 'dotnet' : 'node',
    database: core !== null,
    embedding: { model, state: embeddingState({ sameModel: model === own, probe, pending }), pending },
    passwordProtected: Boolean(process.env.VERITAS_PASSWORD),
  };
  return NextResponse.json(status, { headers: { 'Cache-Control': 'no-store' } });
}
