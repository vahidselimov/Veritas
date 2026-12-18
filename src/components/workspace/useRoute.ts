'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { parseRoute } from '@/lib/routes';

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '');
  return useMemo(() => parseRoute(hash), [hash]);
}

export const goTo = (hash: string) => {
  window.location.hash = hash;
};

/** Changes the address without adding a step for the Back button. */
export const replaceWith = (hash: string) => {
  window.history.replaceState(null, '', hash || '#');
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};
