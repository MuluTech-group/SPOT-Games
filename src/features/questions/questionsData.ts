import type { Db } from '../../lib/db/types';
import { checkVerse } from './questionLimits';
import { eventPath } from '../../lib/db/event';
import {
  CHOICES,
  EMOJI_LEVELS,
  emojiContentPath,
  emojiGamePath,
  normalizeGameState,
  toList,
  validateEmojiContent,
  type Choice,
  type EmojiLevel,
  type EmojiQuestion,
  type StoredEmojiStatus,
} from '../emoji-host/emojiData';
import { saveEmojiContent } from '../emoji-host/emojiGame';
import {
  parseContentJson,
  verseContentPath,
  verseStatusPath,
  type VerseContent,
} from '../verse-panel/verseData';

export type Result = { ok: true; message: string } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Emoji
// ---------------------------------------------------------------------------

/** Reads the stored emoji questions without dropping or rewriting any field. */
export function readEmojiList(raw: unknown): EmojiQuestion[] {
  return toList<EmojiQuestion>(raw).filter((q) => q && typeof q === 'object' && q.id !== undefined && q.id !== null).map((q) => ({ ...q, id: String(q.id) }));
}

/** Id of the emoji question that is open in a live game (open, locked or revealed), or null. */
export function liveEmojiQuestionId(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const state = normalizeGameState(raw as { status?: unknown });
  if (state.status === 'closed') return null;
  return state.currentQuestionId;
}

export const LIVE_EMOJI_MESSAGE = 'This question is open in the live emoji game. Close or finish it first.';

export function newEmojiId(existing: readonly EmojiQuestion[]): string {
  const ids = new Set(existing.map((q) => q.id));
  let n = existing.length + 1;
  while (ids.has('q' + n)) n += 1;
  return 'q' + n;
}

export function blankEmojiQuestion(existing: readonly EmojiQuestion[]): EmojiQuestion {
  return {
    id: newEmojiId(existing),
    level: 'easy',
    emojis: '',
    options: { A: '', B: '', C: '', D: '' },
    answer: 'A',
    reference: '',
    selected: true,
  };
}

/** Validates one emoji question with the same rules as the emoji import. */
export function validateEmojiQuestion(q: EmojiQuestion, others: readonly EmojiQuestion[]): string[] {
  const result = validateEmojiContent(JSON.stringify([q]));
  const errors = [...result.errors];
  if (others.some((o) => o.id === q.id.trim())) errors.push('Another question already uses the id "' + q.id.trim() + '".');
  return errors;
}

function normalizeEmojiQuestion(q: EmojiQuestion): EmojiQuestion {
  const options = {} as Record<Choice, string>;
  for (const c of CHOICES) options[c] = (q.options?.[c] ?? '').trim();
  return {
    ...q,
    id: q.id.trim(),
    level: (EMOJI_LEVELS as readonly string[]).includes(q.level) ? q.level : ('easy' as EmojiLevel),
    emojis: q.emojis.trim(),
    options,
    answer: q.answer,
    reference: (q.reference ?? '').trim(),
    selected: q.selected !== false,
  };
}

async function readEmoji(db: Db, eventId: string): Promise<EmojiQuestion[]> {
  return readEmojiList(await db.get<unknown>(emojiContentPath(eventId)));
}

async function writeEmoji(db: Db, eventId: string, list: EmojiQuestion[]): Promise<void> {
  await saveEmojiContent(db, eventId, list);
}

async function emojiLiveId(db: Db, eventId: string): Promise<string | null> {
  return liveEmojiQuestionId(await db.get<{ status?: StoredEmojiStatus }>(emojiGamePath(eventId)));
}

/** Adds a new question or replaces the question with id "originalId". */
export async function saveEmojiQuestion(
  db: Db,
  eventId: string,
  question: EmojiQuestion,
  originalId: string | null,
): Promise<Result> {
  const list = await readEmoji(db, eventId);
  const others = list.filter((q) => q.id !== originalId);
  const errors = validateEmojiQuestion(question, others);
  if (errors.length > 0) return { ok: false, error: errors.join(' ') };
  const next = normalizeEmojiQuestion(question);
  if (originalId === null) {
    await writeEmoji(db, eventId, [...list, next]);
    return { ok: true, message: 'Question added.' };
  }
  const index = list.findIndex((q) => q.id === originalId);
  if (index < 0) return { ok: false, error: 'This question no longer exists.' };
  const live = await emojiLiveId(db, eventId);
  if (live !== null && (live === originalId || live === next.id)) return { ok: false, error: LIVE_EMOJI_MESSAGE };
  const copy = [...list];
  copy[index] = { ...list[index], ...next };
  await writeEmoji(db, eventId, copy);
  return { ok: true, message: 'Question saved.' };
}

