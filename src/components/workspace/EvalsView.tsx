'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart2, Download, X } from 'lucide-react';
import reportJson from '@/data/retrieval-eval.json';
import type { RetrievalEvalCase, RetrievalEvalReport } from '@/types/retrieval-eval';

const report = reportJson as RetrievalEvalReport;

type StatusFilter = 'all' | 'hit' | 'miss';

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const orDash = (value: number | null, digits = 4) => (value === null ? '-' : value.toFixed(digits));

const PANEL = 'border border-panelBorder bg-panel rounded-[2px]';
const CONTROL =
  'h-7 px-2.5 border rounded-[2px] text-[11px] font-mono transition duration-75 active:scale-[0.98]';
const controlState = (active: boolean) =>
  active
    ? 'border-zinc-400 bg-panelElevated text-textPrimary'
    : 'border-panelBorder bg-obsidian text-zinc-400 hover:text-textPrimary';

interface MetricCardProps {
  testId: string;
  label: string;
  value: string;
  ratio: number;
  left: string;
  right: string;
}

const MetricCard: React.FC<MetricCardProps> = ({ testId, label, value, ratio, left, right }) => (
  <div data-testid={testId} className={`${PANEL} p-3.5 font-mono`}>
    <div className="text-xs text-textSecondary">{label}</div>
    <div className="my-2.5 text-3xl font-semibold font-display text-textPrimary tabular-nums">{value}</div>
    <div className="h-1 bg-obsidian">
      <div className="h-1 bg-zinc-300" style={{ width: `${Math.min(100, ratio * 100)}%` }} />
    </div>
    <div className="mt-2 flex justify-between gap-2 text-[11px] text-textSecondary tabular-nums">
      <span>{left}</span>
      <span>{right}</span>
    </div>
  </div>
);

const TraceRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex justify-between gap-3 py-1">
    <dt className="text-textSecondary">{label}</dt>
    <dd className="text-textPrimary text-right tabular-nums">{value}</dd>
  </div>
);

