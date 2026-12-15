/** Makes a repeatable corpus of any size, for measuring speed only. The text has no meaning. */
import type { DocumentChunkDto } from '@/types/document';

const CHUNKS_PER_DOCUMENT = 200;
const CHUNKS_PER_PAGE = 5;

/** Small seeded generator (mulberry32), so every run measures the same corpus. */
export function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const uuid = (kind: number, n: number) =>
  `${kind.toString(16).padStart(8, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/**
 * Draws words by Zipf's law, as in real text. Like the function words of a language, 100 filler words
 * are the most common; `words` come right after them, so questions built from those match many passages.
 */
export function syntheticCorpus(size: number, words: string[], seed = 1): Array<{ chunk: DocumentChunkDto; documentName: string }> {
  const random = seededRandom(seed);
  const syllables = ['ba', 'cor', 'den', 'fi', 'gra', 'hul', 'im', 'jo', 'kel', 'lum', 'mar', 'nis', 'or', 'pra', 'qui', 'ros', 'sel', 'tan', 'ul', 'ver'];
  const rare = Array.from({ length: 12_000 }, () =>
    Array.from({ length: 2 + Math.floor(random() * 3) }, () => syllables[Math.floor(random() * syllables.length)]).join('')
  );
  const vocabulary = [...new Set([...rare.slice(0, 100), ...words, ...rare])];
  const logSize = Math.log(vocabulary.length);
  const word = () => vocabulary[Math.floor(Math.exp(random() * logSize)) - 1];

  return Array.from({ length: size }, (_, i) => {
    const documentIndex = Math.floor(i / CHUNKS_PER_DOCUMENT);
    const chunkIndex = i % CHUNKS_PER_DOCUMENT;
    const slot = chunkIndex % CHUNKS_PER_PAGE;
    const content = `${Array.from({ length: 45 + Math.floor(random() * 40) }, word).join(' ')}.`;
    const bbox = { x: 0.08, y: 0.06 + slot * 0.18, w: 0.84, h: 0.14 };
    return {
      documentName: `bench-${documentIndex}.pdf`,
      chunk: {
        id: uuid(2, i),
        documentId: uuid(1, documentIndex),
        chunkIndex,
        pageNumber: Math.floor(chunkIndex / CHUNKS_PER_PAGE) + 1,
        columnIndex: 0,
        readingOrder: chunkIndex,
        charStartIndex: 0,
        charEndIndex: content.length,
        blockType: 'paragraph',
        content,
        bbox,
        lineBboxes: Array.from({ length: 4 }, (_, line) => ({
          ...bbox,
          y: bbox.y + line * 0.035,
          h: 0.03,
          charStart: Math.floor((line * content.length) / 4),
          charEnd: Math.floor(((line + 1) * content.length) / 4),
        })),
        tokenCount: Math.ceil(content.length / 4),
      },
    };
  });
}