async function changeEmoji(
  db: Db,
  eventId: string,
  id: string,
  change: (list: EmojiQuestion[], index: number) => EmojiQuestion[] | string,
  done: string,
): Promise<Result> {
  const list = await readEmoji(db, eventId);
  const index = list.findIndex((q) => q.id === id);
  if (index < 0) return { ok: false, error: 'This question no longer exists.' };
  if ((await emojiLiveId(db, eventId)) === id) return { ok: false, error: LIVE_EMOJI_MESSAGE };
  const next = change(list, index);
  if (typeof next === 'string') return { ok: false, error: next };
  await writeEmoji(db, eventId, next);
  return { ok: true, message: done };
}

export function duplicateEmojiQuestion(db: Db, eventId: string, id: string): Promise<Result> {
  return changeEmoji(
    db,
    eventId,
    id,
    (list, index) => {
      const copy = [...list];
      copy.splice(index + 1, 0, { ...list[index], options: { ...list[index].options }, id: newEmojiId(list) });
      return copy;
    },
    'Question duplicated.',
  );
}

export function deleteEmojiQuestion(db: Db, eventId: string, id: string): Promise<Result> {
  return changeEmoji(db, eventId, id, (list, index) => list.filter((_, i) => i !== index), 'Question deleted.');
}

export function setEmojiReady(db: Db, eventId: string, id: string, ready: boolean): Promise<Result> {
  return changeEmoji(
    db,
    eventId,
    id,
    (list, index) => list.map((q, i) => (i === index ? { ...q, selected: ready } : q)),
    ready ? 'Question is ready.' : 'Question is not ready.',
  );
}

/** Moves a question by "delta" places (-1 up, +1 down). */
export function moveEmojiQuestion(db: Db, eventId: string, id: string, delta: number): Promise<Result> {
  return changeEmoji(
    db,
    eventId,
    id,
    (list, index) => {
      const target = index + delta;
      if (target < 0 || target >= list.length) return 'Cannot move further.';
      const copy = [...list];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    },
    'Order saved.',
  );
}

/**
 * Export keeps every stored field, in play order. A question imported with "options" as an
 * array is exported with "options" as that array again; the internal marker is not exported.
 */
export function exportEmoji(list: readonly EmojiQuestion[]): string {
  return JSON.stringify(
    list.map((q) => {
      const { optionsArray, ...rest } = q as EmojiQuestion & { optionsArray?: boolean };
      if (optionsArray !== true || !rest.options || Array.isArray(rest.options)) return rest;
      const o = rest.options as Record<Choice, string>;
      return { ...rest, options: CHOICES.map((c) => o[c] ?? '') };
    }),
    null,
    2,
  );
}

export interface EmojiImport {
  ok: boolean;
  questions: EmojiQuestion[];
  errors: string[];
}

/** Validates pasted JSON with the emoji game's own validator, keeping extra fields. */
export function parseEmojiImport(text: string): EmojiImport {
  const result = validateEmojiContent(text);
  if (!result.ok) return { ok: false, questions: [], errors: result.errors };
  let parsed: unknown = JSON.parse(text);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'questions' in parsed) {
    parsed = (parsed as { questions: unknown }).questions;
  }
  const rawList = toList<Record<string, unknown>>(parsed);
  const questions = result.questions.map((q, i) => {
    const raw = rawList[i] ?? {};
    const merged = { ...raw, ...q, id: q.id } as EmojiQuestion & { optionsArray?: boolean };
    // Remember that "options" came in as an array, so export can give back the same shape.
    // It stays stored as the A-D object, because the emoji game reads options by letter.
    if (Array.isArray((raw as { options?: unknown }).options)) merged.optionsArray = true;
    return merged;
  });
  return { ok: true, questions, errors: [] };
}

