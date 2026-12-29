/**
 * A puzzle is always one line, in the order it was typed (#248), also with many emojis.
 * The line gets smaller by the number of characters that people see (graphemes); a space
 * counts as about a quarter of an emoji.
 */

const SPACE_WEIGHT = 0.25;

export function graphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment);
  }
  return [...text];
}

const isSpace = (g: string) => /^\s+$/.test(g);

/** Weighted width in emoji units: an emoji counts 1, a space about 0.25. */
export function emojiWeight(text: string): number {
  return graphemes(text).reduce((sum, g) => sum + (isSpace(g) ? SPACE_WEIGHT : 1), 0);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The puzzle as one line with its spaces kept, and its width in emojis (at least 1) for the font size. */
export function emojiLine(text: string): { line: string; count: number } {
  const line = text.trim().replace(/[\r\n]+/g, ' ');
  return { line, count: round2(Math.max(emojiWeight(line), 1)) };
}
