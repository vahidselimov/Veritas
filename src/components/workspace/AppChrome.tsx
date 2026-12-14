'use client';

import { useLanguage, useT } from '@/lib/i18n';
import { LANGUAGES, type Language } from '@/lib/i18n/messages';
import React from 'react';
import {
  Layers,
  Terminal,
  Files,
  BarChart2,
  Sliders,
  RotateCcw,
} from 'lucide-react';

export type NavTab = 'WORKSPACE' | 'CORPUS' | 'CONFIG' | 'EVALS';

interface AppChromeProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  chunksCount?: number | null;
  documentsCount?: number | null;
  latencyMs?: number;
  onStartTour?: () => void;
}

export const AppChrome: React.FC<AppChromeProps> = ({
  activeTab,
  onTabChange,
  chunksCount = null,
  documentsCount = null,
  latencyMs = 14,
  onStartTour,
}) => {
  const t = useT();
  const { language, setLanguage } = useLanguage();
  const [engineStatus, setEngineStatus] = React.useState<'online' | 'standby' | 'checking'>('checking');

  React.useEffect(() => {
    const checkApi = async () => {
      try {
        const res = await fetch('/health');
        if (res.ok) {
          const data = await res.json();
          if (data.framework?.includes('.NET 9') || data.database?.includes('5433')) {
            setEngineStatus('online');
          } else {
            setEngineStatus('standby');
          }
        } else {
          setEngineStatus('standby');
        }
      } catch {
        setEngineStatus('standby');
      }
    };
    checkApi();
    const interval = setInterval(checkApi, 10000);
    return () => clearInterval(interval);
  }, []);

  return (
    <header className="min-h-11 lg:h-11 border-b border-panelBorder bg-panel px-3 lg:px-3.5 py-1.5 lg:py-0 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 shrink-0 z-40 text-xs font-mono select-none">
      {/* Sol Bölmə: Logo və Sistem Əməliyyat Statusu */}
      <div className="order-1 flex items-center gap-2 lg:gap-2 2xl:gap-3 min-w-0">
        <div className="flex items-center gap-2 font-medium text-textPrimary text-[11px] sm:text-xs shrink-0">
          {/* VERITAS Precision Optical Reticle & Monogram (Stitch Brandmark) */}
          <svg
            className="w-4 h-4 shrink-0"
            viewBox="0 0 64 64"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-label={t('chrome.veritas_monogram')}
          >
            <rect width="64" height="64" fill="#131316" stroke="#27272A" strokeWidth="2" />
            <path d="M 0 12 L 0 0 L 12 0" stroke="#F59E0B" strokeWidth="3" fill="none" />
            <path d="M 52 0 L 64 0 L 64 12" stroke="#F59E0B" strokeWidth="3" fill="none" />
            <path d="M 64 52 L 64 64 L 52 64" stroke="#F59E0B" strokeWidth="3" fill="none" />
            <path d="M 12 64 L 0 64 L 0 52" stroke="#F59E0B" strokeWidth="3" fill="none" />
            <path d="M 16 18 L 32 46 L 48 18" stroke="#F4F4F5" strokeWidth="4.5" strokeLinecap="square" strokeLinejoin="miter" fill="none" />
            <circle cx="32" cy="46" r="3.5" fill="#F59E0B" />
            <line x1="32" y1="12" x2="32" y2="18" stroke="#F59E0B" strokeWidth="2" />
          </svg>
          <span className="font-semibold tracking-normal text-textPrimary">
            VERITAS
          </span>
          <span className="text-zinc-500 font-normal">// CORPUS</span>
        </div>
        <span className="text-panelBorder hidden sm:inline-block">|</span>
        <div className="hidden sm:flex items-center gap-1.5 px-2 py-0.5 bg-obsidian border border-panelBorder rounded-[1px] text-[11px] font-mono shrink-0">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              engineStatus === 'online'
                ? 'bg-status-pass'
                : engineStatus === 'standby'
                ? 'bg-amber-400'
                : 'bg-zinc-500'
            }`}
          />
          <span className={engineStatus === 'online' ? 'text-zinc-200' : 'text-zinc-400'}>
            {engineStatus === 'online'
              ? t('chrome.net_9_core_online')
              : engineStatus === 'standby'
              ? t('chrome.net_9_core_standby')
              : t('chrome.checking_net_9')}
          </span>
        </div>
        <span className="text-panelBorder hidden 2xl:inline-block">|</span>
        <span className="text-zinc-500 text-xs font-mono hidden 2xl:inline-block">
          {latencyMs}ms
        </span>
      </div>

      {/* Orta Bölmə: Əsas Naviqasiya Tabları (Monoxrom Swiss Stili) */}
      <nav className="order-3 lg:order-2 w-full lg:w-auto flex items-center gap-0.5 bg-obsidian p-0.5 rounded-[2px] border border-panelBorder text-[11px] sm:text-xs font-sans overflow-x-auto">
        <button
          onClick={() => onTabChange('WORKSPACE')}
          className={`nav-tab flex-1 lg:flex-initial justify-center whitespace-nowrap shrink-0 px-2 sm:px-3 lg:px-2 2xl:px-3 py-1 rounded-[1px] transition flex items-center gap-1.5 ${
            activeTab === 'WORKSPACE'
              ? 'bg-[#1c2029] text-textPrimary font-medium border border-panelBorder shadow-sm'
              : 'text-zinc-400 hover:text-textPrimary'
          }`}
        >
          <Terminal className="hidden sm:block w-3.5 h-3.5 text-zinc-300 shrink-0" />
          <span>{t('chrome.workspace')}</span>
        </button>

        <button
          onClick={() => onTabChange('CORPUS')}
          className={`nav-tab flex-1 lg:flex-initial justify-center whitespace-nowrap shrink-0 px-2 sm:px-3 lg:px-2 2xl:px-3 py-1 rounded-[1px] transition flex items-center gap-1.5 ${
            activeTab === 'CORPUS'
              ? 'bg-[#1c2029] text-textPrimary font-medium border border-panelBorder shadow-sm'
              : 'text-zinc-400 hover:text-textPrimary'
          }`}
        >
          <Files className="hidden sm:block w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span>{t('chrome.corpus')}</span>
          {documentsCount !== null && (
            <span
              data-testid="corpus-tab-count"
              className="text-[10px] px-1 bg-panelBorder text-zinc-400 rounded-[1px] font-mono hidden sm:inline"
            >
              {documentsCount}
            </span>
          )}
        </button>

        <button
          onClick={() => onTabChange('EVALS')}
          className={`nav-tab flex-1 lg:flex-initial justify-center whitespace-nowrap shrink-0 px-2 sm:px-3 lg:px-2 2xl:px-3 py-1 rounded-[1px] transition flex items-center gap-1.5 ${
            activeTab === 'EVALS'
              ? 'bg-[#1c2029] text-textPrimary font-medium border border-panelBorder shadow-sm'
              : 'text-zinc-400 hover:text-textPrimary'
          }`}
        >
          <BarChart2 className="hidden sm:block w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span>{t('chrome.benchmarks')}</span>
        </button>

        <button
          onClick={() => onTabChange('CONFIG')}
          className={`nav-tab flex-1 lg:flex-initial justify-center whitespace-nowrap shrink-0 px-2 sm:px-3 lg:px-2 2xl:px-3 py-1 rounded-[1px] transition flex items-center gap-1.5 ${
            activeTab === 'CONFIG'
              ? 'bg-[#1c2029] text-textPrimary font-medium border border-panelBorder shadow-sm'
              : 'text-zinc-400 hover:text-textPrimary'
          }`}
        >
          <Sliders className="hidden sm:block w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span>{t('chrome.configuration')}</span>
        </button>
      </nav>

      {/* Sağ Bölmə: Telemetriya və Koordinat Sinxronizasiyası */}
      <div className="order-2 lg:order-3 flex items-center gap-2 lg:gap-2 2xl:gap-3 shrink-0">
        <div className="hidden lg:flex items-center gap-2 border border-panelBorder px-2.5 py-0.5 rounded-[2px] text-xs bg-panel text-zinc-400 font-mono">
          <span className="text-zinc-500">{t('chrome.chunks')}</span>
          <span data-testid="header-chunk-count" className="text-zinc-300 font-medium">
            {chunksCount === null ? '-' : chunksCount.toLocaleString('en-US')}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-zinc-400 border border-panelBorder px-2 py-0.5 rounded-[2px] bg-panel font-sans whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-status-pass shrink-0" />
          <span className="text-zinc-300">{t('chrome.coordinates_synced')}</span>
        </div>

        <button
          type="button"
          data-testid="start-tour"
          onClick={onStartTour}
          className="hidden xl:inline-block px-2 py-0.5 border border-panelBorder rounded-[2px] text-xs text-zinc-400 hover:text-textPrimary hover:border-zinc-500 transition font-sans"
        >
          {t('chrome.tour')}
        </button>

        <select
          data-testid="language-select"
          aria-label={t('chrome.language')}
          value={language}
          onChange={(event) => setLanguage(event.target.value as Language)}
          className="px-1 py-0.5 bg-panel border border-panelBorder rounded-[2px] text-xs text-zinc-300 uppercase cursor-pointer hover:border-zinc-500"
        >
          {LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>

        <div className="w-6 h-6 rounded-[2px] bg-[#222731] flex items-center justify-center text-zinc-300 text-xs font-mono border border-panelBorder shrink-0">
          VK
        </div>
      </div>
    </header>
  );
};
