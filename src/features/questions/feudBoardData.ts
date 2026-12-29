import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { matchOne, scoreTeam, tokens, type FeudQuestion } from '../../lib/domain/feudMatch';
import { parseWordList, saveWordList, type WordList } from '../../lib/domain/wordLists';
import {
  MAX_BOXES,
  boxCountOf,
  feudContentPath,
  feudGamePath,
  feudRankPointsPath,
  phaseOf,
  readRankPoints,
  readStoredQuestions,
  toList,
  type FeudContentQuestion,
} from '../family-feud-host/feudData';
import { VERSE_WORD_LIST_ID } from '../verse-panel/verseData';
import type { Result } from './questionsData';
import { checkFeudQuestion, feudMultiplier, ruleProblem, statProblem } from './questionLimits';

/**
 * Question board, Family Feud tab (T28): staff add and edit Family Feud questions
 * (content/feud, format from #31) and the suggestion word lists (wordLists, #41).
 * Everything is stored in the database only; no real questions live in the repo.
 */

export type WordListMap = Record<string, WordList>;

export const wordListsPath = (eventId: string) => eventPath('wordLists', eventId);
export const feudQuestionPath = (eventId: string, id: string) => feudContentPath(eventId) + '/' + id;

export const START_ROWS = 10;
export const MULTIPLIERS = [1, 2, 3] as const;
export const LIVE_FEUD_MESSAGE = 'This question is open in the live Family Feud game. Move on to the next question first.';

