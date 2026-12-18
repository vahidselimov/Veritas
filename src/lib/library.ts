/** What a user keeps: past conversations, saved quotes and folders. The browser and the server apply the same changes. */
import { parseCitations } from '@/lib/grounded-answer';
import type { SearchCandidateDto } from '@/types/document';

export interface StoredTurn {
  question: string;
  answer: string;
  model: string;
  sources: SearchCandidateDto[];
}

export interface Conversation {
  id: string;
  updatedAt: string;
  /** Ids of the documents the questions were limited to; empty means all. */
  scope: string[];
  turns: StoredTurn[];
}

export interface SavedQuote {
  id: string;
  savedAt: string;
  text: string;
  note: string;
  documentId: string;
  documentName: string;
  page: number;
  chunkId: string;
  /** Set when the quote is a whole answer and not a passage. */
  conversationId?: string;
}

export interface Folder {
  id: string;
  name: string;
  documentIds: string[];
}

export interface LibraryData {
  conversations: Conversation[];
  quotes: SavedQuote[];
  folders: Folder[];
}

export type LibraryChange =
  | { type: 'putConversation'; item: Conversation }
  | { type: 'putQuote'; item: SavedQuote }
  | { type: 'putFolder'; item: Folder }
  | { type: 'remove'; from: keyof LibraryData; id: string };

export const EMPTY_LIBRARY: LibraryData = { conversations: [], quotes: [], folders: [] };

const LIMITS = { conversations: 100, quotes: 500, folders: 100 } as const;
const ID = /^[\w-]{1,64}$/;

const put = <T extends { id: string }>(items: T[], item: T, limit: number) =>
  [item, ...items.filter((i) => i.id !== item.id)].slice(0, limit);

export function applyChange(data: LibraryData, change: LibraryChange): LibraryData {
  switch (change.type) {
    case 'putConversation':
      return { ...data, conversations: put(data.conversations, change.item, LIMITS.conversations) };
    case 'putQuote': {
      // Editing a note must not move the quote to the top
      const at = data.quotes.findIndex((q) => q.id === change.item.id);
      const quotes = at === -1 ? put(data.quotes, change.item, LIMITS.quotes) : data.quotes.with(at, change.item);
      return { ...data, quotes };
    }
    case 'putFolder': {
      const others = data.folders.filter((f) => f.id !== change.item.id);
      const folders = [...others, change.item].sort((a, b) => a.name.localeCompare(b.name));
      return { ...data, folders: folders.slice(0, LIMITS.folders) };
    }
    case 'remove':
      return { ...data, [change.from]: data[change.from].filter((i) => i.id !== change.id) };
  }
}

/** Every item as a change, oldest first, so applying them rebuilds the same order. */
export function asChanges(data: LibraryData): LibraryChange[] {
  return [
    ...data.conversations.toReversed().map((item) => ({ type: 'putConversation', item }) as const),
    ...data.quotes.toReversed().map((item) => ({ type: 'putQuote', item }) as const),
    ...data.folders.map((item) => ({ type: 'putFolder', item }) as const),
  ];
}

