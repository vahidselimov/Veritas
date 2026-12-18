'use client';

import React, { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import {
  DEFAULT_SEARCH_SETTINGS,
  RRF_K_RANGE,
  TOP_K_CHOICES,
  type SearchSettings,
} from '@/lib/search-settings';
import type { SystemStatusDto } from '@/types/system';
import { BTN, H1, PAGE } from './ui';
import type { GroundedChat } from './useGroundedChat';

const REFRESH_MS = 5000;
const FIELD =
  'w-full min-h-[46px] lg:min-h-[40px] bg-obsidian border border-[#333338] px-3 rounded-[2px] text-textPrimary disabled:text-textSecondary';
const LABEL = 'block mb-1.5';
const HINT = 'mt-1.5 text-[14px] text-textSecondary leading-snug';

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="border border-panelBorder bg-panel rounded-[2px] p-4 sm:p-5 space-y-4">
    <h2 className="text-[18px] leading-tight font-semibold">{title}</h2>
    {children}
  </section>
);

const Row: React.FC<{ testId: string; label: string; children: React.ReactNode }> = ({ testId, label, children }) => (
  <div className="flex flex-col sm:flex-row sm:gap-4 py-3 border-b border-panelBorder last:border-b-0">
    <dt className="sm:w-56 shrink-0 text-textSecondary">{label}</dt>
    <dd data-testid={testId} className="text-textPrimary min-w-0 break-words">
      {children}
    </dd>
  </div>
);

/** Keeps what is being typed, and hands over only numbers inside the range. */
const RrfKInput: React.FC<{ value: number; onChange: (k: number) => void }> = ({ value, onChange }) => {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  return (
    <input
      id="config-rrf-k"
      data-testid="config-rrf-k"
      type="number"
      min={RRF_K_RANGE.min}
      max={RRF_K_RANGE.max}
      value={draft}
      aria-describedby="config-rrf-k-hint"
      onChange={(e) => {
        setDraft(e.target.value);
        const k = Number(e.target.value);
        if (Number.isInteger(k) && k >= RRF_K_RANGE.min && k <= RRF_K_RANGE.max) onChange(k);
      }}
      onBlur={() => setDraft(String(value))}
      className={FIELD}
    />
  );
};

interface ConfigViewProps {
  settings: SearchSettings;
  onChange: (change: Partial<SearchSettings>) => void;
  chat: Pick<GroundedChat, 'models' | 'model' | 'setModel'>;
}