const VALID_ID = /^[^.#$/[\]]+$/;

const norm = (s: string) => tokens(s).join(' ');

// ---------------------------------------------------------------------------
// Drafts (the form keeps aliases and "Not on the board" as comma separated text)
// ---------------------------------------------------------------------------

export interface AnswerDraft {
  text: string;
  aliases: string;
  points: string;
  /** Optional real number behind the answer, as text (#261). */
  stat: string;
}

export interface FeudDraft {
  id: string;
  text: string;
  ready: boolean;
  multiplier: number;
  /** '' means suggestions off. */
  wordList: string;
  answers: AnswerDraft[];
  offBoard: string;
  /** Optional fun fact and its source (T37). */
  fact: string;
  source: string;
  /** Optional counting rule shown with the question (#319). */
  rule: string;
}

export function splitList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[,\n]/)) {
    const t = part.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

export function newFeudId(existing: readonly { id: string }[]): string {
  const ids = new Set(existing.map((q) => q.id));
  let n = existing.length + 1;
  while (ids.has('f' + n)) n += 1;
  return 'f' + n;
}

export function blankAnswer(rank: number, rankPoints: readonly number[]): AnswerDraft {
  return { text: '', aliases: '', points: String(rankPoints[rank] ?? 0), stat: '' };
}

/** A new question starts with 10 answer rows; staff remove the rows they do not need. */
export function blankFeudDraft(existing: readonly FeudContentQuestion[], rankPoints: readonly number[]): FeudDraft {
  return {
    id: newFeudId(existing),
    text: '',
    ready: true,
    multiplier: 1,
    wordList: '',
    answers: Array.from({ length: START_ROWS }, (_, i) => blankAnswer(i, rankPoints)),
    offBoard: '',
    fact: '',
    source: '',
    rule: '',
  };
}

export function draftFromQuestion(q: FeudContentQuestion, rankPoints: readonly number[]): FeudDraft {
  return {
    id: q.id,
    text: q.text,
    ready: q.ready,
    multiplier: q.multiplier,
    wordList: q.wordList ?? '',
    answers: q.answers.map((a, i) => ({
      text: a.text,
      aliases: a.aliases.join(', '),
      points: String(typeof a.points === 'number' ? a.points : (rankPoints[i] ?? 0)),
      stat: a.stat ?? '',
    })),
    offBoard: q.offBoard.join(', '),
    fact: q.fact ?? '',
    source: q.source ?? '',
    rule: q.rule ?? '',
  };
}

/** Turns a draft into the stored format (#31). Empty answer rows are dropped. */
export function questionFromDraft(d: FeudDraft, order: number): FeudContentQuestion {
  return {
    id: d.id.trim(),
    text: d.text.trim(),
    order,
    ready: d.ready,
    multiplier: d.multiplier,
    wordList: d.wordList ? d.wordList : null,
    answers: d.answers
      .filter((a) => a.text.trim())
      .map((a) => {
        const points = Number(a.points);
        return {
          text: a.text.trim(),
          aliases: splitList(a.aliases),
          ...(a.points.trim() !== '' && Number.isFinite(points) ? { points } : {}),
          ...(a.stat.trim() ? { stat: a.stat.trim() } : {}),
        };
      }),
    offBoard: splitList(d.offBoard),
    ...((d.fact ?? '').trim() ? { fact: d.fact.trim() } : {}),
    ...((d.source ?? '').trim() ? { source: d.source.trim() } : {}),
    ...((d.rule ?? '').trim() ? { rule: d.rule.trim() } : {}),
  };
}

export function validateFeudQuestion(q: FeudContentQuestion, others: readonly { id: string }[]): string[] {
  const errors: string[] = [];
  if (!q.id) errors.push('The question needs an id.');
  else if (!VALID_ID.test(q.id)) errors.push('The id cannot contain . # $ / [ or ].');
  if (others.some((o) => o.id === q.id)) errors.push('Another question already uses the id "' + q.id + '".');
  if (!q.text) errors.push('Enter the question text.');
  if (q.answers.length === 0) errors.push('Enter at least one answer.');
  // The same multiplier rule the import and the backup restore use (T51, #120).
  if (q.multiplier === undefined || q.multiplier === null || feudMultiplier(q.multiplier) === null) {
    errors.push('The multiplier must be 1x, 2x or 3x.');
  }
  q.answers.forEach((a, i) => {
    if (a.points !== undefined && (!Number.isFinite(a.points) || a.points < 0)) errors.push('Answer ' + (i + 1) + ': points must be 0 or more.');
    const problem = statProblem(a.stat);
    if (problem) errors.push('Answer ' + (i + 1) + ': ' + problem);
  });
  const ruleIssue = ruleProblem(q.rule);
  if (ruleIssue) errors.push('Question "' + q.id + '": ' + ruleIssue);
  return errors;
}

// ---------------------------------------------------------------------------
// Warnings and word list handling
// ---------------------------------------------------------------------------

function toMatch(q: Pick<FeudContentQuestion, 'answers' | 'offBoard'>): FeudQuestion {
  return { answers: q.answers.map((a) => ({ text: a.text, aliases: a.aliases, ...(a.points !== undefined ? { points: a.points } : {}) })), offBoard: q.offBoard };
}

/** Warnings shown when saving (they do not block saving). */
export function feudWarnings(q: FeudContentQuestion, lists: WordListMap): string[] {
  const warnings: string[] = [];
  if (q.answers.length > MAX_BOXES) warnings.push('More than ' + MAX_BOXES + ' answers: teams only get ' + MAX_BOXES + ' boxes.');
  q.answers.forEach((a, i) => {
    if (a.aliases.length === 0) warnings.push('Answer ' + (i + 1) + ' ("' + a.text + '") has no "Also accept" entries.');
  });
  const owners = new Map<string, number[]>();
  q.answers.forEach((a, i) => {
    for (const w of [a.text, ...a.aliases]) {
      const key = norm(w) || w.trim().toLowerCase();
      const list = owners.get(key) ?? [];
      if (!list.includes(i)) list.push(i);
      owners.set(key, list);
    }
  });
  for (const [key, idx] of owners) {
    if (idx.length > 1) warnings.push('Answers ' + idx.map((i) => i + 1).join(' and ') + ' share the same accepted wording "' + key + '".');
  }
  if (q.wordList) {
    const list = lists[q.wordList];
    if (!list) warnings.push('The chosen word list "' + q.wordList + '" does not exist.');
    else {
      const words = new Set(list.words.map((w) => w.trim().toLowerCase()));
      const missing = q.answers.filter((a) => !words.has(a.text.trim().toLowerCase()));
      for (const a of missing) {
        warnings.push('"' + a.text + '" is missing from the word list "' + list.label + '": teams would see every other word but that one.');
      }
    }
  }
  return warnings;
}

export interface ListWordPlan {
  /** List words that are not an answer or alias and do not match any answer: added to "Not on the board". */
  add: string[];
  /** List words that matchOne already gives an answer: added only when staff confirm. */
  confirm: { word: string; answer: string; rank: number }[];
}

/**
 * When a question uses a word list, every word of that list that is not an answer or alias
 * goes to "Not on the board", so look-alikes offered as suggestions cannot score.
 * Words that matchOne already gives an answer are listed separately for staff to confirm.
 */
export function planListWords(q: FeudContentQuestion, list: WordList | null | undefined): ListWordPlan {
  const plan: ListWordPlan = { add: [], confirm: [] };
  if (!list) return plan;
  const accepted = new Set<string>();
  for (const a of q.answers) for (const w of [a.text, ...a.aliases]) accepted.add(w.trim().toLowerCase());
  const off = new Set(q.offBoard.map((w) => w.trim().toLowerCase()));
  const seen = new Set<string>();
  for (const raw of list.words) {
    const word = raw.trim();
    const key = word.toLowerCase();
    if (!word || seen.has(key) || accepted.has(key) || off.has(key)) continue;
    seen.add(key);
    // Judge the word as it would be judged without the new off-board entries.
    const idx = matchOne(word, toMatch({ answers: q.answers, offBoard: q.offBoard }));
    if (idx === null) plan.add.push(word);
    else plan.confirm.push({ word, answer: q.answers[idx].text, rank: idx + 1 });
  }
  return plan;
}

/** Adds the planned list words (and confirmed ones) to "Not on the board". */
export function applyListWords(q: FeudContentQuestion, plan: ListWordPlan, confirmed: ReadonlySet<string>): FeudContentQuestion {
  const extra = [...plan.add, ...plan.confirm.filter((c) => confirmed.has(c.word)).map((c) => c.word)];
  return { ...q, offBoard: [...q.offBoard, ...extra] };
}

// ---------------------------------------------------------------------------
// Try it
// ---------------------------------------------------------------------------

export interface TryResult {
  result: string;
  rank: number | null;
  /** Points as the live game gives them: rank points times the multiplier. */
  points: number;
}

/** Same matching and scoring as the live game (scoreAllTeams): scoreTeam with the rank points, times the multiplier. */
export function tryAnswer(typed: string, q: FeudContentQuestion, rankPoints: readonly number[]): TryResult {
  const row = scoreTeam([typed], toMatch(q), rankPoints).rows[0];
  return { result: row.result, rank: row.rank, points: row.points * q.multiplier };
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

export function readWordLists(raw: unknown): WordListMap {
  const out: WordListMap = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const v = value as { label?: unknown };
    out[id] = { label: typeof v.label === 'string' ? v.label : '', words: parseWordList(value)?.words ?? [] };
  }
  return out;
}

/** Id of the Family Feud question that is open in a live game, or null. */
export function liveFeudQuestionId(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  if (phaseOf(raw) === 'closed') return null;
  const id = (raw as { questionId?: unknown }).questionId;
  return typeof id === 'string' && id ? id : null;
}

export async function readRankPointsSetting(db: Db, eventId: string): Promise<number[]> {
  return readRankPoints(await db.get<unknown>(feudRankPointsPath(eventId)));
}

function storedQuestion(q: FeudContentQuestion): Record<string, unknown> {
  return {
    text: q.text,
    order: q.order,
    ready: q.ready,
    multiplier: q.multiplier,
    wordList: q.wordList,
    answers: q.answers.map((a) => ({
      text: a.text,
      aliases: a.aliases,
      ...(a.points !== undefined ? { points: a.points } : {}),
      ...(a.stat ? { stat: a.stat } : {}),
    })),
    offBoard: q.offBoard,
    ...(q.fact ? { fact: q.fact } : {}),
    ...(q.source ? { source: q.source } : {}),
    ...(q.rule ? { rule: q.rule } : {}),
  };
}

async function readQuestions(db: Db, eventId: string): Promise<FeudContentQuestion[]> {
  return readStoredQuestions(await db.get<unknown>(feudContentPath(eventId)));
}

async function isLive(db: Db, eventId: string, id: string): Promise<boolean> {
  return liveFeudQuestionId(await db.get<unknown>(feudGamePath(eventId))) === id;
}

export interface SaveFeudOptions {
  /** List words that match an answer and that staff confirmed to add to "Not on the board". */
  confirmed?: ReadonlySet<string>;
}

/** Leaves out an answer's own points when they equal the points-by-rank setting, so a later change to the setting still reaches it. */
export function withoutDefaultPoints(q: FeudContentQuestion, rankPoints: readonly number[]): FeudContentQuestion {
  return {
    ...q,
    answers: q.answers.map((a, i) => {
      if (a.points === undefined || a.points !== (rankPoints[i] ?? 0)) return a;
      const { points: _unused, ...rest } = a;
      void _unused;
      return rest;
    }),
  };
}

/** Adds or replaces one question, adding the chosen word list's other words to "Not on the board". */
export async function saveFeudQuestion(
  db: Db,
  eventId: string,
  question: FeudContentQuestion,
  originalId: string | null,
  options: SaveFeudOptions = {},
): Promise<Result> {
  const list = await readQuestions(db, eventId);
  const others = list.filter((q) => q.id !== originalId);
  const errors = validateFeudQuestion(question, others);
  if (errors.length > 0) return { ok: false, error: errors.join(' ') };
  const rankPoints = await readRankPointsSetting(db, eventId);
  let next = withoutDefaultPoints(question, rankPoints);
  if (question.wordList) {
    const lists = readWordLists(await db.get<unknown>(wordListsPath(eventId)));
    next = applyListWords(next, planListWords(next, lists[question.wordList]), options.confirmed ?? new Set());
  }
  if (originalId === null) {
    const order = list.length ? Math.max(...list.map((q) => (Number.isFinite(q.order) && q.order < Number.MAX_SAFE_INTEGER ? q.order : 0))) + 1 : 1;
    await db.set(feudQuestionPath(eventId, next.id), storedQuestion({ ...next, order }));
    return { ok: true, message: 'Question added.' };
  }
  const index = list.findIndex((q) => q.id === originalId);
  if (index < 0) return { ok: false, error: 'This question no longer exists.' };
  if ((await isLive(db, eventId, originalId)) || (next.id !== originalId && (await isLive(db, eventId, next.id)))) {
    return { ok: false, error: LIVE_FEUD_MESSAGE };
  }
  const order = list[index].order < Number.MAX_SAFE_INTEGER ? list[index].order : index + 1;
  const updates: Record<string, unknown> = { [next.id]: storedQuestion({ ...next, order }) };
  if (next.id !== originalId) updates[originalId] = null;
  await db.update(feudContentPath(eventId), updates);
  return { ok: true, message: 'Question saved.' };
}

async function changeQuestion(
  db: Db,
  eventId: string,
  id: string,
  change: (list: FeudContentQuestion[], index: number) => Promise<Result> | Result,
): Promise<Result> {
  const list = await readQuestions(db, eventId);
  const index = list.findIndex((q) => q.id === id);
  if (index < 0) return { ok: false, error: 'This question no longer exists.' };
  if (await isLive(db, eventId, id)) return { ok: false, error: LIVE_FEUD_MESSAGE };
  return change(list, index);
}

export function duplicateFeudQuestion(db: Db, eventId: string, id: string): Promise<Result> {
  return changeQuestion(db, eventId, id, async (list, index) => {
    const src = list[index];
    const copy: FeudContentQuestion = {
      ...src,
      id: newFeudId(list),
      ready: false,
      answers: src.answers.map((a) => ({ ...a, aliases: [...a.aliases] })),
      offBoard: [...src.offBoard],
    };
    // Make room right after the original.
    const updates: Record<string, unknown> = { [copy.id]: storedQuestion({ ...copy, order: index + 1.5 }) };
    await db.update(feudContentPath(eventId), updates);
    await renumber(db, eventId);
    return { ok: true, message: 'Question duplicated (not ready).' };
  });
}

/** Rewrites "order" as 1..n in the current play order. */
async function renumber(db: Db, eventId: string): Promise<void> {
  const list = await readQuestions(db, eventId);
  const updates: Record<string, unknown> = {};
  list.forEach((q, i) => {
    if (q.order !== i + 1) updates[q.id + '/order'] = i + 1;
  });
  if (Object.keys(updates).length) await db.update(feudContentPath(eventId), updates);
}

export function deleteFeudQuestion(db: Db, eventId: string, id: string): Promise<Result> {
  return changeQuestion(db, eventId, id, async () => {
    await db.set(feudQuestionPath(eventId, id), null);
    return { ok: true, message: 'Question deleted.' };
  });
}

export function setFeudReady(db: Db, eventId: string, id: string, ready: boolean): Promise<Result> {
  return changeQuestion(db, eventId, id, async () => {
    await db.set(feudQuestionPath(eventId, id) + '/ready', ready);
    return { ok: true, message: ready ? 'Question is ready.' : 'Question is not ready.' };
  });
}

export function moveFeudQuestion(db: Db, eventId: string, id: string, delta: number): Promise<Result> {
  const list0 = readQuestions;
  return (async () => {
    const list = await list0(db, eventId);
    const index = list.findIndex((q) => q.id === id);
    if (index < 0) return { ok: false, error: 'This question no longer exists.' };
    const target = index + delta;
    if (target < 0 || target >= list.length) return { ok: false, error: 'Cannot move further.' };
    const copy = [...list];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    const updates: Record<string, unknown> = {};
    copy.forEach((q, i) => {
      updates[q.id + '/order'] = i + 1;
    });
    await db.update(feudContentPath(eventId), updates);
    return { ok: true, message: 'Order saved.' };
  })();
}

// ---------------------------------------------------------------------------
// Import and export
// ---------------------------------------------------------------------------

export interface FeudExportQuestion extends Omit<FeudContentQuestion, 'id'> {
  id: string;
}

export function exportFeud(questions: readonly FeudContentQuestion[], lists: WordListMap): string {
  const wordLists: WordListMap = {};
  for (const id of Object.keys(lists).sort()) wordLists[id] = { label: lists[id].label, words: [...lists[id].words] };
  return JSON.stringify(
    {
      questions: questions.map((q) => ({
        id: q.id,
        text: q.text,
        order: q.order,
        ready: q.ready,
        multiplier: q.multiplier,
        wordList: q.wordList,
        answers: q.answers.map((a) => ({
          text: a.text,
          aliases: [...a.aliases],
          ...(a.points !== undefined ? { points: a.points } : {}),
          ...(a.stat ? { stat: a.stat } : {}),
        })),
        offBoard: [...q.offBoard],
        ...(q.fact ? { fact: q.fact } : {}),
        ...(q.source ? { source: q.source } : {}),
        ...(q.rule ? { rule: q.rule } : {}),
      })),
      wordLists,
    },
    null,
    2,
  );
}

export interface FeudImport {
  ok: boolean;
  questions: FeudContentQuestion[];
  /** null when the file has no "wordLists" (the saved lists are then kept). */
  wordLists: WordListMap | null;
  errors: string[];
}

function stringList(v: unknown): string[] {
  if (typeof v === 'string') return splitList(v);
  return toList<unknown>(v)
    .map((x) => (typeof x === 'string' ? x : typeof x === 'number' ? String(x) : ''))
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Parses { "questions": [...], "wordLists": { id: { label, words } } } (a bare list of questions is also accepted). */
export function parseFeudImport(text: string, options: { allowNoQuestions?: boolean } = {}): FeudImport {
  const fail = (errors: string[]): FeudImport => ({ ok: false, questions: [], wordLists: null, errors });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail(['This is not valid JSON.']);
  }
  let rawQuestions: unknown = parsed;
  let rawLists: unknown;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as { questions?: unknown; wordLists?: unknown };
    if (!('questions' in obj) || obj.questions === null || obj.questions === undefined) return fail(['Expected a "questions" list: { "questions": [...], "wordLists": { ... } }. Nothing was imported.']);
    rawQuestions = obj.questions;
    rawLists = obj.wordLists;
  }
  const errors: string[] = [];
  const questions: FeudContentQuestion[] = [];
  const qList = Array.isArray(rawQuestions)
    ? rawQuestions
    : rawQuestions && typeof rawQuestions === 'object'
      ? Object.entries(rawQuestions as Record<string, unknown>).map(([id, v]) => (v && typeof v === 'object' ? { id, ...(v as object) } : v))
      : null;
  if (qList === null) errors.push('"questions" must be a list.');
  else if (qList.length === 0 && !options.allowNoQuestions) errors.push('The file has no questions, so nothing was imported (this would erase every saved question).');
  const seen = new Set<string>();
  (qList ?? []).forEach((raw: unknown, i: number) => {
    const label = 'Question ' + (i + 1);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(label + ': must be an object.');
      return;
    }
    const q = raw as Record<string, unknown>;
    let id = typeof q.id === 'string' || typeof q.id === 'number' ? String(q.id).trim() : '';
    if (!id) id = newFeudId([...questions, ...[...seen].map((s) => ({ id: s }))]);
    if (!VALID_ID.test(id)) errors.push(label + ': id "' + id + '" contains an invalid character.');
    if (seen.has(id)) errors.push(label + ': duplicate id "' + id + '".');
    seen.add(id);
    const qtext = typeof q.text === 'string' ? q.text.trim() : '';
    if (!qtext) errors.push(label + ': "text" is required.');
    const answers = toList<unknown>(q.answers)
      .map((a) => {
        if (typeof a === 'string') return { text: a.trim(), aliases: [] as string[] };
        if (!a || typeof a !== 'object') return null;
        const o = a as Record<string, unknown>;
        // Keep any given points as they are, so checkFeudQuestion can refuse bad ones (T51, #120).
        const hasPoints = o.points !== undefined && o.points !== null;
        // The same for a stat (#261). An empty text means no stat.
        const stat = typeof o.stat === 'string' ? o.stat.trim() : o.stat;
        const hasStat = stat !== undefined && stat !== null && stat !== '';
        return {
          text: typeof o.text === 'string' ? o.text.trim() : '',
          aliases: stringList(o.aliases),
          ...(hasPoints ? { points: o.points as number } : {}),
          ...(hasStat ? { stat: stat as string } : {}),
        };
      })
      .filter((a): a is { text: string; aliases: string[] } => a !== null && a.text !== '');
    if (answers.length === 0) errors.push(label + ': needs at least one answer.');
    // Same rule as the editor: 1, 2 or 3; missing means 1. Anything else refuses the whole file.
    const mult = feudMultiplier(q.multiplier) ?? 1;
    errors.push(
      ...checkFeudQuestion(
        { id, text: qtext, multiplier: q.multiplier, answers },
        label + (typeof q.id === 'string' || typeof q.id === 'number' ? ' ("' + String(q.id).trim() + '")' : ''),
        { skipTextAnswersAndId: true },
      ),
    );
    const qLabel = label + (typeof q.id === 'string' || typeof q.id === 'number' ? ' ("' + String(q.id).trim() + '")' : '');
    const ruleIssue = ruleProblem(q.rule);
    if (ruleIssue) errors.push(qLabel + ': ' + ruleIssue);
    const order = typeof q.order === 'number' && Number.isFinite(q.order) ? q.order : i + 1;
    questions.push({
      id,
      text: qtext,
      order,
      ready: q.ready !== false,
      multiplier: mult,
      wordList: typeof q.wordList === 'string' && q.wordList.trim() ? q.wordList.trim() : null,
      answers,
      offBoard: stringList(q.offBoard),
      ...(typeof q.fact === 'string' && q.fact.trim() ? { fact: q.fact.trim() } : {}),
      ...(typeof q.source === 'string' && q.source.trim() ? { source: q.source.trim() } : {}),
      ...(typeof q.rule === 'string' && q.rule.trim() ? { rule: q.rule.trim() } : {}),
    });
  });

  let wordLists: WordListMap | null = null;
  if (rawLists !== undefined && rawLists !== null) {
    if (typeof rawLists !== 'object' || Array.isArray(rawLists)) errors.push('"wordLists" must be an object keyed by list id.');
    else {
      wordLists = {};
      for (const [id, v] of Object.entries(rawLists as Record<string, unknown>)) {
        if (!VALID_ID.test(id)) errors.push('Word list id "' + id + '" contains an invalid character.');
        if (!v || typeof v !== 'object' || Array.isArray(v)) {
          errors.push('Word list "' + id + '": must be { label, words }.');
          continue;
        }
        const o = v as { label?: unknown; words?: unknown };
        if (o.words !== undefined && !Array.isArray(o.words) && typeof o.words !== 'object') {
          errors.push('Word list "' + id + '": "words" must be a list.');
        }
        wordLists[id] = { label: typeof o.label === 'string' ? o.label : id, words: parseWordList(v)?.words ?? [] };
      }
    }
  }
  if (errors.length) return fail(errors);
  return { ok: true, questions, wordLists, errors: [] };
}

