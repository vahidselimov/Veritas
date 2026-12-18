'use client';

import React, { useEffect, useState } from 'react';
import { LogOut, Menu, X } from 'lucide-react';
import { useLanguage, useT } from '@/lib/i18n';
import { LANGUAGES, type Language, type MessageKey } from '@/lib/i18n/messages';
import type { Route } from '@/lib/routes';
import { BTN, BTN_PRIMARY, PAGE } from './ui';

export interface AuthUserSummary {
  id: string;
  name: string;
  email: string;
}

interface AppChromeProps {
  view: Route['view'];
  authUser: AuthUserSummary | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

const LINKS: Array<{ view: Route['view']; href: string; label: MessageKey }> = [
  { view: 'home', href: '#', label: 'nav.home' },
  { view: 'library', href: '#library', label: 'nav.library' },
  { view: 'history', href: '#history', label: 'nav.history' },
];

const Monogram = () => (
  <svg width="26" height="26" viewBox="0 0 64 64" fill="none" aria-hidden="true" className="shrink-0">
    <rect width="64" height="64" fill="#131316" />
    <path d="M0 14V0H14M50 0H64V14M64 50V64H50M14 64H0V50" stroke="#A1A1AA" strokeWidth="4" />
    <path d="M16 18L32 46L48 18" stroke="#F4F4F5" strokeWidth="5" />
  </svg>
);

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

export const AppChrome: React.FC<AppChromeProps> = ({ view, authUser, onOpenAuth, onLogout }) => {
  const t = useT();
  const { language, setLanguage } = useLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  const reading = view === 'answer' || view === 'document';

  useEffect(() => setMenuOpen(false), [view]);

  return (
    <header className="shrink-0 border-b border-panelBorder bg-obsidian">
      <div className={`${reading ? 'px-4 lg:px-8' : PAGE} min-h-[56px] py-2 flex flex-wrap items-center gap-x-3 lg:gap-x-7 gap-y-1`}>
        <a href="#" className="min-h-[44px] lg:min-h-[36px] flex items-center gap-2.5 text-[16px] font-semibold">
          <Monogram />
          VERITAS
        </a>

        <nav
          aria-label={t('nav.label')}
          className={`${menuOpen ? 'flex' : 'hidden'} lg:flex order-last lg:order-none w-full lg:w-auto lg:flex-1 flex-col lg:flex-row gap-x-6 pb-2 lg:pb-0`}
        >
          {LINKS.map((link) => {
            const active = link.view === view;
            return (
              <a
                key={link.view}
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[44px] lg:min-h-[36px] flex items-center whitespace-nowrap border-l-2 lg:border-l-0 lg:border-b-2 pl-3 lg:pl-0 ${
                  active ? 'border-textPrimary font-medium' : 'border-transparent text-textSecondary hover:text-textPrimary'
                }`}
              >
                {t(link.label)}
              </a>
            );
          })}
        </nav>

        <div className="ml-auto flex items-center gap-2 lg:gap-3">
          {view !== 'home' && (
            <a href="#" data-testid="new-question" className={`${BTN_PRIMARY} !hidden sm:!inline-flex whitespace-nowrap`}>
              {t('nav.new_question')}
            </a>
          )}
          <select
            data-testid="language-select"
            aria-label={t('chrome.language')}
            value={language}
            onChange={(event) => setLanguage(event.target.value as Language)}
            className="min-h-[44px] lg:min-h-[36px] px-2 bg-obsidian border border-[#333338] rounded-[2px] uppercase cursor-pointer hover:bg-panelHover"
          >
            {LANGUAGES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
          {authUser ? (
            <>
              <span
                data-testid="auth-user-badge"
                title={`${authUser.name} (${authUser.email})`}
                className="w-[44px] lg:w-[36px] h-[44px] lg:h-[36px] flex items-center justify-center bg-panelHover border border-[#333338] rounded-[2px] font-medium"
              >
                {initials(authUser.name)}
              </span>
              <button
                type="button"
                data-testid="auth-logout-button"
                onClick={onLogout}
                title={t('auth.sign_out')}
                aria-label={t('auth.sign_out')}
                className={`${BTN} w-[44px] lg:w-[36px] !px-0`}
              >
                <LogOut className="w-[18px] h-[18px]" aria-hidden />
              </button>
            </>
          ) : (
            <button type="button" data-testid="auth-open-button" onClick={onOpenAuth} className={`${BTN} whitespace-nowrap`}>
              {t('auth.sign_in')}
            </button>
          )}
          <button
            type="button"
            data-testid="menu-toggle"
            aria-expanded={menuOpen}
            aria-label={t('nav.menu')}
            onClick={() => setMenuOpen(!menuOpen)}
            className={`${BTN} lg:!hidden w-[44px] lg:w-[36px] !px-0`}
          >
            {menuOpen ? <X className="w-5 h-5" aria-hidden /> : <Menu className="w-5 h-5" aria-hidden />}
          </button>
        </div>
      </div>
    </header>
  );
};

interface SiteFooterProps {
  onStartTour: () => void;
}

export const SiteFooter: React.FC<SiteFooterProps> = ({ onStartTour }) => {
  const t = useT();
  const link = 'min-h-[44px] lg:min-h-[36px] inline-flex items-center text-textSecondary hover:text-textPrimary';
  return (
    <footer className="border-t border-panelBorder">
      <div className={`${PAGE} py-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-[14px]`}>
        <span className="w-full sm:w-auto sm:flex-1 text-textSecondary">{t('footer.about')}</span>
        <a href="#benchmarks" className={link}>{t('chrome.benchmarks')}</a>
        <a href="#settings" className={link}>{t('chrome.configuration')}</a>
        <button type="button" data-testid="start-tour" onClick={onStartTour} className={link}>
          {t('footer.how_it_works')}
        </button>
      </div>
    </footer>
  );
};
