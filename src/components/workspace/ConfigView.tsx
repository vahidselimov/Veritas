'use client';

import { useT } from '@/lib/i18n';
import React, { useState } from 'react';
import { Sliders, Save, Key, Database, Cpu } from 'lucide-react';

export const ConfigView: React.FC = () => {
  const t = useT();
  const [denseWeight, setDenseWeight] = useState(65);
  const [rrfK, setRrfK] = useState(60);
  const [model, setModel] = useState('gpt-4o');
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSave = () => {
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  return (
    <div className="flex-1 bg-obsidian flex flex-col overflow-hidden select-none">
      {/* Config Header */}
      <div className="min-h-12 border-b border-panelBorder bg-panel px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <Sliders className="w-4 h-4 text-accent shrink-0" />
          <span className="text-textPrimary font-bold break-words">
            {t('config.system_engine_configuration_hyperparameters')}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {savedNotice && (
            <span className="px-2 py-0.5 bg-obsidian border border-status-pass text-status-pass text-[10px] rounded-[1px]">
              {t('config.saved_to_runtime')}
            </span>
          )}
          <button
            onClick={handleSave}
            className="px-3 py-1 bg-white hover:bg-zinc-200 text-black font-mono font-bold text-xs rounded-[2px] transition flex items-center gap-1.5 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{t('config.save_config')}</span>
          </button>
        </div>
      </div>

      {/* Config Content */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-4xl space-y-6">
        {/* Hibrid Axtarış Düsturu */}
        <div className="border border-panelBorder bg-panel rounded-[2px] p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs font-mono font-bold text-textPrimary border-b border-panelBorder pb-2">
            <Database className="w-4 h-4 text-accent shrink-0" />
            <span>{t('config.hybrid_retrieval_rrf_parameters')}</span>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs font-mono">
              <span className="text-zinc-400">{t('config.dense_vector_weight')}</span>
              <span className="text-textPrimary font-bold">{denseWeight}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              value={denseWeight}
              onChange={(e) => setDenseWeight(Number(e.target.value))}
              className="w-full accent-accent h-1 bg-obsidian rounded-[1px] cursor-pointer"
            />
            <div className="flex justify-between text-[11px] font-mono text-textMuted">
              <span>{t('config.0_bm25_pure_lexical')}</span>
              <span>{t('config.100_pure_semantic_vector')}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <div>
              <label className="block text-xs font-mono text-zinc-400 mb-1">
                {t('config.rrf_smoothing_constant_k')}
              </label>
              <input
                type="number"
                value={rrfK}
                onChange={(e) => setRrfK(Number(e.target.value))}
                className="w-full bg-obsidian border border-panelBorder px-3 py-1.5 rounded-[2px] text-xs font-mono text-textPrimary"
              />
              <span className="text-[10px] text-textMuted font-mono">
                {t('config.standard_default_60')}
              </span>
            </div>

            <div>
              <label className="block text-xs font-mono text-zinc-400 mb-1">
                {t('config.top_k_candidate_chunks')}
              </label>
              <select
                defaultValue="40 chunks"
                className="w-full bg-obsidian border border-panelBorder px-3 py-1.5 rounded-[2px] text-xs font-mono text-textPrimary"
              >
                <option>{t('config.20_chunks')}</option>
                <option>{t('config.40_chunks')}</option>
                <option>{t('config.80_chunks')}</option>
              </select>
            </div>
          </div>
        </div>

        {/* LLM & Embedding Models */}
        <div className="border border-panelBorder bg-panel rounded-[2px] p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs font-mono font-bold text-textPrimary border-b border-panelBorder pb-2">
            <Cpu className="w-4 h-4 text-accent shrink-0" />
            <span>{t('config.inference_embedding_providers')}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-mono text-zinc-400 mb-1">
                {t('config.synthesis_llm_model')}
              </label>
              <select
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full bg-obsidian border border-panelBorder px-3 py-1.5 rounded-[2px] text-xs font-mono text-textPrimary"
              >
                <option value="gpt-4o">gpt-4o (128k context)</option>
                <option value="claude-3-5-sonnet">claude-3-5-sonnet-20241022</option>
                <option value="local-vllm">local-vllm (Llama-3.1-70B)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-mono text-zinc-400 mb-1">
                {t('config.embedding_model')}
              </label>
              <select className="w-full bg-obsidian border border-panelBorder px-3 py-1.5 rounded-[2px] text-xs font-mono text-textPrimary">
                <option>text-embedding-3-large (1536 dim)</option>
                <option>text-embedding-3-small (1536 dim)</option>
                <option>bge-large-en-v1.5 (1024 dim)</option>
              </select>
            </div>
          </div>
        </div>

        {/* API Açarları */}
        <div className="border border-panelBorder bg-panel rounded-[2px] p-5 space-y-4">
          <div className="flex items-center gap-2 text-xs font-mono font-bold text-textPrimary border-b border-panelBorder pb-2">
            <Key className="w-4 h-4 text-accent" />
            <span>{t('config.api_keys_credentials')}</span>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-mono text-zinc-400 mb-1">
                OPENAI_API_KEY
              </label>
              <input
                type="password"
                defaultValue="sk-proj-************************************"
                className="w-full bg-obsidian border border-panelBorder px-3 py-1.5 rounded-[2px] text-xs font-mono text-textPrimary"
              />
            </div>

            <div>
              <label className="block text-xs font-mono text-zinc-400 mb-1">
                DATABASE_URL
              </label>
              <input
                type="text"
                defaultValue="postgresql://veritas:veritas_secret@localhost:5432/veritas_corpus"
                className="w-full bg-obsidian border border-panelBorder px-3 py-1.5 rounded-[2px] text-xs font-mono text-textPrimary"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