/** Replaces the Family Feud questions (and the word lists, when the file has them) in one step. */
export async function importFeud(db: Db, eventId: string, rawData: FeudImport): Promise<Result> {
  const rankPoints = await readRankPointsSetting(db, eventId);
  const data: FeudImport = { ...rawData, questions: rawData.questions.map((q) => withoutDefaultPoints(q, rankPoints)) };
  const live = liveFeudQuestionId(await db.get<unknown>(feudGamePath(eventId)));
  if (live !== null) {
    const current = (await readQuestions(db, eventId)).find((q) => q.id === live);
    const incoming = data.questions.find((q) => q.id === live);
    if (current && (!incoming || JSON.stringify(storedQuestion(current)) !== JSON.stringify(storedQuestion(incoming)))) {
      return { ok: false, error: LIVE_FEUD_MESSAGE + ' The import would change it.' };
    }
  }
  const map: Record<string, unknown> = {};
  const sorted = [...data.questions].sort((a, b) => a.order - b.order);
  sorted.forEach((q, i) => {
    map[q.id] = storedQuestion({ ...q, order: i + 1 });
  });
  await db.set(feudContentPath(eventId), Object.keys(map).length ? map : null);
  let listsMsg = '';
  if (data.wordLists) {
    await writeWordLists(db, eventId, data.wordLists, true);
    listsMsg = ' and ' + Object.keys(data.wordLists).length + ' word list(s)';
  }
  return { ok: true, message: 'Imported ' + data.questions.length + ' question(s)' + listsMsg + '.' };
}

