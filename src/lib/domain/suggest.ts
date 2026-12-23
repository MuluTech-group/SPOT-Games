/**
 * Suggestions while typing (T19). Pure functions: no React, no database, no network.
 * Suggestions come from a broad word list only, never from a question's answers,
 * and are ordered alphabetically so nothing hints at what is on the board.
 */

/** Default number of letters that must be typed before suggestions appear. */
export const DEFAULT_MIN_LETTERS = 2;

/** Default maximum number of suggestions. */
export const DEFAULT_MAX_SUGGESTIONS = 4;

/** Lower-cases, strips accents and collapses whitespace. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Removes a leading number such as "1 " or "2. " (for example "1 Apple"). */
function stripLeadingNumber(text: string): string {
  return text.replace(/^\d+[\s.):-]*/, '');
}

/** Counts the letters (and digits) in the typed text, ignoring spaces and punctuation. */
export function typedLength(typed: string): number {
  return normalizeText(typed).replace(/[^\p{L}\p{N}]/gu, '').length;
}

function byAlphabet(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Returns up to `max` suggestions for `typed`.
 * Words that start with the typed text come first, then words in which a later
 * word starts with it. Each group is sorted alphabetically. Duplicates are removed.
 * A leading number on a word (such as "1 Apple") is skipped when matching.
 */
export function suggest(typed: string, words: readonly string[], max = DEFAULT_MAX_SUGGESTIONS): string[] {
  const query = normalizeText(typed);
  if (!query || max <= 0) return [];

  const starts: string[] = [];
  const later: string[] = [];
  const seen = new Set<string>();

  for (const word of words) {
    if (typeof word !== 'string') continue;
    const display = word.trim();
    if (!display) continue;
    const key = normalizeText(display);
    if (seen.has(key)) continue;

    const full = key;
    const withoutNumber = stripLeadingNumber(full);
    let group: 0 | 1 | 2 = 0;
    if (full.startsWith(query) || withoutNumber.startsWith(query)) {
      group = 1;
    } else {
      const parts = withoutNumber.split(' ');
      if (parts.slice(1).some((part) => part.startsWith(query))) group = 2;
    }
    if (group === 0) continue;
    seen.add(key);
    (group === 1 ? starts : later).push(display);
  }

  starts.sort(byAlphabet);
  later.sort(byAlphabet);
  return [...starts, ...later].slice(0, max);
}
