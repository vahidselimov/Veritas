'use client';

import { useCallback, useEffect, useState } from 'react';

export interface SearchSettings {
  denseWeight: number;
  topK: number;
  rrfK: number;
  enableRerank: boolean;
}

export const DEFAULT_SEARCH_SETTINGS: SearchSettings = { denseWeight: 65, topK: 40, rrfK: 60, enableRerank: true };
export const TOP_K_CHOICES = [20, 40, 80];
/** The engines clamp k to the same range. */
export const RRF_K_RANGE = { min: 10, max: 200 };

const STORAGE_KEY = 'veritas.search';

const isWholeBetween = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

function readStored(raw: string | null): Partial<Record<keyof SearchSettings, unknown>> | null {
  try {
    return JSON.parse(raw ?? 'null') as Partial<Record<keyof SearchSettings, unknown>> | null;
  } catch {
    return null; // not written by this version
  }
}

/** Reads what a browser stored earlier; every value that does not fit falls back to its default. */
export function parseSearchSettings(raw: string | null): SearchSettings {
  const saved = readStored(raw);
  const d = DEFAULT_SEARCH_SETTINGS;
  return {
    denseWeight: isWholeBetween(saved?.denseWeight, 0, 100) ? saved.denseWeight : d.denseWeight,
    topK: TOP_K_CHOICES.includes(saved?.topK as number) ? (saved?.topK as number) : d.topK,
    rrfK: isWholeBetween(saved?.rrfK, RRF_K_RANGE.min, RRF_K_RANGE.max) ? saved.rrfK : d.rrfK,
    enableRerank: typeof saved?.enableRerank === 'boolean' ? saved.enableRerank : d.enableRerank,
  };
}

/** The search settings of this browser, shared by the Workspace sidebar and the Configuration screen. */
export function useSearchSettings() {
  const [settings, setSettings] = useState(DEFAULT_SEARCH_SETTINGS);

  // Read after mount: the server renders the defaults, so both sides agree during hydration.
  useEffect(() => setSettings(parseSearchSettings(window.localStorage.getItem(STORAGE_KEY))), []);

  const changeSettings = useCallback((change: Partial<SearchSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...change };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  return { settings, changeSettings };
}
