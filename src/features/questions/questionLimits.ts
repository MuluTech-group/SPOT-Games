import { EMOJI_LEVELS, CHOICES, toList } from '../emoji-host/emojiData';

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

export interface FeudQuestionCheck {
  /** Id as stored (may be empty when the caller generates one). */
  id: string;
  text: string;
  multiplier: unknown;
  answers: readonly { text: string; points?: unknown }[];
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
    const answers = toList<unknown>(value.answers)
      .map((a) => (typeof a === 'string' ? { text: a.trim() } : a))
      .filter((a): a is Record<string, unknown> => isObject(a) && typeof a.text === 'string' && a.text.trim() !== '')
      .map((a) => ({ text: String(a.text), points: a.points }));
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
// Scrambled verse
// ---------------------------------------------------------------------------

/** Rule of the verse editor: both the reference and the verse text are required. */
export function checkVerse(reference: unknown, text: unknown, label: string): string[] {
  const ref = typeof reference === 'string' ? reference.trim() : '';
  const t = typeof text === 'string' ? text.trim() : '';
  if (!ref || !t) return [label + ': both "reference" and "text" are required.'];
  return [];
}

/** Checks stored verse content as a backup holds it: content/verse and content/verseQuestions. */
export function checkStoredVerse(verse: unknown, list: unknown): string[] {
  const errors: string[] = [];
  if (isObject(verse)) {
    const hasVerse = ('reference' in verse && verse.reference !== '') || ('text' in verse && verse.text !== '');
    if (hasVerse) errors.push(...checkVerse(verse.reference, verse.text, 'Scrambled verse'));
    if (verse.questions !== undefined && verse.questions !== null) {
      errors.push(...checkVerseItems(verse.questions, 'Scrambled verse list'));
    }
  } else if (verse !== undefined && verse !== null) {
    errors.push('Scrambled verse: must be an object.');
  }
  if (list !== undefined && list !== null) errors.push(...checkVerseItems(list, 'Scrambled verse list'));
  return errors;
}

function checkVerseItems(raw: unknown, where: string): string[] {
  if (!Array.isArray(raw) && !isObject(raw)) return [where + ': must be a list.'];
  const errors: string[] = [];
  toList<unknown>(raw).forEach((q, i) => {
    const label = where + ', verse ' + (i + 1);
    if (!isObject(q)) {
      errors.push(label + ': must be an object.');
      return;
    }
    errors.push(...checkVerse(q.reference, q.text, label));
  });
  return errors;
}
