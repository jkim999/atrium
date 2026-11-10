/**
 * Matching for the command palette. Three tiers, strongest first:
 *   prefix      — the text starts with the query
 *   word        — every word of the query starts a word of the text, in order
 *   subsequence — the query's letters appear in order, scored by how contiguous they are
 * Pure functions; ordering between equal matches is the caller's business.
 */

export const TIER = { prefix: 3, word: 2, subsequence: 1 } as const;
export type Tier = (typeof TIER)[keyof typeof TIER];

/** `score` only separates subsequence matches: 1 is one unbroken run, towards 0 is scattered. */
export type TextMatch = { tier: Tier; score: number };

/** Letters may spread out, but not across the whole text: beyond this span a match is noise. */
const maxSpan = (letters: number) => letters * 2 + 8;

export function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Start offsets of each word: after whitespace or punctuation, and at the first character. */
function wordStarts(text: string): number[] {
  const starts: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const here = /[\p{L}\p{N}]/u.test(text[i] ?? '');
    const before = i > 0 && /[\p{L}\p{N}]/u.test(text[i - 1] ?? '');
    if (here && !before) starts.push(i);
  }
  return starts;
}

function matchesWords(queryWords: readonly string[], text: string): boolean {
  const starts = wordStarts(text);
  let from = 0;
  for (const word of queryWords) {
    const at = starts.findIndex((start, index) => index >= from && text.startsWith(word, start));
    if (at < 0) return false;
    from = at + 1;
  }
  return true;
}

/** Greedy walk from `start`; returns the end offset and how many letters followed their predecessor directly. */
function walk(letters: string, text: string, start: number): { end: number; adjacent: number } | null {
  let at = start;
  let adjacent = 0;
  for (let i = 1; i < letters.length; i += 1) {
    const next = text.indexOf(letters[i] as string, at + 1);
    if (next < 0) return null;
    if (next === at + 1) adjacent += 1;
    at = next;
  }
  return { end: at, adjacent };
}

function subsequenceScore(letters: string, text: string): number | null {
  let best: number | null = null;
  for (let start = text.indexOf(letters[0] as string); start >= 0; start = text.indexOf(letters[0] as string, start + 1)) {
    const found = walk(letters, text, start);
    if (!found) break; // no later start can succeed either
    const span = found.end - start + 1;
    if (span > maxSpan(letters.length)) continue;
    const contiguity = letters.length === 1 ? 1 : found.adjacent / (letters.length - 1);
    const score = contiguity * 0.8 + (letters.length / span) * 0.2;
    if (best === null || score > best) best = score;
  }
  return best;
}

/** How `query` matches `text`, or null. Case-insensitive; an empty query matches nothing. */
export function matchText(query: string, text: string): TextMatch | null {
  const q = normalise(query);
  const t = normalise(text);
  if (q === '' || t === '') return null;
  if (t.startsWith(q)) return { tier: TIER.prefix, score: 1 };
  if (matchesWords(q.split(' '), t)) return { tier: TIER.word, score: 1 };
  const score = subsequenceScore(q.replace(/ /g, ''), t);
  return score === null ? null : { tier: TIER.subsequence, score };
}
