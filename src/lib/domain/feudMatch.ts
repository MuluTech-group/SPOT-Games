/**
 * Family Feud answer matcher. Pure functions: no React, no database, no network.
 * Turns the text a team typed into the matching survey answer.
 */

export interface FeudAnswer {
  text: string;
  aliases: string[];
  /** Points staff typed for this answer. When missing, the points for its rank apply. */
  points?: number;
}

/** The one place that decides what an answer is worth: its own points, else the points for its rank. */
export function answerPoints(answer: Pick<FeudAnswer, 'points'>, index: number, rankPoints: readonly number[]): number {
  return typeof answer.points === 'number' && Number.isFinite(answer.points) ? answer.points : (rankPoints[index] ?? 0);
}

export interface FeudQuestion {
  /** Survey answers in rank order (index 0 is rank 1). */
  answers: FeudAnswer[];
  /** Real things that are NOT on the board but look like something that is. */
  offBoard: string[];
}

export interface FeudRow {
  /** The text typed in the box. */
  box: string;
  /** The matched answer text, or 'no match' / 'duplicate'. */
  result: string;
  /** Real rank (1 based) of the matched answer, or null. */
  rank: number | null;
  points: number;
}

export interface FeudScore {
  rows: FeudRow[];
  total: number;
}

export const DEFAULT_POINTS: readonly number[] = [20, 16, 14, 12, 10, 8, 6, 4, 2, 1];

const FILLER = new Set(
  'the a an of to be is being get getting more my your our their his her and or in on for with at book gospel saint st king prophet apostle some very really i we it them do doing go going'.split(
    ' ',
  ),
);

const ORDINALS: Record<string, string> = {
  first: '1',
  second: '2',
  third: '3',
  '1st': '1',
  '2nd': '2',
  '3rd': '3',
  i: '1',
  ii: '2',
  iii: '3',
  one: '1',
  two: '2',
  three: '3',
};

const IRREGULAR: Record<string, string> = {
  feet: 'foot',
  oxen: 'ox',
  loaves: 'loaf',
  geese: 'goose',
  teeth: 'tooth',
  men: 'man',
  women: 'woman',
  mice: 'mouse',
};

const MIN_SCORE = 0.7;

/** Reduces a word to a simple stem (plurals, -ing, trailing e, doubled letters). */
export function stem(word: string): string {
  let w = word;
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (/^\d/.test(w) || w.length < 4) return w;
  if (w.length > 5 && w.endsWith('ier')) return w.slice(0, -3) + 'y';
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (/(ch|sh|x|ss)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  if (w.length > 4 && /([^aeiouls])\1$/.test(w)) w = w.slice(0, -1);
  return w;
}

/** Cleans text into comparable words. raw=true skips stemming. */
export function tokens(text: string, raw = false): string[] {
  const cleaned = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’.]/g, '')
    .replace(/([123])([a-z]{3,})/g, (m, d: string, rest: string) => (/^(st|nd|rd)$/.test(rest) ? m : d + ' ' + rest))
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  let words = cleaned.split(' ').filter(Boolean);
  const count = words.length;
  words = words.map((w, i) =>
    i === 0 && count > 1 && ORDINALS[w] ? ORDINALS[w] : /^(1st|2nd|3rd)$/.test(w) ? ORDINALS[w] : w,
  );
  const kept = words.filter((w) => !FILLER.has(w));
  return (kept.length ? kept : words).map((w) => (raw ? w : stem(w)));
}

/** Damerau-Levenshtein distance (a swap of neighbours counts as one edit). */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/** Edits allowed by word length: <=3 none, 4 to 7 one, 8+ two. */
function allowedEdits(length: number): number {
  return length <= 3 ? 0 : length <= 7 ? 1 : 2;
}

function digitsOf(words: string[]): string {
  return words.filter((w) => /^\d+$/.test(w)).join();
}

/** Closeness of two strings from 0 (no match) to 1 (equal), within the spelling tolerance. */
function near(a: string, b: string): number {
  if (a === b) return 1;
  const longest = Math.max(a.length, b.length);
  const allowed = allowedEdits(longest);
  if (!allowed || /\d/.test(a + b)) return 0;
  if (longest <= 5 && a[0] !== b[0] && b.length !== longest) return 0;
  if (longest <= 4 && a[0] !== b[0]) return 0;
  const edits = editDistance(a, b);
  return edits <= allowed ? 1 - edits / longest : 0;
}

/** Similarity of typed words T to answer words A (0 when numbers differ). */
function similarity(typed: string[], answer: string[]): number {
  if (digitsOf(typed) !== digitsOf(answer)) return 0;
  const typedJoined = typed.join('');
  const answerJoined = answer.join('');
  if (typedJoined === answerJoined) return 1;
  const joined = near(typedJoined, answerJoined) * 0.98;
  let wordScore = 0;
  if (answer.every((a) => typed.some((t) => near(t, a)))) {
    const quality =
      answer.reduce((sum, a) => sum + Math.max(...typed.map((t) => near(t, a))), 0) / answer.length;
    const extra = typed.length - answer.length;
    if (extra <= 4) {
      wordScore = quality * (0.93 - 0.02 * Math.max(0, extra) + 0.01 * Math.min(answer.length, 4));
    }
  }
  return Math.max(joined, wordScore);
}

/** Returns the index of the matching survey answer, or null. */
export function matchOne(typed: string, question: FeudQuestion): number | null {
  const T = tokens(typed);
  const R = tokens(typed, true);
  if (!T.length) return null;
  const both = (x: string) => Math.max(similarity(T, tokens(x)), similarity(R, tokens(x, true)) * 0.995);
  const scored = question.answers
    .map((a, i) => ({ i, s: Math.max(...[a.text, ...a.aliases].map(both)) }))
    .sort((x, y) => y.s - x.s || x.i - y.i);
  if (!scored.length) return null;
  const best = scored[0];

  // A name with no number matches a numbered answer only if exactly one numbered answer has that name.
  if (best.s < MIN_SCORE && !digitsOf(T)) {
    const candidates = question.answers
      .map((a, i) => ({ i, t: tokens(a.text) }))
      .filter((o) => digitsOf(o.t) && near(T.join(''), o.t.filter((w) => !/^\d+$/.test(w)).join('')));
    if (candidates.length === 1) return candidates[0].i;
  }

  // An off-board look-alike that is at least as close wins, so there is no match.
  const offBoard = Math.max(
    0,
    ...(question.offBoard ?? []).map((r) => {
      const A = tokens(r);
      return digitsOf(A) === digitsOf(T)
        ? Math.max(near(T.join(''), A.join('')), near(R.join(''), tokens(r, true).join('')))
        : 0;
    }),
  );
  if (best.s < MIN_SCORE || offBoard >= best.s) return null;
  return best.i;
}

/** Scores one team's boxes. The box position never matters; points come from the answer's real rank. */
export function scoreTeam(
  boxes: readonly string[],
  question: FeudQuestion,
  points: readonly number[] = DEFAULT_POINTS,
): FeudScore {
  const seen = new Set<number>();
  let total = 0;
  const rows = boxes.map((box): FeudRow => {
    const idx = matchOne(box, question);
    if (idx === null) return { box, result: 'no match', rank: null, points: 0 };
    if (seen.has(idx)) return { box, result: 'duplicate', rank: idx + 1, points: 0 };
    seen.add(idx);
    const earned = answerPoints(question.answers[idx], idx, points);
    total += earned;
    return { box, result: question.answers[idx].text, rank: idx + 1, points: earned };
  });
  return { rows, total };
}
