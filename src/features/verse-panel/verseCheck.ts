/**
 * Compares the text a team typed with its verse. Pure functions: no database.
 * Upper and lower case, punctuation, extra spaces and line breaks never matter.
 */

/** Words with at least this many letters may have one wrong, missing or extra letter. */
const TYPO_MIN_LETTERS = 5;

/** The words of a text. Hyphens and apostrophes inside a word are dropped: "to-morrow" is "tomorrow". */
export function verseWords(text: string): string[] {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(\p{L})[-\u2010\u2011'\u2018\u2019\u02bc`](?=\p{L})/gu, '$1')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** True when one letter was changed, added or left out (or nothing at all). */
function atMostOneLetterOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  const restA = a.slice(start);
  const restB = b.slice(start);
  if (restA.length === restB.length) return restA.slice(1) === restB.slice(1);
  return restA.length > restB.length ? restA.slice(1) === restB : restB.slice(1) === restA;
}

function sameWord(typed: string, target: string): boolean {
  return typed === target || (target.length >= TYPO_MIN_LETTERS && atMostOneLetterOff(typed, target));
}

/**
 * True when the typed text has every word of the verse in the right order.
 * A missing, extra or swapped word is wrong. One word written as two, or two as
 * one ("for ever" and "forever"), is accepted.
 */
export function textMatches(typedText: string, verseText: string): boolean {
  const typed = verseWords(typedText);
  const target = verseWords(verseText);
  if (target.length === 0) return false;
  // reached[j]: the first i typed words can be read as the first j words of the verse.
  const reached = Array.from({ length: typed.length + 1 }, () => new Array<boolean>(target.length + 1).fill(false));
  reached[0][0] = true;
  for (let i = 0; i <= typed.length; i++) {
    for (let j = 0; j <= target.length; j++) {
      if (!reached[i][j]) continue;
      if (i < typed.length && j < target.length && sameWord(typed[i], target[j])) reached[i + 1][j + 1] = true;
      if (i + 1 < typed.length && j < target.length && typed[i] + typed[i + 1] === target[j]) reached[i + 2][j + 1] = true;
      if (i < typed.length && j + 1 < target.length && typed[i] === target[j] + target[j + 1]) reached[i + 1][j + 2] = true;
    }
  }
  return reached[typed.length][target.length];
}

export type VerseWordState = 'ok' | 'moved' | 'extra';

export interface VerseComparison {
  /** Short text for the host: "All words right", "Same words, different order", ... */
  label: string;
  /** The words as the team typed them. */
  words: { raw: string; state: VerseWordState }[];
  missing: string[];
}

/** Marks the differences for the host: words out of place, words that don't belong, and missing words. */
export function compareVerse(typedText: string, verseText: string): VerseComparison {
  const raws = typedText.trim().split(/\s+/).filter(Boolean);
  if (textMatches(typedText, verseText)) {
    return { label: 'All words right', words: raws.map((raw) => ({ raw, state: 'ok' })), missing: [] };
  }
  const typed = verseWords(typedText);
  const target = verseWords(verseText);

  // Longest run of words in the right order (not necessarily next to each other).
  const longest = Array.from({ length: typed.length + 1 }, () => new Array<number>(target.length + 1).fill(0));
  for (let i = typed.length - 1; i >= 0; i--) {
    for (let j = target.length - 1; j >= 0; j--) {
      longest[i][j] = sameWord(typed[i], target[j])
        ? longest[i + 1][j + 1] + 1
        : Math.max(longest[i + 1][j], longest[i][j + 1]);
    }
  }
  const states = typed.map<VerseWordState>(() => 'extra');
  const left = new Set(target.keys());
  for (let i = 0, j = 0; i < typed.length && j < target.length; ) {
    if (sameWord(typed[i], target[j])) {
      states[i] = 'ok';
      left.delete(j);
      i += 1;
      j += 1;
    } else if (longest[i + 1][j] >= longest[i][j + 1]) i += 1;
    else j += 1;
  }
  typed.forEach((word, i) => {
    if (states[i] === 'ok') return;
    const match = [...left].find((j) => sameWord(word, target[j]));
    if (match === undefined) return;
    states[i] = 'moved';
    left.delete(match);
  });

  const extra = states.filter((s) => s === 'extra').length;
  const missing = [...left].map((j) => target[j]);
  let next = 0;
  const words = raws.map((raw) => {
    const count = verseWords(raw).length;
    const own = states.slice(next, next + count);
    next += count;
    return { raw, state: own.includes('extra') ? 'extra' : own.includes('moved') ? 'moved' : 'ok' } as const;
  });
  const label =
    extra === 0 && missing.length === 0
      ? 'Same words, different order'
      : `Different words: ${missing.length} missing, ${extra} extra`;
  return { label, words, missing };
}