export const EvalsView: React.FC = () => {
  const [engineId, setEngineId] = useState(report.engines[0].id);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [openCase, setOpenCase] = useState<RetrievalEvalCase | null>(null);

  const traceRef = useRef<HTMLDivElement>(null);

  // The trace opens above the table, which can be far above the row that was clicked.
  useEffect(() => {
    traceRef.current?.scrollIntoView({ block: 'nearest' });
  }, [openCase]);

  const engine = report.engines.find((e) => e.id === engineId) ?? report.engines[0];
  const { hybridRerank } = engine.scores;
  const maxBin = Math.max(...engine.latency.histogram.map((b) => b.count));
  const sourceHits = engine.cases.filter((c) => c.inSources).length;

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return engine.cases.filter(
      (c) =>
        (status === 'all' || c.inSources === (status === 'hit')) &&
        (!needle || `${c.id} ${c.question}`.toLowerCase().includes(needle))
    );
  }, [engine, status, search]);

  const selectEngine = (id: typeof engineId) => {
    setEngineId(id);
    setOpenCase(null);
  };

  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'veritas-retrieval-eval.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 bg-obsidian flex flex-col overflow-hidden">
      <div className="min-h-12 border-b border-panelBorder bg-panel px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono shrink-0">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
          <BarChart2 className="w-4 h-4 text-zinc-400 shrink-0" />
          <span className="text-textPrimary font-bold break-words">
            GROUNDING ACCURACY &amp; RETRIEVAL BENCHMARKS
          </span>
          <span className="text-textSecondary">
            {report.dataset} / measured {report.generatedAt.slice(0, 10)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {report.engines.map((e) => (
            <button
              key={e.id}
              type="button"
              data-testid={`eval-engine-${e.id}`}
              aria-pressed={e.id === engine.id}
              onClick={() => selectEngine(e.id)}
              className={`${CONTROL} ${controlState(e.id === engine.id)}`}
            >
              {e.label}
            </button>
          ))}
          <button
            type="button"
            onClick={exportJson}
            className={`${CONTROL} ${controlState(false)} flex items-center gap-1.5`}
          >
            <Download className="w-3 h-3" />
            EXPORT JSON
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <MetricCard
            testId="eval-recall"
            label="RECALL @ 5"
            value={percent(hybridRerank.recallAt5)}
            ratio={hybridRerank.recallAt5}
            left={`Keyword ${percent(engine.byKind.keyword.recallAt5)}`}
            right={`Paraphrase ${percent(engine.byKind.paraphrase.recallAt5)}`}
          />
          <MetricCard
            testId="eval-mrr"
            label="MRR @ 10"
            value={hybridRerank.mrrAt10.toFixed(3)}
            ratio={hybridRerank.mrrAt10}
            left={`Keyword ${engine.byKind.keyword.mrrAt10.toFixed(3)}`}
            right={`Paraphrase ${engine.byKind.paraphrase.mrrAt10.toFixed(3)}`}
          />
          <MetricCard
            testId="eval-hit1"
            label="HIT RATE @ 1"
            value={percent(hybridRerank.hitAt1)}
            ratio={hybridRerank.hitAt1}
            left={`Reranker off ${percent(engine.scores.hybrid.hitAt1)}`}
            right={`Cited ${sourceHits}/${engine.cases.length}`}
          />
          <MetricCard
            testId="eval-p95"
            label="SEARCH LATENCY p95"
            value={`${engine.latency.p95.toFixed(1)} ms`}
            ratio={engine.latency.p95 / 140}
            left={`p50 ${engine.latency.p50.toFixed(1)} ms`}
            right="Target < 140 ms"
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2">
          <figure className={`${PANEL} p-4 lg:col-span-8`}>
            <figcaption className="flex flex-wrap justify-between gap-2 text-xs mb-3">
              <span className="text-textPrimary font-semibold">Search latency distribution</span>
              <span className="font-mono text-textSecondary">
                {engine.latency.samples} searches over {report.chunks} chunks
              </span>
            </figcaption>
            <div className="h-40 flex items-end gap-0.5 bg-obsidian border border-panelBorder px-2 pt-5">
              {engine.latency.histogram.map((bin, i) => {
                const last = i === engine.latency.histogram.length - 1;
                const range = last ? `${bin.fromMs} ms or more` : `${bin.fromMs} to ${bin.toMs} ms`;
                return (
                  <div
                    key={bin.fromMs}
                    role="img"
                    aria-label={`${range}: ${bin.count} searches`}
                    title={`${range}: ${bin.count}`}
                    className="flex-1 h-full flex flex-col justify-end items-center hover:bg-panelHover"
                  >
                    {bin.count > 0 && (
                      <span className="text-[10px] font-mono text-textSecondary tabular-nums">{bin.count}</span>
                    )}
                    <div
                      className="w-full bg-zinc-400 min-h-px"
                      style={{ height: `${(bin.count / maxBin) * 85}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-1 px-2 flex gap-0.5 text-[10px] font-mono text-textSecondary tabular-nums">
              {engine.latency.histogram.map((bin) => (
                <span key={bin.fromMs} className="flex-1">
                  {bin.fromMs}
                </span>
              ))}
              <span>ms</span>
            </div>
          </figure>

          <div className={`${PANEL} p-4 lg:col-span-4 text-xs`}>
            <div className="text-textPrimary font-semibold mb-3">Recall @ 5 by method</div>
            <div className="space-y-3 font-mono">
              {(
                [
                  ['Hybrid + reranker', engine.scores.hybridRerank.recallAt5],
                  ['Hybrid', engine.scores.hybrid.recallAt5],
                  ['Dense only', engine.scores.denseOnly.recallAt5],
                  ['Lexical only', engine.scores.sparseOnly.recallAt5],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <div className="flex justify-between mb-1 text-zinc-300">
                    <span>{label}</span>
                    <span className="text-textPrimary tabular-nums">{percent(value)}</span>
                  </div>
                  <div className="h-2 bg-obsidian border border-panelBorder">
                    <div className="h-full bg-zinc-400" style={{ width: `${value * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-4 text-textSecondary leading-relaxed">
              Dense {report.denseWeight}, lexical {(1 - report.denseWeight).toFixed(2)}, RRF k={report.rrfK},
              top {report.topK} candidates, {report.sourceLimit} cited sources.
            </p>
          </div>
        </div>

        <div className={PANEL}>
          <div className="p-3 border-b border-panelBorder flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-textPrimary">
              Test questions{' '}
              <span className="font-mono font-normal text-textSecondary">
                {rows.length} of {engine.cases.length}
              </span>
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Filter test questions"
                placeholder="Filter by ID or question"
                className="h-7 w-52 bg-panelInset px-2.5 border border-panelBorder rounded-[2px] text-xs text-textPrimary placeholder:text-textMuted focus:outline-none focus:border-zinc-400"
              />
              {(['all', 'hit', 'miss'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  data-testid={`eval-filter-${value}`}
                  aria-pressed={status === value}
                  onClick={() => setStatus(value)}
                  className={`${CONTROL} ${controlState(status === value)}`}
                >
                  {value.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {openCase && (
            <div ref={traceRef} data-testid="eval-trace" className="p-4 border-b border-panelBorder bg-obsidian">
              <div className="flex items-start justify-between gap-3 mb-3">
                <h3 className="text-sm font-medium text-textPrimary">
                  <span className="font-mono text-textSecondary mr-2">{openCase.id}</span>
                  {openCase.question}
                </h3>
                <button
                  type="button"
                  onClick={() => setOpenCase(null)}
                  aria-label="Close trace"
                  className="p-1 text-zinc-400 hover:text-textPrimary shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                <div className={`${PANEL} p-3`}>
                  <div className="font-mono text-textSecondary mb-2">
                    Correct passage, p.{openCase.page}: {openCase.expectedTitle}
                  </div>
                  <p className="text-sm text-zinc-200 leading-relaxed">{openCase.expectedText}</p>
                </div>
                <dl className={`${PANEL} p-3 font-mono`}>
                  <TraceRow label="Final rank" value={openCase.rank === null ? 'Not retrieved' : `#${openCase.rank}`} />
                  <TraceRow label="Dense rank (cosine)" value={`${openCase.denseRank ?? '-'} (${orDash(openCase.denseScore)})`} />
                  <TraceRow label="Lexical rank (score)" value={`${openCase.sparseRank ?? '-'} (${orDash(openCase.sparseScore)})`} />
                  <TraceRow label="RRF score" value={orDash(openCase.rrfScore, 5)} />
                  <TraceRow label="Rerank score" value={orDash(openCase.rerankScore)} />
                  <TraceRow label="Matched terms" value={openCase.matchedTerms.join(', ') || 'None'} />
                </dl>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-obsidian border-b border-panelBorder text-textSecondary font-mono text-[11px]">
                <tr>
                  <th className="py-2.5 px-3 font-normal">ID</th>
                  <th className="py-2.5 px-3 font-normal">QUESTION</th>
                  <th className="py-2.5 px-3 font-normal">TYPE</th>
                  <th className="py-2.5 px-3 font-normal">CITED</th>
                  <th className="py-2.5 px-3 font-normal text-right">RANK</th>
                  <th className="py-2.5 px-3 font-normal text-right">DENSE</th>
                  <th className="py-2.5 px-3 font-normal text-right">LEXICAL</th>
                  <th className="py-2.5 px-3 font-normal text-right">TRACE</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-panelBorder text-textPrimary">
                {rows.map((c) => (
                  <tr key={c.id} data-testid="eval-row" className="hover:bg-panelHover">
                    <td className="py-2 px-3 font-mono text-zinc-300">{c.id}</td>
                    <td className="py-2 px-3">{c.question}</td>
                    <td className="py-2 px-3 font-mono text-textSecondary">{c.kind}</td>
                    <td className={`py-2 px-3 font-mono ${c.inSources ? 'text-status-pass' : 'text-status-fail'}`}>
                      {c.inSources ? 'HIT' : 'MISS'}
                    </td>
                    <td className="py-2 px-3 font-mono text-right tabular-nums">{c.rank ?? '-'}</td>
                    <td className="py-2 px-3 font-mono text-right tabular-nums">{orDash(c.denseScore)}</td>
                    <td className="py-2 px-3 font-mono text-right tabular-nums">{orDash(c.sparseScore)}</td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => setOpenCase(c)}
                        aria-label={`Open trace for ${c.id}`}
                        className={`${CONTROL} ${controlState(openCase?.id === c.id)}`}
                      >
                        OPEN
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && (
              <p className="p-6 text-center text-xs text-textSecondary">No questions match this filter.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
