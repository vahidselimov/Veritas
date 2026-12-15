'use client';

import { useT, useTerm } from '@/lib/i18n';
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
  const t = useT();
  const term = useTerm();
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
            {t('evals.grounding_accuracy_retrieval_benchmarks')}
          </span>
          <span className="text-textSecondary">
            {report.dataset} / {report.embeddingModel}{' '}{t('evals.measured')}{' '}{report.generatedAt.slice(0, 10)}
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
            {t('corpus.export_json')}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <MetricCard
            testId="eval-recall"
            label={t('evals.recall_5')}
            value={percent(hybridRerank.recallAt5)}
            ratio={hybridRerank.recallAt5}
            left={t('evals.keyword_value', { value: percent(engine.byKind.keyword.recallAt5) })}
            right={t('evals.paraphrase_value', { value: percent(engine.byKind.paraphrase.recallAt5) })}
          />
          <MetricCard
            testId="eval-mrr"
            label={t('evals.mrr_10')}
            value={hybridRerank.mrrAt10.toFixed(3)}
            ratio={hybridRerank.mrrAt10}
            left={t('evals.keyword_value', { value: engine.byKind.keyword.mrrAt10.toFixed(3) })}
            right={t('evals.paraphrase_value', { value: engine.byKind.paraphrase.mrrAt10.toFixed(3) })}
          />
          <MetricCard
            testId="eval-hit1"
            label={t('evals.hit_rate_1')}
            value={percent(hybridRerank.hitAt1)}
            ratio={hybridRerank.hitAt1}
            left={t('evals.reranker_off_value', { value: percent(engine.scores.hybrid.hitAt1) })}
            right={t('evals.cited_value', { value: `${sourceHits}/${engine.cases.length}` })}
          />
          <MetricCard
            testId="eval-p95"
            label={t('evals.search_latency_p95')}
            value={`${engine.latency.p95.toFixed(1)} ms`}
            ratio={engine.latency.p95 / 140}
            left={`p50 ${engine.latency.p50.toFixed(1)} ms`}
            right={t('evals.target')}
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2">
          <figure className={`${PANEL} p-4 lg:col-span-8`}>
            <figcaption className="flex flex-wrap justify-between gap-2 text-xs mb-3">
              <span className="text-textPrimary font-semibold">{t('evals.search_latency_distribution')}</span>
              <span className="font-mono text-textSecondary">
                {engine.latency.samples}{' '}{t('evals.searches_over')}{' '}{report.chunks}{' '}{t('corpus.chunks')}
              </span>
            </figcaption>
            <div className="h-40 flex items-end gap-0.5 bg-obsidian border border-panelBorder px-2 pt-5">
              {engine.latency.histogram.map((bin, i) => {
                const last = i === engine.latency.histogram.length - 1;
                const range = last ? t('evals.ms_or_more', { n: bin.fromMs }) : t('evals.ms_range', { from: bin.fromMs, to: bin.toMs });
                return (
                  <div
                    key={bin.fromMs}
                    role="img"
                    aria-label={t('evals.bin_searches', { range, n: bin.count })}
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
            <div className="text-textPrimary font-semibold mb-3">{t('evals.recall_5_by_method')}</div>
            <div className="space-y-3 font-mono">
              {(
                [
                  [t('evals.hybrid_reranker'), engine.scores.hybridRerank.recallAt5],
                  [t('evals.hybrid'), engine.scores.hybrid.recallAt5],
                  [t('evals.dense_only'), engine.scores.denseOnly.recallAt5],
                  [t('evals.lexical_only'), engine.scores.sparseOnly.recallAt5],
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
              {t('sidebar.dense')}{' '}{report.denseWeight}{t('evals.lexical')}{' '}{(1 - report.denseWeight).toFixed(2)}{t('evals.rrf_k')}{report.rrfK}{t('evals.top')}{' '}{report.topK}{' '}{t('evals.candidates')}{' '}{report.sourceLimit}{' '}{t('evals.cited_sources')}
            </p>
          </div>
        </div>

        <div className={PANEL}>
          <div className="p-3 border-b border-panelBorder flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-textPrimary">
              {t('evals.test_questions')}{' '}
              <span className="font-mono font-normal text-textSecondary">
                {rows.length}{' '}{t('evals.of')}{' '}{engine.cases.length}
              </span>
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={t('evals.filter_test_questions')}
                placeholder={t('evals.filter_by_id_or')}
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
                  {term(value)}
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
                  aria-label={t('evals.close_trace')}
                  className="p-1 text-zinc-400 hover:text-textPrimary shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                <div className={`${PANEL} p-3`}>
                  <div className="font-mono text-textSecondary mb-2">
                    {t('evals.correct_passage_p')}{openCase.page}: {openCase.expectedTitle}
                  </div>
                  <p className="text-sm text-zinc-200 leading-relaxed">{openCase.expectedText}</p>
                </div>
                <dl className={`${PANEL} p-3 font-mono`}>
                  <TraceRow label={t('evals.final_rank')} value={openCase.rank === null ? t('evals.not_retrieved') : `#${openCase.rank}`} />
                  <TraceRow label={t('evals.dense_rank_cosine')} value={`${openCase.denseRank ?? '-'} (${orDash(openCase.denseScore)})`} />
                  <TraceRow label={t('evals.lexical_rank_score')} value={`${openCase.sparseRank ?? '-'} (${orDash(openCase.sparseScore)})`} />
                  <TraceRow label={t('evals.rrf_score')} value={orDash(openCase.rrfScore, 5)} />
                  <TraceRow label={t('evals.rerank_score')} value={orDash(openCase.rerankScore)} />
                  <TraceRow label={t('evals.matched_terms')} value={openCase.matchedTerms.join(', ') || t('evals.none')} />
                </dl>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-obsidian border-b border-panelBorder text-textSecondary font-mono text-[11px]">
                <tr>
                  <th className="py-2.5 px-3 font-normal">ID</th>
                  <th className="py-2.5 px-3 font-normal">{t('evals.question')}</th>
                  <th className="py-2.5 px-3 font-normal">{t('corpus.type')}</th>
                  <th className="py-2.5 px-3 font-normal">{t('evals.cited')}</th>
                  <th className="py-2.5 px-3 font-normal text-right">{t('evals.rank')}</th>
                  <th className="py-2.5 px-3 font-normal text-right">{t('evals.dense')}</th>
                  <th className="py-2.5 px-3 font-normal text-right">{t('evals.lexical2')}</th>
                  <th className="py-2.5 px-3 font-normal text-right">{t('evals.trace')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-panelBorder text-textPrimary">
                {rows.map((c) => (
                  <tr key={c.id} data-testid="eval-row" className="hover:bg-panelHover">
                    <td className="py-2 px-3 font-mono text-zinc-300">{c.id}</td>
                    <td className="py-2 px-3">{c.question}</td>
                    <td className="py-2 px-3 font-mono text-textSecondary">{term(c.kind)}</td>
                    <td className={`py-2 px-3 font-mono ${c.inSources ? 'text-status-pass' : 'text-status-fail'}`}>
                      {c.inSources ? t('corpus.hit') : t('corpus.miss')}
                    </td>
                    <td className="py-2 px-3 font-mono text-right tabular-nums">{c.rank ?? '-'}</td>
                    <td className="py-2 px-3 font-mono text-right tabular-nums">{orDash(c.denseScore)}</td>
                    <td className="py-2 px-3 font-mono text-right tabular-nums">{orDash(c.sparseScore)}</td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => setOpenCase(c)}
                        aria-label={`${t('evals.open_trace_for')} ${c.id}`}
                        className={`${CONTROL} ${controlState(openCase?.id === c.id)}`}
                      >
                        {t('evals.open')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && (
              <p className="p-6 text-center text-xs text-textSecondary">{t('evals.no_questions_match_this')}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