// ---------------------------------------------------------------------------
// Word lists
// ---------------------------------------------------------------------------

export function newWordListId(label: string, existing: readonly string[]): string {
  const base =
    label
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'list';
  let id = base;
  let n = 2;
  while (existing.includes(id)) id = base + '-' + n++;
  return id;
}

/**
 * Writes lists. With replace, Family Feud lists not in "lists" are removed (import replaces).
 * The verse game keeps its suggestion words in the same location under VERSE_WORD_LIST_ID;
 * that list is only changed when the imported file has a list with that id (T128).
 */
async function writeWordLists(db: Db, eventId: string, lists: WordListMap, replace: boolean): Promise<void> {
  if (replace) {
    const path = wordListsPath(eventId);
    const existing = await db.get<unknown>(path);
    if (existing && typeof existing === 'object') {
      const removed = Object.keys(existing).filter(
        (id) => id !== VERSE_WORD_LIST_ID && !Object.prototype.hasOwnProperty.call(lists, id),
      );
      if (removed.length > 0) {
        await db.update(path, Object.fromEntries(removed.map((id) => [id, null])));
      }
    }
  }
  for (const [id, list] of Object.entries(lists)) {
    await saveWordList(db, eventId, id, list);
  }
}

export async function saveBoardWordList(db: Db, eventId: string, id: string, list: WordList, originalId: string | null): Promise<Result> {
  const cleanId = id.trim();
  if (!cleanId) return { ok: false, error: 'The list needs an id.' };
  if (!VALID_ID.test(cleanId)) return { ok: false, error: 'The id cannot contain . # $ / [ or ].' };
  const lists = readWordLists(await db.get<unknown>(wordListsPath(eventId)));
  if (cleanId !== originalId && lists[cleanId]) return { ok: false, error: 'Another list already uses the id "' + cleanId + '".' };
  const words = list.words.map((w) => w.trim()).filter(Boolean);
  if (words.length === 0) return { ok: false, error: 'Enter at least one word (one per line).' };
  await saveWordList(db, eventId, cleanId, { label: list.label.trim() || cleanId, words });
  if (originalId !== null && originalId !== cleanId) {
    // Renamed: move the questions that used the old id, then remove the old list.
    const questions = await readQuestions(db, eventId);
    const updates: Record<string, unknown> = {};
    for (const q of questions) if (q.wordList === originalId) updates[q.id + '/wordList'] = cleanId;
    if (Object.keys(updates).length) await db.update(feudContentPath(eventId), updates);
    await db.set(wordListsPath(eventId) + '/' + originalId, null);
  }
  return { ok: true, message: originalId === null ? 'Word list added.' : 'Word list saved.' };
}