/** Replaces all emoji questions with the imported list. Blocked when the live question would change. */
export async function importEmoji(db: Db, eventId: string, questions: EmojiQuestion[]): Promise<Result> {
  const live = await emojiLiveId(db, eventId);
  if (live !== null) {
    const current = (await readEmoji(db, eventId)).find((q) => q.id === live);
    const incoming = questions.find((q) => q.id === live);
    if (current && JSON.stringify(current) !== JSON.stringify(incoming)) {
      return { ok: false, error: LIVE_EMOJI_MESSAGE + ' The import would change it.' };
    }
  }
  await writeEmoji(db, eventId, questions);
  return { ok: true, message: 'Imported ' + questions.length + ' question(s).' };
}

// ---------------------------------------------------------------------------
// Scrambled verse
// ---------------------------------------------------------------------------

/**
 * One verse in the board's list. The scrambled verse game plays ONE verse, stored at
 * content/verse as { reference, text }. The board keeps its list of verses in a separate
 * node, content/verseQuestions, so content/verse keeps its format; the game always reads
 * the Ready verse from reference/text.
 */
export interface VerseQuestion {
  id: string;
  reference: string;
  text: string;
  ready: boolean;
}

export const LIVE_VERSE_MESSAGE = 'The scrambled verse game is open. Close it before changing the verse.';

/**
 * The board's verse list lives in its own node, content/verseQuestions, so content/verse
 * stays exactly { reference, text } as the host page writes it. Saving a verse on
 * /host/verse replaces content/verse and can no longer delete the board's other verses.
 */
export function verseListPath(eventId: string): string {
  return eventPath('content/verseQuestions', eventId);
}

function cleanVerse(v: Partial<VerseContent> | null | undefined): VerseContent | null {
  if (!v || typeof v !== 'object') return null;
  const reference = typeof v.reference === 'string' ? v.reference.trim() : '';
  const text = typeof v.text === 'string' ? v.text.trim() : '';
  return reference && text ? { reference, text } : null;
}

function toVerseItems(stored: unknown): VerseQuestion[] {
  return toList<Record<string, unknown>>(stored)
    .filter((q) => q && typeof q === 'object')
    .map((q, i) => ({
      id: typeof q.id === 'string' && q.id ? q.id : 'v' + (i + 1),
      reference: typeof q.reference === 'string' ? q.reference : '',
      text: typeof q.text === 'string' ? q.text : '',
      ready: q.ready === true,
    }));
}

/**
 * Reads the verse list. "storedList" is content/verseQuestions; "raw" is content/verse.
 * With no stored list, a verse imported on the host page shows as one Ready verse, and a
 * list saved by an earlier version of the board inside content/verse ("questions") is still read.
 */
export function readVerseList(raw: unknown, storedList?: unknown): VerseQuestion[] {
  const obj = raw && typeof raw === 'object' ? (raw as { reference?: unknown; text?: unknown; questions?: unknown }) : null;
  const active = cleanVerse(obj as VerseContent | null);
  let list: VerseQuestion[];
  if (storedList !== undefined && storedList !== null) {
    list = toVerseItems(storedList);
  } else if (obj && obj.questions !== undefined && obj.questions !== null) {
    list = toVerseItems(obj.questions);
  } else {
    return active ? [{ id: 'v1', reference: active.reference, text: active.text, ready: true }] : [];
  }
  // The host page may have saved a different verse since: show it as the Ready one.
  const ready = list.find((q) => q.ready);
  if (active && (!ready || ready.reference !== active.reference || ready.text !== active.text)) {
    const match = list.find((q) => q.reference === active.reference && q.text === active.text);
    const cleared = list.map((q) => ({ ...q, ready: false }));
    if (match) return cleared.map((q) => (q.id === match.id ? { ...q, ready: true } : q));
    return [...cleared, { id: newVerseId(list), reference: active.reference, text: active.text, ready: true }];
  }
  if (!active && ready) return list.map((q) => ({ ...q, ready: false }));
  return list;
}

export function newVerseId(existing: readonly VerseQuestion[]): string {
  const ids = new Set(existing.map((q) => q.id));
  let n = existing.length + 1;
  while (ids.has('v' + n)) n += 1;
  return 'v' + n;
}

