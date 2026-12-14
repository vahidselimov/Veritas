'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { LANGUAGES, translate, translateTerm, type Language, type MessageKey } from './messages';

const STORAGE_KEY = 'veritas.lang';

const LanguageContext = createContext<{ language: Language; setLanguage: (l: Language) => void }>({
  language: 'en',
  setLanguage: () => undefined,
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setState] = useState<Language>('en');

  // Read after mount: the server renders English, so both sides agree during hydration.
  useEffect(() => {
    const saved = window.localStorage.getItem(STORAGE_KEY) as Language | null;
    if (saved && LANGUAGES.includes(saved)) setState(saved);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    setState(next);
  }, []);

  return <LanguageContext.Provider value={{ language, setLanguage }}>{children}</LanguageContext.Provider>;
};

export const useLanguage = () => useContext(LanguageContext);

/** For values that come from data: statuses, block types and error codes. */
export function useTerm() {
  const { language } = useLanguage();
  return useCallback(
    (value: string, prefix: 'term' | 'chip' | 'error' = 'term', fallback?: string) =>
      translateTerm(language, prefix, value, fallback),
    [language]
  );
}

export function useT() {
  const { language } = useLanguage();
  return useCallback(
    (key: MessageKey, values?: Record<string, string | number>) => translate(language, key, values),
    [language]
  );
}