export function exportWordLists(lists: WordListMap): string {
  const out: WordListMap = {};
  for (const id of Object.keys(lists).sort()) out[id] = { label: lists[id].label, words: [...lists[id].words] };
  return JSON.stringify(out, null, 2);
}

export interface WordListsImport {
  ok: boolean;
  lists: WordListMap;
  errors: string[];
}

/** Parses { id: { label, words } } or { "wordLists": { ... } }. */
export function parseWordListsImport(text: string): WordListsImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, lists: {}, errors: ['This is not valid JSON.'] };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, lists: {}, errors: ['Expected an object keyed by list id.'] };
  const obj = parsed as Record<string, unknown>;
  const source = obj.wordLists && typeof obj.wordLists === 'object' && !Array.isArray(obj.wordLists) ? obj.wordLists : obj;
  const r = parseFeudImport(JSON.stringify({ questions: [], wordLists: source }), { allowNoQuestions: true });
  if (!r.ok) return { ok: false, lists: {}, errors: r.errors };
  return { ok: true, lists: r.wordLists ?? {}, errors: [] };
}

/** Adds or replaces the imported lists; other saved lists stay. */
export async function importWordLists(db: Db, eventId: string, lists: WordListMap): Promise<Result> {
  await writeWordLists(db, eventId, lists, false);
  return { ok: true, message: 'Imported ' + Object.keys(lists).length + ' word list(s).' };
}

export { boxCountOf, readStoredQuestions, MAX_BOXES };
