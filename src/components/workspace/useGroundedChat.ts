'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeSources, parseCitations } from '@/lib/grounded-answer';
import type { HybridSearchResponseDto, SearchCandidateDto } from '@/types/document';

/** `index` is the passage's place in the current ranking, or -1 when carried over from an earlier turn. */
export interface ChatSource {
  cand: SearchCandidateDto;
  index: number;
}

export type AnswerStatus = 'waiting' | 'streaming' | 'done' | 'stopped' | 'unavailable' | 'failed';

export interface ChatTurn {
  question: string;
  answer: string;
  model: string;
  sources: ChatSource[];
}

export interface CurrentAnswer extends ChatTurn {
  status: AnswerStatus;
  seconds: number | null;
}

const MAX_SOURCES = 8;
const KEPT_TURNS = 20;
const SENT_TURNS = 3;
const MODEL_KEY = 'veritas.answer-model';

function citedSources(turn: ChatTurn): ChatSource[] {
  const cited = new Set(
    parseCitations(turn.answer, turn.sources.length).flatMap((s) => (s.type === 'citation' ? [s.index] : []))
  );
  return turn.sources.filter((_, i) => cited.has(i + 1)).map(({ cand }) => ({ cand, index: -1 }));
}

/**
 * Owns the conversation, so it survives its screen being unmounted.
 * `scope` lists the documents a search may use, or null for the whole corpus.
 */
export function useGroundedChat(searchResult: HybridSearchResponseDto | null, scope: string[] | null = null) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [current, setCurrent] = useState<CurrentAnswer | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [attempt, setAttempt] = useState(0);
  const turnsRef = useRef<ChatTurn[]>([]);
  const currentRef = useRef<CurrentAnswer | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const resultRef = useRef(searchResult);
  const modelRef = useRef(model);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  resultRef.current = searchResult;
  modelRef.current = model;

  const update = useCallback((next: CurrentAnswer | null) => {
    currentRef.current = next;
    setCurrent(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/v1/answer', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { model?: string; models?: string[] }) => {
        if (cancelled || !data.models?.length) return;
        const offered = data.models;
        const saved = window.localStorage.getItem(MODEL_KEY);
        setModels(offered);
        setModel((chosen) => chosen || (saved && offered.includes(saved) ? saved : data.model) || '');
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // A new answer is needed only when the question or the cited passages change.
  const requestKey = searchResult
    ? JSON.stringify([searchResult.query, searchResult.sourceChunkIds])
    : null;

  useEffect(() => {
    const result = resultRef.current;
    if (!result) return;

    const question = result.query;
    const previous = currentRef.current;
    if (previous && previous.question !== question) {
      const { question: q, answer, model: by, sources } = previous;
      turnsRef.current = [...turnsRef.current, { question: q, answer, model: by, sources }].slice(-KEPT_TURNS);
      setTurns(turnsRef.current);
      update(null);
    }

    const own = (result.sourceChunkIds ?? []).flatMap((id) => {
      const index = result.candidates.findIndex((c) => c.chunk.id === id);
      return index === -1 ? [] : [{ cand: result.candidates[index], index }];
    });
    if (own.length === 0) {
      update(null);
      return;
    }
    const last = turnsRef.current[turnsRef.current.length - 1];
    // Earlier citations outside the current scope must not reach the next answer.
    const allowed = scopeRef.current;
    const carried = (last ? citedSources(last) : []).filter(
      (s) => !allowed || allowed.includes(s.cand.chunk.documentId)
    );
    const sources = mergeSources(own, carried, (s) => s.cand.chunk.id, MAX_SOURCES);

    const controller = new AbortController();
    controllerRef.current = controller;
    let state: CurrentAnswer = { question, answer: '', sources, status: 'waiting', model: '', seconds: null };
    const patch = (change: Partial<CurrentAnswer>) => {
      if (controller.signal.aborted) return;
      state = { ...state, ...change };
      update(state);
    };
    update(state);

    const run = async () => {
      const startedAt = performance.now();
      try {
        const res = await fetch('/api/v1/answer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question,
            model: modelRef.current || undefined,
            history: turnsRef.current
              .filter((t) => t.answer.trim())
              .slice(-SENT_TURNS)
              .map((t) => ({ question: t.question, answer: t.answer })),
            sources: sources.map(({ cand }) => ({
              documentName: cand.documentName,
              page: cand.chunk.pageNumber,
              content: cand.chunk.content,
            })),
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          patch({ status: res.status === 503 ? 'unavailable' : 'failed' });
          return;
        }
        patch({ status: 'streaming', model: res.headers.get('X-Veritas-Model') ?? '' });
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          patch({ answer: state.answer + value });
        }
        patch({
          status: state.answer.trim() ? 'done' : 'failed',
          seconds: (performance.now() - startedAt) / 1000,
        });
      } catch {
        patch({ status: 'failed' });
      }
    };

    // Waits out rapid re-ranking (slider drags) before starting a generation.
    const timer = setTimeout(run, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [requestKey, attempt, update]);

  const stop = useCallback(() => {
    controllerRef.current?.abort();
    if (currentRef.current) update({ ...currentRef.current, status: 'stopped' });
  }, [update]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  /** Shows a conversation that was kept earlier; without one, starts an empty conversation. */
  const open = useCallback(
    (kept: ChatTurn[] = []) => {
      controllerRef.current?.abort();
      const last = kept[kept.length - 1];
      turnsRef.current = kept.slice(0, -1);
      setTurns(turnsRef.current);
      update(last ? { ...last, status: last.answer.trim() ? 'done' : 'stopped', seconds: null } : null);
    },
    [update]
  );

  const chooseModel = useCallback((name: string) => {
    window.localStorage.setItem(MODEL_KEY, name);
    setModel(name);
  }, []);

  return { turns, current, models, model, setModel: chooseModel, stop, retry, open };
}

export type GroundedChat = ReturnType<typeof useGroundedChat>;
