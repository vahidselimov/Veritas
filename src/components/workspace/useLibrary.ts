'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { applyChange, asChanges, EMPTY_LIBRARY, parseLibrary, type LibraryChange, type LibraryData } from '@/lib/library';

const STORAGE_KEY = 'veritas.library';
/** The request guard refuses JSON bodies over 1 MB. */
const MAX_BATCH_CHARS = 400_000;

const readLocal = () => parseLibrary(window.localStorage.getItem(STORAGE_KEY));

/** False when the browser has no room left even after the older half of the conversations is dropped. */
function writeLocal(data: LibraryData): boolean {
  for (const keep of [data.conversations.length, Math.ceil(data.conversations.length / 2)]) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...data, conversations: data.conversations.slice(0, keep) }));
      return true;
    } catch {
      // Full: try once more with less
    }
  }
  return false;
}

async function send(changes: LibraryChange[]): Promise<LibraryData> {
  const res = await fetch('/api/v1/library', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes }),
  });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as LibraryData;
}

async function loadAccount(): Promise<LibraryData> {
  const res = await fetch('/api/v1/library', { cache: 'no-store' });
  if (!res.ok) throw new Error(String(res.status));
  let data = (await res.json()) as LibraryData;

  // What was kept before signing in moves into the account
  let batch: LibraryChange[] = [];
  const flush = async () => {
    if (batch.length > 0) data = await send(batch);
    batch = [];
  };
  let size = 0;
  for (const change of asChanges(readLocal())) {
    const length = JSON.stringify(change).length;
    if (size + length > MAX_BATCH_CHARS) {
      await flush();
      size = 0;
    }
    batch.push(change);
    size += length;
  }
  await flush();
  window.localStorage.removeItem(STORAGE_KEY);
  return data;
}

/** `userId` is undefined until it is known whether someone is signed in, and null for a guest. */
export function useLibrary(userId: string | null | undefined) {
  const [data, setData] = useState<LibraryData>(EMPTY_LIBRARY);
  const [owner, setOwner] = useState<string | null | undefined>(undefined);
  const [notSaved, setNotSaved] = useState(false);
  const userRef = useRef(userId);
  userRef.current = userId;
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (userId === undefined) return;
    let cancelled = false;
    const show = (next: LibraryData, failed: boolean) => {
      if (cancelled) return;
      setData(next);
      setNotSaved(failed);
      setOwner(userId);
    };
    if (userId === null) {
      show(readLocal(), false);
      // Another tab of the same browser
      const onStorage = (e: StorageEvent) => e.key === STORAGE_KEY && setData(readLocal());
      window.addEventListener('storage', onStorage);
      return () => {
        cancelled = true;
        window.removeEventListener('storage', onStorage);
      };
    }
    // In the queue, so React's double effect run in development does not move the guest data twice
    queueRef.current = queueRef.current.then(() => (cancelled ? undefined : loadAccount().then((next) => show(next, false), () => show(EMPTY_LIBRARY, true))));
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const change = useCallback((next: LibraryChange) => {
    const user = userRef.current;
    setData((current) => applyChange(current, next));
    if (!user) {
      setNotSaved(!writeLocal(applyChange(readLocal(), next)));
      return;
    }
    // One after another, so an older version of an item never arrives last
    queueRef.current = queueRef.current.then(() =>
      send([next]).then(
        () => userRef.current === user && setNotSaved(false),
        () => userRef.current === user && setNotSaved(true)
      )
    );
  }, []);

  return { data, ready: userId !== undefined && owner === userId, notSaved, change };
}

export type Library = ReturnType<typeof useLibrary>;