async function verseIsOpen(db: Db, eventId: string): Promise<boolean> {
  return (await db.get<unknown>(verseStatusPath(eventId))) === 'open';
}

async function readVerses(db: Db, eventId: string): Promise<VerseQuestion[]> {
  const [raw, storedList] = await Promise.all([
    db.get<unknown>(verseContentPath(eventId)),
    db.get<unknown>(verseListPath(eventId)),
  ]);
  return readVerseList(raw, storedList);
}

/**
 * Writes the list to content/verseQuestions and mirrors the Ready verse into content/verse
 * as exactly { reference, text }, the shape saveVerseContent writes. One multi-path update,
 * so the game and the list change together.
 */
async function writeVerses(db: Db, eventId: string, list: VerseQuestion[]): Promise<void> {
  const ready = list.find((q) => q.ready);
  await db.update(eventPath('', eventId), {
    'content/verseQuestions':
      list.length === 0 ? null : list.map((q) => ({ id: q.id, reference: q.reference, text: q.text, ready: q.ready })),
    'content/verse':
      list.length === 0 ? null : { reference: ready ? ready.reference : '', text: ready ? ready.text : '' },
  });
}

function sameVerse(a: VerseContent | null, b: VerseContent | null): boolean {
  return (a?.reference ?? '') === (b?.reference ?? '') && (a?.text ?? '') === (b?.text ?? '');
}

function activeOf(list: readonly VerseQuestion[]): VerseContent | null {
  const r = list.find((q) => q.ready);
  return r ? { reference: r.reference, text: r.text } : null;
}

async function changeVerses(
  db: Db,
  eventId: string,
  change: (list: VerseQuestion[]) => VerseQuestion[] | string,
  done: string,
): Promise<Result> {
  const list = await readVerses(db, eventId);
  const next = change(list);
  if (typeof next === 'string') return { ok: false, error: next };
  if (!sameVerse(activeOf(list), activeOf(next)) && (await verseIsOpen(db, eventId))) {
    return { ok: false, error: LIVE_VERSE_MESSAGE };
  }
  await writeVerses(db, eventId, next);
  return { ok: true, message: done };
}

function validateVerse(reference: string, text: string): string | null {
  // Same rule as the verse import and the backup restore (T51, #120).
  if (checkVerse(reference, text, 'Verse').length > 0) return 'Both the reference and the verse text are required.';
  return null;
}

export function saveVerseQuestion(
  db: Db,
  eventId: string,
  input: { reference: string; text: string },
  originalId: string | null,
): Promise<Result> {
  const error = validateVerse(input.reference, input.text);
  if (error) return Promise.resolve({ ok: false, error });
  const reference = input.reference.trim();
  const text = input.text.trim();
  return changeVerses(
    db,
    eventId,
    (list) => {
      if (originalId === null) {
        // The first verse is Ready automatically so the game can use it.
        return [...list, { id: newVerseId(list), reference, text, ready: list.length === 0 }];
      }
      if (!list.some((q) => q.id === originalId)) return 'This verse no longer exists.';
      return list.map((q) => (q.id === originalId ? { ...q, reference, text } : q));
    },
    originalId === null ? 'Verse added.' : 'Verse saved.',
  );
}

export function duplicateVerseQuestion(db: Db, eventId: string, id: string): Promise<Result> {
  return changeVerses(
    db,
    eventId,
    (list) => {
      const index = list.findIndex((q) => q.id === id);
      if (index < 0) return 'This verse no longer exists.';
      const copy = [...list];
      copy.splice(index + 1, 0, { ...list[index], id: newVerseId(list), ready: false });
      return copy;
    },
    'Verse duplicated.',
  );
}

/**
 * Deletes a verse. If it was the Ready verse and others remain, the next verse in the
 * list (or the previous one, if it was last) becomes Ready, so the game is never left
 * with an empty verse while verses remain.
 */
