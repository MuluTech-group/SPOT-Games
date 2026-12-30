import { findBook, formatReference, parseReference, referenceExists, type BibleReference } from '../../lib/domain/bible';
import { EMOJI_LEVELS, CHOICES, meaningProblem, toList } from '../emoji-host/emojiData';
import { BONUS_CHOICES } from '../../lib/domain/bonusRound';
import { MAX_STAT_LENGTH } from '../family-feud-host/feudData';
import { verseWords } from '../verse-panel/verseCheck';
import type { VerseItem } from '../verse-panel/verseData';

/**
 * The checks the question editor applies when staff save a question (T51, #120).
 * The Family Feud, emoji and verse imports and the backup restore use these same
 * functions, so an import can never store a value the editor would refuse.
 *
 * The editor has no character length limits on question text, so none are applied here.
 */

export const FEUD_MULTIPLIERS: readonly number[] = [1, 2, 3];

const VALID_ID = /^[^.#$/[\]]+$/;

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function show(v: unknown): string {
  if (typeof v === 'string') return JSON.stringify(v);
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

// ---------------------------------------------------------------------------
// Family Feud
// ---------------------------------------------------------------------------

/**
 * Multiplier rule of the editor: 1, 2 or 3. A missing multiplier means 1.
 * Returns the multiplier, or null when the value is refused.
 */
export function feudMultiplier(value: unknown): number | null {
  if (value === undefined || value === null) return 1;
  return typeof value === 'number' && FEUD_MULTIPLIERS.includes(value) ? value : null;
}

/** Longest counting rule shown with a Family Feud question (#319). */
export const MAX_RULE_LENGTH = 160;

/** What is wrong with a question's "rule" (#319), or null. Missing, null or empty means no rule. */
export function ruleProblem(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return '"rule" must be text, got ' + show(value) + '.';
  const length = value.trim().length;
  return length > MAX_RULE_LENGTH ? '"rule" can have at most ' + MAX_RULE_LENGTH + ' characters, this one has ' + length + '.' : null;
}

/** What is wrong with an answer's "stat" (#261), or null. Text, because the units differ. */
export function statProblem(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return '"stat" must be text in quotes, like "38%", got ' + show(value) + '.';
  const length = value.trim().length;
  return length > MAX_STAT_LENGTH ? '"stat" can have at most ' + MAX_STAT_LENGTH + ' characters, this one has ' + length + '.' : null;
}

export interface FeudQuestionCheck {
  /** Id as stored (may be empty when the caller generates one). */
  id: string;
  text: string;
  multiplier: unknown;
  answers: readonly { text: string; points?: unknown; stat?: unknown }[];
}

/**
 * Same rules as validateFeudQuestion in the editor, on raw values:
 * id characters, question text, at least one answer, multiplier 1, 2 or 3,
 * answer points a number of 0 or more. More than MAX_BOXES answers is only a
 * warning in the editor, so it is not refused here.
 */
export function checkFeudQuestion(
  q: FeudQuestionCheck,
  label: string,
  options: { skipTextAnswersAndId?: boolean } = {},
): string[] {
  const errors: string[] = [];
  // The Family Feud import already reports these three with its own messages.
  const skip = options.skipTextAnswersAndId === true;
  if (!skip && q.id && !VALID_ID.test(q.id)) errors.push(label + ': id "' + q.id + '" contains an invalid character (id).');
  if (!skip && !q.text) errors.push(label + ': "text" is required (text).');
  if (!skip && q.answers.length === 0) errors.push(label + ': needs at least one answer (answers).');
  if (feudMultiplier(q.multiplier) === null) {
    errors.push(label + ': "multiplier" must be 1, 2 or 3, got ' + show(q.multiplier) + ' (multiplier).');
  }
  q.answers.forEach((a, i) => {
    const problem = statProblem(a.stat);
    if (problem) errors.push(label + ', answer ' + (i + 1) + ' ("' + a.text + '"): ' + problem);
    const p = a.points;
    if (p === undefined || p === null) return;
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0) {
      errors.push(label + ', answer ' + (i + 1) + ': "points" must be a number of 0 or more, got ' + show(p) + ' (points).');
    }
  });
  return errors;
}

/** Checks stored Family Feud content (a map keyed by id, or a list) as a backup holds it. */
export function checkStoredFeud(raw: unknown, where = 'Family Feud'): string[] {
  if (raw === undefined || raw === null) return [];
  if (!isObject(raw) && !Array.isArray(raw)) return [where + ': the questions are not a list or object.'];
  const entries: [string, unknown][] = Array.isArray(raw)
    ? raw.map((v, i) => [String(i), v])
    : Object.entries(raw as Record<string, unknown>);
  const errors: string[] = [];
  for (const [key, value] of entries) {
    const label = where + ' question "' + (isObject(value) && typeof value.id === 'string' ? value.id : key) + '"';
    if (!isObject(value)) {
      errors.push(label + ': must be an object.');
      continue;
    }
    const id = Array.isArray(raw) ? (typeof value.id === 'string' ? value.id : '') : key;
    const ruleIssue = ruleProblem(value.rule);
    if (ruleIssue) errors.push(label + ': ' + ruleIssue);
    const answers = toList<unknown>(value.answers)
      .map((a) => (typeof a === 'string' ? { text: a.trim() } : a))
      .filter((a): a is Record<string, unknown> => isObject(a) && typeof a.text === 'string' && a.text.trim() !== '')
      .map((a) => ({ text: String(a.text), points: a.points, stat: a.stat }));
    errors.push(
      ...checkFeudQuestion(
        { id, text: typeof value.text === 'string' ? value.text.trim() : '', multiplier: value.multiplier, answers },
        label,
      ),
    );
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Emoji
// ---------------------------------------------------------------------------

function isChoice(v: unknown): boolean {
  return typeof v === 'string' && (CHOICES as readonly string[]).includes(v);
}

/**
 * Field rules of the emoji editor (the same as validateEmojiContent): id present and
 * valid, level in the list, emojis not empty, exactly four non-empty options A-D,
 * answer one of A-D. Duplicate ids are checked by the caller.
 */
export function checkEmojiQuestion(raw: unknown, label: string): string[] {
  if (!isObject(raw)) return [label + ': must be an object.'];
  const errors: string[] = [];
  const q = raw;
  const id = typeof q.id === 'string' || typeof q.id === 'number' ? String(q.id).trim() : '';
  if (!id) errors.push(label + ': missing id.');
  else if (/[.#$/[\]]/.test(id)) errors.push(label + ': id contains an invalid character.');

  const level = typeof q.level === 'string' ? q.level.trim().toLowerCase() : '';
  if (!(EMOJI_LEVELS as readonly string[]).includes(level)) {
    errors.push(label + ': level must be easy, medium, hard, extreme, riddle or orthodox.');
  }

  const emojis = typeof q.emojis === 'string' ? q.emojis.trim() : '';
  if (!emojis) errors.push(label + ': emojis must not be empty.');

  const options: Record<string, string> = { A: '', B: '', C: '', D: '' };
  let optionCount = 0;
  const rawOptions = q.options;
  if (Array.isArray(rawOptions)) {
    optionCount = rawOptions.length;
    CHOICES.forEach((c, i) => {
      const v: unknown = rawOptions[i];
      options[c] = typeof v === 'string' ? v.trim() : '';
    });
  } else if (isObject(rawOptions)) {
    const keys = Object.keys(rawOptions);
    optionCount = keys.length;
    if (keys.some((k) => !(CHOICES as readonly string[]).includes(k))) optionCount = -1;
    CHOICES.forEach((c) => {
      const v = rawOptions[c];
      options[c] = typeof v === 'string' ? v.trim() : '';
    });
  }
  if (optionCount !== 4) errors.push(label + ': must have exactly four options (A, B, C, D).');
  else if (CHOICES.some((c) => !options[c])) errors.push(label + ': every option A-D must be a non-empty text.');

  const answer = typeof q.answer === 'string' ? q.answer.trim().toUpperCase() : '';
  if (!isChoice(answer)) errors.push(label + ': answer must be one of A, B, C, D.');

  const meaningIssue = meaningProblem(q.meaning);
  if (meaningIssue) errors.push(label + ': ' + meaningIssue);
  return errors;
}

export function emojiId(raw: unknown): string {
  if (!isObject(raw)) return '';
  return typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id).trim() : '';
}

/** Checks stored emoji content (a list or a map) as a backup holds it. */
export function checkStoredEmoji(raw: unknown, where = 'Emoji'): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) && !isObject(raw)) return [where + ': the questions are not a list.'];
  const errors: string[] = [];
  const seen = new Set<string>();
  toList<unknown>(raw).forEach((q, i) => {
    const label = where + ' question ' + (i + 1) + (emojiId(q) ? ' ("' + emojiId(q) + '")' : '');
    errors.push(...checkEmojiQuestion(q, label));
    const id = emojiId(q);
    if (id && seen.has(id)) errors.push(label + ': duplicate id "' + id + '".');
    seen.add(id);
  });
  return errors;
}

// ---------------------------------------------------------------------------
// Unscramble the verse
// ---------------------------------------------------------------------------

/** Checks one verse and returns it, or adds to `errors`. */
export function checkVerse(raw: Record<string, unknown>, label: string, errors: string[]): VerseItem | null {
  const before = errors.length;
  const number = Number(raw.number);
  const book = typeof raw.book === 'string' ? findBook(raw.book) : null;
  const ref: BibleReference = { book: book?.name ?? '', chapter: Number(raw.chapter), verse: Number(raw.verse) };
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  if (!Number.isInteger(number) || number < 1) errors.push(label + ': the number must be a whole number of at least 1.');
  if (!book) errors.push(label + ': the book is not in the list of books.');
  else if (!referenceExists(ref)) errors.push(label + ': ' + formatReference(ref) + ' does not exist.');
  if (verseWords(text).length < 2) errors.push(label + ': the text is missing.');

  const alsoAccept: BibleReference[] = [];
  for (const other of Array.isArray(raw.alsoAccept) ? raw.alsoAccept : []) {
    const o = (other ?? {}) as Record<string, unknown>;
    const parsed =
      typeof other === 'string' ? parseReference(other) : parseReference(`${o.book} ${o.chapter}:${o.verse}`);
    if (parsed) alsoAccept.push(parsed);
    else errors.push(label + ': one of the other references does not exist.');
  }
  if (errors.length > before) return null;
  return { number, ...ref, text, alsoAccept, translation: typeof raw.translation === 'string' ? raw.translation.trim() : '' };
}

export function repeatedVerseNumbers(verses: readonly VerseItem[]): string[] {
  const seen = new Set<number>();
  return verses.filter((v) => seen.size === seen.add(v.number).size).map((v) => `Number ${v.number} is used twice.`);
}

/** Checks stored verses (content/verse) as a backup holds them. */
export function checkStoredVerses(raw: unknown): string[] {
  // Backups from before the numbered list hold one verse, which the game no longer reads.
  if (raw === undefined || raw === null || (isObject(raw) && 'reference' in raw)) return [];
  if (!Array.isArray(raw) && !isObject(raw)) return ['Verses: must be a list.'];
  const errors: string[] = [];
  const verses = toList<unknown>(raw).flatMap((v, i) => checkVerse(isObject(v) ? v : {}, 'Verse ' + (i + 1), errors) ?? []);
  return [...errors, ...repeatedVerseNumbers(verses)];
}

// ---------------------------------------------------------------------------
// Bonus round (#208)
// ---------------------------------------------------------------------------

/** A question must be read in 2 or 3 seconds, so the bonus round is the only game with length limits. */
export const BONUS_QUESTION_MAX = 90;
export const BONUS_CHOICE_MAX = 30;

/** Field rules of the bonus question editor. Duplicate ids are checked by the caller. */
export function checkBonusQuestion(raw: unknown, label: string): string[] {
  if (!isObject(raw)) return [label + ': must be an object.'];
  const errors: string[] = [];
  const id = emojiId(raw);
  if (!id) errors.push(label + ': missing id.');
  else if (!VALID_ID.test(id)) errors.push(label + ': id contains an invalid character.');

  const question = typeof raw.question === 'string' ? raw.question.trim() : '';
  if (!question) errors.push(label + ': the question is empty.');
  else if (question.length > BONUS_QUESTION_MAX) {
    errors.push(label + ': the question has ' + question.length + ' letters, at most ' + BONUS_QUESTION_MAX + ' fit.');
  }

  const choices = isObject(raw.choices) ? raw.choices : {};
  const texts = BONUS_CHOICES.map((c) => (typeof choices[c] === 'string' ? (choices[c] as string).trim() : ''));
  if (Object.keys(choices).length !== 4 || texts.some((t) => !t)) errors.push(label + ': needs four choices, A, B, C and D.');
  else if (new Set(texts.map((t) => t.toLowerCase())).size < 4) errors.push(label + ': two choices are the same.');
  texts.forEach((t, i) => {
    if (t.length > BONUS_CHOICE_MAX) {
      errors.push(label + ': choice ' + BONUS_CHOICES[i] + ' has ' + t.length + ' letters, at most ' + BONUS_CHOICE_MAX + ' fit.');
    }
  });

  if (!(BONUS_CHOICES as readonly unknown[]).includes(raw.answer)) errors.push(label + ': answer must be one of A, B, C, D.');
  return errors;
}

/** Checks a list of bonus questions, as imported or as a backup holds it. */
export function checkStoredBonus(raw: unknown, where = 'Bonus round'): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) && !isObject(raw)) return [where + ': the questions are not a list.'];
  const errors: string[] = [];
  const seen = new Set<string>();
  toList<unknown>(raw).forEach((q, i) => {
    const id = emojiId(q);
    const label = where + ' question ' + (i + 1) + (id ? ' ("' + id + '")' : '');
    errors.push(...checkBonusQuestion(q, label));
    if (id && seen.has(id)) errors.push(label + ': duplicate id "' + id + '".');
    seen.add(id);
  });
  return errors;
}
