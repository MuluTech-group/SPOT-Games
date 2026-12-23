/**
 * T43 (#103): lay out the emoji row of the projector view so long rows are not
 * cut off at the left and right. Counts the characters people see (graphemes),
 * counts a space as about a quarter of an emoji, and splits rows of more than
 * 8 emojis into two rows.
 */

export interface EmojiLayout {
  /** One row, or two rows for more than 8 emojis. */
  rows: string[];
  /** Weighted count of the longest row (a space counts 0.25), at least 1. */
  count: number;
}

const SPACE_WEIGHT = 0.25;
export const TWO_ROW_THRESHOLD = 8;

export function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment);
  }
  return [...text];
}

const isSpace = (g: string) => /^\s+$/.test(g);

/** Number of emojis (graphemes that are not spaces). */
export function emojiCount(text: string): number {
  return graphemes(text).filter((g) => !isSpace(g)).length;
}

/** Weighted width in emoji units: an emoji counts 1, a space about 0.25. */
export function emojiWeight(text: string): number {
  return graphemes(text).reduce((sum, g) => sum + (isSpace(g) ? SPACE_WEIGHT : 1), 0);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function layoutEmojis(text: string): EmojiLayout {
  const trimmed = text.trim();
  const g = graphemes(trimmed);
  const total = g.filter((x) => !isSpace(x)).length;
  if (total <= TWO_ROW_THRESHOLD) {
    return { rows: [trimmed], count: round2(Math.max(emojiWeight(trimmed), 1)) };
  }

  // Prefer a break at a space (keeps groups together), else break between emojis.
  const spaceBreaks: number[] = [];
  const anyBreaks: number[] = [];
  for (let i = 1; i < g.length - 1; i++) {
    if (isSpace(g[i])) spaceBreaks.push(i);
    else anyBreaks.push(i);
  }
  const candidates = spaceBreaks.length ? spaceBreaks : anyBreaks;
  let best: { rows: [string, string]; widest: number; diff: number } | null = null;
  for (const i of candidates) {
    // At a space the space is dropped; between two emojis nothing is dropped.
    const a = g.slice(0, i).join('').trim();
    const b = g.slice(isSpace(g[i]) ? i + 1 : i).join('').trim();
    if (!a || !b) continue;
    const wa = emojiWeight(a);
    const wb = emojiWeight(b);
    const widest = Math.max(wa, wb);
    const diff = Math.abs(wa - wb);
    if (!best || widest < best.widest - 1e-9 || (Math.abs(widest - best.widest) < 1e-9 && diff < best.diff)) {
      best = { rows: [a, b], widest, diff };
    }
  }
  if (!best) return { rows: [trimmed], count: round2(Math.max(emojiWeight(trimmed), 1)) };
  return { rows: best.rows, count: round2(Math.max(best.widest, 1)) };
}
