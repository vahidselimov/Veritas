'use client';

import React from 'react';
import { useT, useTerm } from '@/lib/i18n';
import { TOP_K_CHOICES, type SearchSettings } from '@/lib/search-settings';
import type { GroundedChat } from './useGroundedChat';

const BLOCK_TYPES = ['heading', 'equation', 'table', 'code'];
const SELECT = 'min-h-[44px] lg:min-h-[36px] min-w-0 px-3 bg-obsidian border border-[#333338] rounded-[2px] text-[16px] lg:text-[14px]';
const CHIP = 'min-h-[44px] lg:min-h-[36px] px-3.5 border rounded-[2px] text-[14px]';

interface SearchControlsProps {
  settings: SearchSettings;
  onSettingsChange: (change: Partial<SearchSettings>) => void;
  blockTypes: string[];
  onBlockTypesChange: (types: string[]) => void;
  chat: Pick<GroundedChat, 'models' | 'model' | 'setModel'>;
}

/** Changing any of these searches again for the current question. */
export const SearchControls: React.FC<SearchControlsProps> = ({ settings, onSettingsChange, blockTypes, onBlockTypesChange, chat }) => {
  const t = useT();
  const term = useTerm();
  const chip = (active: boolean) =>
    `${CHIP} ${active ? 'bg-textPrimary border-textPrimary text-obsidian font-medium' : 'border-[#333338] hover:bg-panelHover'}`;

  return (
    <div className="space-y-5 text-[14px]">
      <label className="block">
        <span className="flex flex-wrap justify-between gap-x-4">
          <span>{t('search.balance')}</span>
          <span className="text-textSecondary tabular-nums">
            {t('search.balance_value', { meaning: settings.denseWeight, words: 100 - settings.denseWeight })}
          </span>
        </span>
        <input
          type="range"
          data-testid="hybrid-balance-slider"
          min="0"
          max="100"
          value={settings.denseWeight}
          onChange={(e) => onSettingsChange({ denseWeight: Number(e.target.value) })}
          className="w-full h-[32px] accent-zinc-200 cursor-pointer"
        />
      </label>

      <fieldset>
        <legend className="mb-2">{t('search.block_types')}</legend>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="block-filter-all"
            aria-pressed={blockTypes.length === 0}
            onClick={() => onBlockTypesChange([])}
            className={chip(blockTypes.length === 0)}
          >
            {t('search.any_block')}
          </button>
          {BLOCK_TYPES.map((type) => {
            const active = blockTypes.includes(type);
            return (
              <button
                key={type}
                type="button"
                data-testid={`block-filter-${type}`}
                aria-pressed={active}
                onClick={() => onBlockTypesChange(active ? blockTypes.filter((b) => b !== type) : [...blockTypes, type])}
                className={chip(active)}
              >
                {term(type, 'chip')}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-4">
        <label className="flex flex-col gap-1.5">
          <span>{t('config.top_k_candidate_chunks')}</span>
          <select
            data-testid="topk-select"
            value={settings.topK}
            onChange={(e) => onSettingsChange({ topK: Number(e.target.value) })}
            className={SELECT}
          >
            {TOP_K_CHOICES.map((k) => (
              <option key={k} value={k}>
                {t(`config.${k}_chunks` as 'config.20_chunks')}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span>{t('config.reranker')}</span>
          <select
            data-testid="reranker-select"
            value={settings.enableRerank ? 'on' : 'off'}
            onChange={(e) => onSettingsChange({ enableRerank: e.target.value === 'on' })}
            className={SELECT}
          >
            <option value="on">{t('config.on')}</option>
            <option value="off">{t('config.off')}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span>{t('config.answer_model')}</span>
          <select
            data-testid="model-select"
            value={chat.model}
            onChange={(e) => chat.setModel(e.target.value)}
            className={SELECT}
          >
            {chat.models.length === 0 && <option value="">{t('stream.no_model')}</option>}
            {chat.models.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
};
