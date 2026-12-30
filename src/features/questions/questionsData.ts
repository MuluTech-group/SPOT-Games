import type { Db } from '../../lib/db/types';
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
  const { meaning: rawMeaning, ...rest } = q;
  const meaning = typeof rawMeaning === 'string' ? rawMeaning.trim() : '';
  return {
    ...rest,
    id: q.id.trim(),
    level: (EMOJI_LEVELS as readonly string[]).includes(q.level) ? q.level : ('easy' as EmojiLevel),
    emojis: q.emojis.trim(),
    options,
    answer: q.answer,
    reference: (q.reference ?? '').trim(),
    ...(meaning ? { meaning } : {}),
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
  if ('meaning' in question && !next.meaning) delete copy[index].meaning;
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
    // #338: extra fields are kept, but an empty or null meaning is not stored.
    if ('meaning' in merged && !q.meaning) delete merged.meaning;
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