/** A source without its word boxes, which are only needed while the page is open and take most of the space. */
export function slimSource(candidate: SearchCandidateDto): SearchCandidateDto {
  const { lineBboxes: _boxes, ...chunk } = candidate.chunk;
  return { ...candidate, chunk };
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const ids = (value: unknown) => (Array.isArray(value) ? [...new Set(value.filter(isId))].slice(0, 1000) : []);
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const date = (value: unknown) =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : new Date(0).toISOString();

function parseSource(value: unknown): SearchCandidateDto | null {
  if (!isObject(value) || !isObject(value.chunk)) return null;
  const { chunk } = value;
  if (!isId(chunk.id) || !isId(chunk.documentId)) return null;
  const box = isObject(chunk.bbox) ? chunk.bbox : {};
  return {
    documentName: text(value.documentName, 300),
    denseScore: number(value.denseScore),
    sparseScore: number(value.sparseScore),
    rrfScore: number(value.rrfScore),
    chunk: {
      id: chunk.id,
      documentId: chunk.documentId,
      chunkIndex: number(chunk.chunkIndex),
      readingOrder: number(chunk.readingOrder),
      columnIndex: number(chunk.columnIndex),
      charStartIndex: number(chunk.charStartIndex),
      charEndIndex: number(chunk.charEndIndex),
      blockType: text(chunk.blockType, 40),
      pageNumber: Math.max(1, number(chunk.pageNumber)),
      content: text(chunk.content, 8000),
      bbox: { x: number(box.x), y: number(box.y), w: number(box.w), h: number(box.h) },
      tokenCount: number(chunk.tokenCount),
    },
  };
}

function parseTurn(value: unknown): StoredTurn | null {
  if (!isObject(value) || !text(value.question, 1000)) return null;
  return {
    question: text(value.question, 1000),
    answer: text(value.answer, 20_000),
    model: text(value.model, 100),
    sources: (Array.isArray(value.sources) ? value.sources : []).slice(0, 8).flatMap((s) => parseSource(s) ?? []),
  };
}

/** Reads a change from a request or an older file. Null when it is not one. */
export function parseChange(value: unknown): LibraryChange | null {
  if (!isObject(value)) return null;
  if (value.type === 'remove') {
    const known = value.from === 'conversations' || value.from === 'quotes' || value.from === 'folders';
    return known && isId(value.id) ? { type: 'remove', from: value.from as keyof LibraryData, id: value.id } : null;
  }
  const { item } = value;
  if (!isObject(item) || !isId(item.id)) return null;
  switch (value.type) {
    case 'putConversation': {
      const turns = (Array.isArray(item.turns) ? item.turns : []).slice(-21).flatMap((t) => parseTurn(t) ?? []);
      if (turns.length === 0) return null;
      return { type: 'putConversation', item: { id: item.id, updatedAt: date(item.updatedAt), scope: ids(item.scope), turns } };
    }
    case 'putQuote': {
      if (!isId(item.documentId) || !text(item.text, 1)) return null;
      const quote: SavedQuote = {
        id: item.id,
        savedAt: date(item.savedAt),
        text: text(item.text, 20_000),
        note: text(item.note, 4000),
        documentId: item.documentId,
        documentName: text(item.documentName, 300),
        page: Math.max(1, number(item.page)),
        chunkId: isId(item.chunkId) ? item.chunkId : '',
      };
      return { type: 'putQuote', item: isId(item.conversationId) ? { ...quote, conversationId: item.conversationId } : quote };
    }
    case 'putFolder': {
      const name = text(item.name, 60).trim();
      return name ? { type: 'putFolder', item: { id: item.id, name, documentIds: ids(item.documentIds) } } : null;
    }
    default:
      return null;
  }
}

/** Reads a stored library, dropping whatever is damaged. */
export function parseLibrary(raw: string | null): LibraryData {
  let stored: unknown;
  try {
    stored = JSON.parse(raw ?? 'null');
  } catch {
    return EMPTY_LIBRARY;
  }
  if (!isObject(stored)) return EMPTY_LIBRARY;
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const changes = [
    ...list(stored.conversations).toReversed().map((item) => ({ type: 'putConversation', item })),
    ...list(stored.quotes).toReversed().map((item) => ({ type: 'putQuote', item })),
    ...list(stored.folders).map((item) => ({ type: 'putFolder', item })),
  ];
  return changes.reduce<LibraryData>((data, raw) => {
    const change = parseChange(raw);
    return change ? applyChange(data, change) : data;
  }, EMPTY_LIBRARY);
}

/** Numbers of the sources an answer really cites, in order. */
export function citedNumbers(answer: string, sourceCount: number): number[] {
  const cited = parseCitations(answer, sourceCount).flatMap((s) => (s.type === 'citation' ? [s.index] : []));
  return [...new Set(cited)].sort((a, b) => a - b);
}

/** The answer with the passages it cites, ready to paste into a text. */
export function formatWithSources(turn: Pick<StoredTurn, 'answer' | 'sources'>, label: { sources: string; page: string }): string {
  const numbers = citedNumbers(turn.answer, turn.sources.length);
  const lines = numbers.map((n) => {
    const { documentName, chunk } = turn.sources[n - 1];
    return `[${n}] ${documentName}, ${label.page} ${chunk.pageNumber}: “${chunk.content.replace(/\s+/g, ' ').trim()}”`;
  });
  return [turn.answer.trim(), ...(lines.length > 0 ? [`${label.sources}:\n${lines.join('\n')}`] : [])].join('\n\n');
}

/** Conversations grouped by calendar day, newest first. `daysAgo` is counted in the reader's time zone. */
export function groupByDay(conversations: Conversation[], now = new Date()) {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = new Map<number, Conversation[]>();
  for (const c of [...conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const day = startOfDay(new Date(c.updatedAt));
    days.set(day, [...(days.get(day) ?? []), c]);
  }
  return [...days].map(([day, items]) => ({
    date: new Date(day),
    daysAgo: Math.round((startOfDay(now) - day) / 86_400_000),
    items,
  }));
}

/** crypto.randomUUID exists only on HTTPS and localhost; this works on a plain address too. */
export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
