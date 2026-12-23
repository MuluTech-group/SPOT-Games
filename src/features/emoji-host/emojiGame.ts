import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { scoreLogPath } from '../../lib/domain/score';
import type { ScoreEntry, ScoringSettings, TimerSettings } from '../../lib/domain/types';
import {
  LOCKED_STATUS,
  REVEALED_STATUS,
  emojiAnswerPath,
  emojiAnswersPath,
  emojiContentPath,
  emojiGamePath,
  emojiRevealedPath,
  emojiTimerSeconds,
  hasQuestionEntries,
  isAnswerInTime,
  levelScoring,
  normalizeGameState,
  playOrder,
  publicQuestion,
  questionMarker,
  readStoredContent,
  type Choice,
  type EmojiAnswer,
  type EmojiGameState,
  type EmojiQuestion,
} from './emojiData';

export interface ActionResult {
  ok: boolean;
  message: string;
}

async function readState(db: Db, eventId: string): Promise<EmojiGameState> {
  return normalizeGameState(await db.get<Partial<EmojiGameState>>(emojiGamePath(eventId)));
}

/** Message shown when the host tries to leave a question whose answers were not revealed. */
export const REVEAL_FIRST_MESSAGE = 'Reveal this question first';

async function isRevealed(db: Db, eventId: string, questionId: string): Promise<boolean> {
  return (await db.get<unknown>(emojiRevealedPath(eventId, questionId))) === true;
}

async function hasAnswers(db: Db, eventId: string, questionId: string): Promise<boolean> {
  const answers = await db.get<Record<string, EmojiAnswer>>(emojiAnswersPath(eventId, questionId));
  return !!answers && Object.values(answers).some((a) => a != null);
}

/**
 * True when the current question was opened, has answers and was not revealed yet.
 * Moving on from it would lose the points those answers earned.
 */
async function blocksMovingOn(db: Db, eventId: string, state: EmojiGameState): Promise<boolean> {
  const id = state.currentQuestionId;
  if (!id || state.opensAt === null) return false;
  if (!(await hasAnswers(db, eventId, id))) return false;
  return !(await isRevealed(db, eventId, id));
}

async function readPlayList(db: Db, eventId: string): Promise<EmojiQuestion[]> {
  return playOrder(readStoredContent(await db.get<unknown>(emojiContentPath(eventId))));
}

/** Stores validated questions as the emoji content. */
export async function saveEmojiContent(db: Db, eventId: string, questions: EmojiQuestion[]): Promise<void> {
  await db.set(emojiContentPath(eventId), questions);
}

/**
 * Opens a question for answers. Without questionId, opens the current question,
 * or the first selected question when none is current. The timer length is read
 * from settings at this moment, so settings changes apply from the next open.
 */
export async function openQuestion(
  db: Db,
  eventId: string,
  questionId?: string,
  now: number = db.now(),
): Promise<ActionResult> {
  const list = await readPlayList(db, eventId);
  if (list.length === 0) return { ok: false, message: 'No questions imported yet.' };
  const state = await readState(db, eventId);
  const id = questionId ?? state.currentQuestionId ?? list[0].id;
  if (!list.some((q) => q.id === id)) return { ok: false, message: 'That question is not in the play list.' };
  if (id !== state.currentQuestionId && (await blocksMovingOn(db, eventId, state))) {
    return { ok: false, message: REVEAL_FIRST_MESSAGE };
  }
  const timers = await db.get<TimerSettings>(eventPath('settings/timers', eventId));
  const seconds = emojiTimerSeconds(timers);
  // Reopening the same question that was opened, not revealed and already has
  // answers keeps the original opensAt, so earlier answers still count. Only the
  // end moves, so teams without an answer can still send one.
  const reopenSame =
    id === state.currentQuestionId &&
    state.opensAt !== null &&
    (await hasAnswers(db, eventId, id)) &&
    !(await isRevealed(db, eventId, id));
  const opensAt = reopenSame && state.opensAt !== null ? state.opensAt : now;
  const next: EmojiGameState = { status: 'open', currentQuestionId: id, opensAt, endsAt: now + seconds * 1000 };
  const question = list.find((q) => q.id === id)!;
  // Publish only the public part (whole object replaced, so an answer or
  // reference from an earlier reveal is removed).
  await db.update(emojiGamePath(eventId), { ...next, question: publicQuestion(question) });
  return { ok: true, message: 'Question opened for ' + seconds + ' seconds.' };
}

/** Stops answers early. */
export async function lockQuestion(db: Db, eventId: string): Promise<ActionResult> {
  const tx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    const state = normalizeGameState(current as Partial<EmojiGameState> | null);
    if (state.status !== 'open') return undefined;
    return { ...(current ?? {}), ...state, status: { ...LOCKED_STATUS } };
  });
  return tx.committed ? { ok: true, message: 'Answers locked.' } : { ok: false, message: 'The question is not open.' };
}

let keyCounter = 0;
/** Chronologically sortable key in the Firebase push id format. */
function newKey(): string {
  const chars = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
  let time = Date.now();
  let stamp = '';
  for (let i = 0; i < 8; i++) {
    stamp = chars.charAt(time % 64) + stamp;
    time = Math.floor(time / 64);
  }
  keyCounter = (keyCounter + 1) % 4096;
  let random = '';
  for (let i = 0; i < 9; i++) random += chars.charAt(Math.floor(Math.random() * 64));
  return stamp + random + keyCounter.toString(36).padStart(3, '0');
}

export interface RevealResult extends ActionResult {
  scoredTeamIds: string[];
  alreadyScored: boolean;
}

/**
 * Reveals the current question and scores every team whose in-time answer is correct.
 * Scoring runs in one transaction on the score log and is skipped when any entry for
 * this question already exists, so revealing twice never double-scores.
 */
