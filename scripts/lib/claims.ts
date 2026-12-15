/** Splits generated answers into single claims, so each one can be checked against its source. */
import { parseCitations } from '../../src/lib/grounded-answer';

export interface Claim {
  text: string;
  /** 1-based source numbers; empty when the sentence cites nothing. */
  cited: number[];
}

/** Marks a citation inside the text while sentences are cut; never appears in an answer. */
const MARK = '\u0001';
/** A full stop after a short form or a lone letter does not end a sentence. */
const SENTENCE_END = /(?<!\b(?:e\.g|i\.e|etc|vs|Dr|Fig|No|[A-Z]))([.!?])(?=\s|$)/g;

export function splitClaims(answer: string, sourceCount: number): Claim[] {
  const claims: Claim[] = [];
  for (const line of answer.split('\n')) {
    const cited: number[] = [];
    const marked = parseCitations(line.replace(/^\s*(?:[-*•]|\d+\.)\s+/, ''), sourceCount)
      .map((s) => (s.type === 'text' ? s.text : `${MARK}${cited.push(s.index) - 1}${MARK}`))
      .join('');

    for (const part of marked.replace(SENTENCE_END, '$1\n').split('\n')) {
      const own: number[] = [];
      const text = part
        .replace(new RegExp(`\\s*${MARK}(\\d+)${MARK}`, 'g'), (_, i) => (own.push(cited[Number(i)]), ''))
        .trim();
      const previous = claims[claims.length - 1];
      if (/[\p{L}\p{N}]/u.test(text)) claims.push({ text, cited: own });
      // "Claim. [2]" puts the number after the full stop: it belongs to the sentence before.
      else if (own.length > 0 && previous) previous.cited.push(...own);
    }
  }
  return claims;
}

const REFUSALS = [
  /\b(?:sources?|passages?|documents?|text)\b[^.]{0,40}\b(?:do|does|did)(?: not|n't)\b[^.]{0,20}\b(?:contain|provide|mention|include|specify|explain|discuss|address|state|describe|cover|say|have|answer)\b/i,
  /\bnone of the\b[^.]{0,20}\b(?:sources?|passages?)\b/i,
  /\bno (?:information|mention|details?)\b[^.]{0,40}\b(?:sources?|passages?)\b/i,
];

export const isRefusal = (text: string) => REFUSALS.some((pattern) => pattern.test(text));