export const ConfigView: React.FC<ConfigViewProps> = ({ settings, onChange, chat }) => {
  const t = useT();
  const [status, setStatus] = useState<SystemStatusDto | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch('/api/v1/system', { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        const next = (await res.json()) as SystemStatusDto;
        if (cancelled) return;
        setStatus(next);
        setFailed(false);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const embedding = failed ? null : status?.embedding;
  const placeholder = t(failed ? 'config.status_unavailable' : 'config.checking');

  return (
    <div className={`${PAGE} py-6 sm:py-8`}>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
        <div>
          <h1 className={H1}>{t('config.system_engine_configuration_hyperparameters')}</h1>
          <p className="mt-2 text-[14px] text-textSecondary">{t('config.applies_at_once')}</p>
        </div>
        <button
          type="button"
          data-testid="config-reset"
          onClick={() => onChange(DEFAULT_SEARCH_SETTINGS)}
          className={BTN}
        >
          {t('config.reset')}
        </button>
      </div>

      <div className="space-y-6">
          <Section title={t('config.hybrid_retrieval_rrf_parameters')}>
            <div className="space-y-2">
              <div className="flex justify-between gap-4">
                <label htmlFor="config-dense-weight" >
                  {t('config.dense_vector_weight')}
                </label>
                <span data-testid="config-dense-weight-value" className="text-textPrimary font-mono font-bold">
                  {settings.denseWeight}%
                </span>
              </div>
              <input
                id="config-dense-weight"
                data-testid="config-dense-weight"
                type="range"
                min="0"
                max="100"
                value={settings.denseWeight}
                onChange={(e) => onChange({ denseWeight: Number(e.target.value) })}
                className="w-full h-[32px] accent-zinc-200 cursor-pointer"
              />
              <div className="flex justify-between gap-4 text-[14px] text-textSecondary">
                <span>{t('config.0_bm25_pure_lexical')}</span>
                <span className="text-right">{t('config.100_pure_semantic_vector')}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
              <div>
                <label htmlFor="config-rrf-k" className={LABEL}>
                  {t('config.rrf_smoothing_constant_k')}
                </label>
                <RrfKInput value={settings.rrfK} onChange={(rrfK) => onChange({ rrfK })} />
                <p id="config-rrf-k-hint" className={HINT}>
                  {t('config.rrf_k_hint', RRF_K_RANGE)}
                </p>
              </div>
              <div>
                <label htmlFor="config-top-k" className={LABEL}>
                  {t('config.top_k_candidate_chunks')}
                </label>
                <select
                  id="config-top-k"
                  data-testid="config-top-k"
                  value={settings.topK}
                  onChange={(e) => onChange({ topK: Number(e.target.value) })}
                  className={FIELD}
                >
                  {TOP_K_CHOICES.map((k) => (
                    <option key={k} value={k}>
                      {t(`config.${k}_chunks` as 'config.20_chunks')}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="config-reranker" className={LABEL}>
                  {t('config.reranker')}
                </label>
                <select
                  id="config-reranker"
                  data-testid="config-reranker"
                  value={settings.enableRerank ? 'on' : 'off'}
                  onChange={(e) => onChange({ enableRerank: e.target.value === 'on' })}
                  className={FIELD}
                >
                  <option value="on">{t('config.on')}</option>
                  <option value="off">{t('config.off')}</option>
                </select>
              </div>
            </div>
          </Section>

          <Section title={t('config.models')}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="config-answer-model" className={LABEL}>
                  {t('config.answer_model')}
                </label>
                <select
                  id="config-answer-model"
                  data-testid="config-answer-model"
                  value={chat.model}
                  disabled={chat.models.length === 0}
                  onChange={(e) => chat.setModel(e.target.value)}
                  className={FIELD}
                >
                  {chat.models.length === 0 && <option value="">{t('stream.no_model')}</option>}
                  {chat.models.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <p className={HINT}>
                  {t(chat.models.length === 0 ? 'config.answer_model_offline' : 'config.answer_model_hint')}
                </p>
              </div>
              <div>
                <span className={LABEL}>{t('config.embedding_model')}</span>
                <div
                  data-testid="config-embedding-model"
                  className="min-h-[46px] lg:min-h-[36px] lg:min-h-[32px] flex items-center border border-panelBorder px-3 py-2 rounded-[2px] break-all"
                >
                  {embedding?.model ?? placeholder}
                </div>
                {embedding && (
                  <p data-testid="config-embedding-state" data-state={embedding.state} role="status" className={HINT}>
                    {t(`config.embedding_${embedding.state}`, { n: embedding.pending, model: embedding.model })}
                  </p>
                )}
              </div>
            </div>
          </Section>

          <Section title={t('config.server')}>
            <p className="text-[14px] text-textSecondary">{t('config.server_hint')}</p>
            {status && !failed ? (
              <dl>
                <Row testId="config-engine" label={t('config.engine')}>
                  {status.engine === 'dotnet' ? '.NET 9' : t('config.engine_node')}
                </Row>
                <Row testId="config-storage" label={t('config.storage')}>
                  {status.database ? 'PostgreSQL + pgvector' : t('config.storage_temporary')}
                </Row>
                <Row testId="config-password" label={t('config.password')}>
                  {t(status.passwordProtected ? 'config.password_on' : 'config.password_off')}
                </Row>
              </dl>
            ) : (
              <p role="status" className="text-textSecondary">
                {placeholder}
              </p>
            )}
          </Section>
      </div>
    </div>
  );
};