export function deleteVerseQuestion(db: Db, eventId: string, id: string): Promise<Result> {
  return changeVerses(
    db,
    eventId,
    (list) => {
      const index = list.findIndex((q) => q.id === id);
      if (index < 0) return 'This verse no longer exists.';
      const rest = list.filter((q) => q.id !== id);
      if (!list[index].ready || rest.length === 0 || rest.some((q) => q.ready)) return rest;
      const nextIndex = Math.min(index, rest.length - 1);
      return rest.map((q, i) => (i === nextIndex ? { ...q, ready: true } : q));
    },
    'Verse deleted.',
  );
}

/** Turns Ready on for one verse (others become not ready) or off. */
export function setVerseReady(db: Db, eventId: string, id: string, ready: boolean): Promise<Result> {
  return changeVerses(
    db,
    eventId,
    (list) => {
      if (!list.some((q) => q.id === id)) return 'This verse no longer exists.';
      return list.map((q) => ({ ...q, ready: q.id === id ? ready : ready ? false : q.ready }));
    },
    ready ? 'This verse is now the one the game uses.' : 'No verse is ready.',
  );
}

export function moveVerseQuestion(db: Db, eventId: string, id: string, delta: number): Promise<Result> {
  return changeVerses(
    db,
    eventId,
    (list) => {
      const index = list.findIndex((q) => q.id === id);
      if (index < 0) return 'This verse no longer exists.';
      const target = index + delta;
      if (target < 0 || target >= list.length) return 'Cannot move further.';
      const copy = [...list];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    },
    'Order saved.',
  );
}

/** Exports the verse list in the shape the import accepts. */
export function exportVerses(list: readonly VerseQuestion[]): string {
  return JSON.stringify(
    list.map((q) => ({ id: q.id, reference: q.reference, text: q.text, ready: q.ready })),
    null,
    2,
  );
}

export interface VerseImport {
  ok: boolean;
  questions: VerseQuestion[];
  errors: string[];
}

/** Accepts a list [{ id?, reference, text, ready? }], { questions: [...] }, or one { reference, text }. */
export function parseVerseImport(text: string): VerseImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, questions: [], errors: ['The text is not valid JSON.'] };
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if ('questions' in obj) parsed = obj.questions;
    else if ('reference' in obj || 'text' in obj) {
      // Single verse in the host page's import format: reuse its parser.
      try {
        const one = parseContentJson(text);
        return { ok: true, questions: [{ id: 'v1', reference: one.reference, text: one.text, ready: true }], errors: [] };
      } catch (err) {
        return { ok: false, questions: [], errors: [err instanceof Error ? err.message : String(err)] };
      }
    }
  }
  if (!Array.isArray(parsed)) return { ok: false, questions: [], errors: ['Expected a JSON list of verses.'] };
  if (parsed.length === 0) return { ok: false, questions: [], errors: ['The list has no verses.'] };
  const errors: string[] = [];
  const questions: VerseQuestion[] = [];
  const seen = new Set<string>();
  let readySeen = false;
  parsed.forEach((raw: unknown, i: number) => {
    const label = 'Verse ' + (i + 1);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(label + ': must be an object.');
      return;
    }
    const q = raw as Record<string, unknown>;
    const reference = typeof q.reference === 'string' ? q.reference.trim() : '';
    const verseText = typeof q.text === 'string' ? q.text.trim() : '';
    errors.push(...checkVerse(q.reference, q.text, label));
    let id = typeof q.id === 'string' || typeof q.id === 'number' ? String(q.id).trim() : '';
    if (id && /[.#$/[\]]/.test(id)) errors.push(label + ': id contains an invalid character.');
    if (!id) id = newVerseId(questions);
    if (seen.has(id)) errors.push(label + ': duplicate id "' + id + '".');
    seen.add(id);
    let ready = q.ready === true;
    if (ready && readySeen) ready = false;
    if (ready) readySeen = true;
    questions.push({ id, reference, text: verseText, ready });
  });
  if (errors.length > 0) return { ok: false, questions: [], errors };
  if (!readySeen && !parsed.some((r: unknown) => r && typeof r === 'object' && 'ready' in (r as object))) {
    questions[0] = { ...questions[0], ready: true };
  }
  return { ok: true, questions, errors: [] };
}

export function importVerses(db: Db, eventId: string, questions: VerseQuestion[]): Promise<Result> {
  return changeVerses(db, eventId, () => questions, 'Imported ' + questions.length + ' verse(s).');
}
