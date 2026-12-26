import type { Db } from '../../lib/db/types';
import {
  bonusContentPath,
  bonusGamePath,
  readBonusQuestions,
  readBonusState,
  type BonusQuestion,
} from '../bonus-host/bonusData';
import { BONUS_CHOICES, type BonusChoice } from '../../lib/domain/bonusRound';
import { checkBonusQuestion, checkStoredBonus } from './questionLimits';
import type { Result } from './questionsData';

/** The bonus round tab of the question board (#208). */

const GONE = 'This question no longer exists.';

export function newBonusId(list: readonly BonusQuestion[]): string {
  let n = list.length + 1;
  while (list.some((q) => q.id === 'b' + n)) n += 1;
  return 'b' + n;
}

export function blankBonusQuestion(list: readonly BonusQuestion[]): BonusQuestion {
  return { id: newBonusId(list), question: '', choices: { A: '', B: '', C: '', D: '' }, answer: 'A', ready: true };
}

function clean(q: BonusQuestion): BonusQuestion {
  const choices = {} as Record<BonusChoice, string>;
  for (const c of BONUS_CHOICES) choices[c] = q.choices[c].trim();
  return { id: String(q.id).trim(), question: q.question.trim(), choices, answer: q.answer, ready: q.ready !== false };
}

/**
 * Changes the list. A running round keeps its own copy of the questions and the answers, so a
 * change here never touches it.
 */
async function change(
  db: Db,
  eventId: string,
  edit: (list: BonusQuestion[]) => BonusQuestion[] | string,
  done: string,
): Promise<Result> {
  const next = edit(readBonusQuestions(await db.get<unknown>(bonusContentPath(eventId))));
  if (typeof next === 'string') return { ok: false, error: next };
  await db.set(bonusContentPath(eventId), next.length > 0 ? next : null);
  const running = readBonusState(await db.get<unknown>(bonusGamePath(eventId))).status === 'running';
  return { ok: true, message: done + (running ? ' The round that runs now keeps its questions.' : '') };
}

/** Adds a question, or replaces the one with id `originalId`. */
export function saveBonusQuestion(db: Db, eventId: string, q: BonusQuestion, originalId: string | null): Promise<Result> {
  return change(
    db,
    eventId,
    (list) => {
      const errors = checkBonusQuestion(q, 'Question');
      if (list.some((o) => o.id === q.id.trim() && o.id !== originalId)) errors.push('Another question already uses this id.');
      if (errors.length > 0) return errors.join(' ');
      if (originalId === null) return [...list, clean(q)];
      if (!list.some((o) => o.id === originalId)) return GONE;
      return list.map((o) => (o.id === originalId ? clean(q) : o));
    },
    'Question saved.',
  );
}

export function deleteBonusQuestion(db: Db, eventId: string, id: string): Promise<Result> {
  return change(db, eventId, (list) => (list.some((q) => q.id === id) ? list.filter((q) => q.id !== id) : GONE), 'Question deleted.');
}

export function duplicateBonusQuestion(db: Db, eventId: string, id: string): Promise<Result> {
  return change(
    db,
    eventId,
    (list) => {
      const i = list.findIndex((q) => q.id === id);
      return i < 0 ? GONE : [...list.slice(0, i + 1), { ...list[i], id: newBonusId(list) }, ...list.slice(i + 1)];
    },
    'Question duplicated.',
  );
}

export function setBonusReady(db: Db, eventId: string, id: string, ready: boolean): Promise<Result> {
  return change(
    db,
    eventId,
    (list) => (list.some((q) => q.id === id) ? list.map((q) => (q.id === id ? { ...q, ready } : q)) : GONE),
    ready ? 'Question is ready.' : 'Question is not ready.',
  );
}

export function moveBonusQuestion(db: Db, eventId: string, id: string, delta: number): Promise<Result> {
  return change(
    db,
    eventId,
    (list) => {
      const from = list.findIndex((q) => q.id === id);
      const to = from + delta;
      if (from < 0) return GONE;
      if (to < 0 || to >= list.length) return 'Cannot move further.';
      const copy = [...list];
      [copy[from], copy[to]] = [copy[to], copy[from]];
      return copy;
    },
    'Order saved.',
  );
}

export function exportBonus(list: readonly BonusQuestion[]): string {
  return JSON.stringify(
    list.map(({ id, question, choices, answer, ready }) => ({ id, question, choices, answer, ...(ready === false ? { ready } : {}) })),
    null,
    2,
  );
}

export interface BonusImport {
  questions: BonusQuestion[];
  errors: string[];
}

/** Checks pasted JSON: a list of { id, question, choices: { A, B, C, D }, answer }. */
export function parseBonusImport(text: string): BonusImport {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { questions: [], errors: ['This is not valid JSON.'] };
  }
  if (!Array.isArray(raw) || raw.length === 0) return { questions: [], errors: ['The file must be a list of questions.'] };
  const errors = checkStoredBonus(raw);
  return errors.length > 0 ? { questions: [], errors } : { questions: readBonusQuestions(raw).map(clean), errors };
}

/** Replaces all bonus questions. */
export function importBonus(db: Db, eventId: string, questions: BonusQuestion[]): Promise<Result> {
  return change(db, eventId, () => questions, 'Imported ' + questions.length + ' question(s).');
}