export async function revealQuestion(db: Db, eventId: string, now: number = db.now()): Promise<RevealResult> {
  const state = await readState(db, eventId);
  const questionId = state.currentQuestionId;
  // A question closed early (for example with Close game on /host) can still be
  // revealed while it was opened and not revealed yet. It scores with the
  // original opensAt and endsAt, which closing does not change.
  const closedEarly =
    !!questionId &&
    state.status === 'closed' &&
    state.opensAt !== null &&
    !(await isRevealed(db, eventId, questionId));
  if (!questionId || (state.status === 'closed' && !closedEarly)) {
    return { ok: false, message: 'Open a question first.', scoredTeamIds: [], alreadyScored: false };
  }
  const questions = readStoredContent(await db.get<unknown>(emojiContentPath(eventId)));
  const question = questions.find((q) => q.id === questionId);
  if (!question) {
    return { ok: false, message: 'The current question was not found.', scoredTeamIds: [], alreadyScored: false };
  }
  const answers = (await db.get<Record<string, EmojiAnswer>>(emojiAnswersPath(eventId, questionId))) ?? {};
  const scoring = levelScoring(await db.get<ScoringSettings>(eventPath('settings/scoring', eventId)), question.level);
  const correctTeamIds = Object.keys(answers)
    .filter((teamId) => {
      const a = answers[teamId];
      return a && a.choice === question.answer && isAnswerInTime(a, state);
    })
    .sort();

  let alreadyScored = false;
  const tx = await db.runTransaction<Record<string, ScoreEntry>>(scoreLogPath(eventId), (current) => {
    const log = current ?? {};
    if (hasQuestionEntries(log, questionId)) {
      alreadyScored = true;
      return undefined;
    }
    alreadyScored = false;
    if (correctTeamIds.length === 0) return undefined;
    const next = { ...log };
    for (const teamId of correctTeamIds) {
      const entry: ScoreEntry = {
        teamId,
        points: scoring.points,
        categoryId: scoring.categoryId,
        activityId: scoring.activityId,
        reason: scoring.activityName + ' ' + questionMarker(questionId),
        at: now,
        byRole: 'host',
        undone: false,
        undoOf: null,
      };
      next[newKey()] = entry;
    }
    return next;
  });

  // Reveal: now the leaders may see the answer and the reference.
  await db.update(emojiGamePath(eventId), {
    status: { ...REVEALED_STATUS },
    question: { ...publicQuestion(question), answer: question.answer, reference: question.reference ?? '' },
  });
  await db.set(emojiRevealedPath(eventId, questionId), true);
  const scored = tx.committed ? correctTeamIds : [];
  return {
    ok: true,
    message: alreadyScored
      ? 'Already revealed: points were not added again.'
      : 'Revealed. ' + scored.length + ' team(s) scored ' + scoring.points + ' point(s).',
    scoredTeamIds: scored,
    alreadyScored,
  };
}

/** Moves to the next selected question (closed, not yet open). */
export async function nextQuestion(db: Db, eventId: string): Promise<ActionResult> {
  const list = await readPlayList(db, eventId);
  if (list.length === 0) return { ok: false, message: 'No questions imported yet.' };
  const state = await readState(db, eventId);
  if (await blocksMovingOn(db, eventId, state)) return { ok: false, message: REVEAL_FIRST_MESSAGE };
  const index = state.currentQuestionId ? list.findIndex((q) => q.id === state.currentQuestionId) : -1;
  if (index >= list.length - 1 && state.currentQuestionId) {
    await db.update(emojiGamePath(eventId), { status: 'closed' });
    return { ok: false, message: 'That was the last question.' };
  }
  const next = list[index + 1];
  await db.update(emojiGamePath(eventId), { status: 'closed', currentQuestionId: next.id, opensAt: null, endsAt: null });
  return { ok: true, message: 'Next question ready. Press Open.' };
}

/** Selects a question from the play list (closed). */
export async function selectQuestion(db: Db, eventId: string, questionId: string): Promise<ActionResult> {
  const state = await readState(db, eventId);
  if (questionId !== state.currentQuestionId && (await blocksMovingOn(db, eventId, state))) {
    return { ok: false, message: REVEAL_FIRST_MESSAGE };
  }
  await db.update(emojiGamePath(eventId), { status: 'closed', currentQuestionId: questionId, opensAt: null, endsAt: null });
  return { ok: true, message: 'Question selected. Press Open.' };
}

export type SubmitResult = 'saved' | 'already-answered' | 'not-open' | 'late';

/**
 * Saves a leader's answer. The FIRST tap is final: the transaction refuses to
 * overwrite an existing answer. Answers are refused unless the question is open
 * and the time is not after endsAt (checked again when the write runs, so an
 * answer queued while offline cannot land late).
 */
export async function submitAnswer(
  db: Db,
  eventId: string,
  questionId: string,
  teamId: string,
  choice: Choice,
  now: () => number = () => db.now(),
): Promise<SubmitResult> {
  const state = await readState(db, eventId);
  if (state.status !== 'open' || state.currentQuestionId !== questionId) return 'not-open';
  if (state.endsAt !== null && now() > state.endsAt) return 'late';

  const existing = await db.get<EmojiAnswer>(emojiAnswerPath(eventId, questionId, teamId));
  if (existing) return 'already-answered';

  let refusedExisting = false;
  const tx = await db.runTransaction<EmojiAnswer>(emojiAnswerPath(eventId, questionId, teamId), (current) => {
    if (current) {
      refusedExisting = true;
      return undefined;
    }
    refusedExisting = false;
    return { choice, at: now() };
  });
  if (tx.committed) return 'saved';
  return refusedExisting ? 'already-answered' : 'already-answered';
}
