import type { Db } from '../../lib/db/types';
import { canReplaceAnswer, phoneTag } from '../../lib/domain/leaderPhone';
import { eventPath } from '../../lib/db/event';
import { scoreLogPath } from '../../lib/domain/score';
import { readSpeedBonus } from '../../lib/domain/bonusPoints';
import { speedBonuses } from '../../lib/domain/speedBonus';
import { closeEarlyArrival } from '../../lib/domain/teams';
import { lockVerse } from '../verse-panel/verseData';
import { syncGamePoints } from '../../lib/domain/gamePoints';
import type { ScoreEntry, ScoringSettings, TimerSettings } from '../../lib/domain/types';
import {
  COUNTDOWN_MS,
  COUNTDOWN_STATUS,
  EMOJI_SPEED_ACTIVITY_ID,
  LOCKED_STATUS,
  PRACTICE_EMOJI_QUESTION,
  PRACTICE_ID,
  REVEALED_STATUS,
  correctTeams,
  effectivePhase,
  emojiAnswerPath,
  emojiAnswersPath,
  emojiContentPath,
  emojiGamePath,
  emojiPracticeAnswersPath,
  emojiRevealedPath,
  emojiTimerSeconds,
  hasQuestionEntries,
  inStepCooldown,
  isAnswerInTime,
  isPractice,
  practiceAnswersOfRound,
  practiceRoundOf,
  levelScoring,
  meaningOf,
  normalizeGameState,
  playOrder,
  publicQuestion,
  questionMarker,
  readStoredContent,
  type Choice,
  type EmojiAnswer,
  type EmojiGameState,
  type EmojiQuestion,
  type EmojiStatus,
} from './emojiData';

export interface ActionResult {
  ok: boolean;
  message: string;
}

/**
 * The step the main host button was showing when tapped: effective phase and question id.
 * When given, the action only runs if the game is still on that step (checked inside a
 * transaction on games/emoji), so double taps and two host devices cannot skip a step.
 */
export interface ExpectedStep {
  status: EmojiStatus;
  questionId: string | null;
}

const STALE_STEP: ActionResult = { ok: false, message: 'The game already moved on. Check the status and tap again.' };

function stepMatches(state: EmojiGameState, now: number, expected: ExpectedStep | undefined): boolean {
  if (!expected) return true;
  return effectivePhase(state, now) === expected.status && state.currentQuestionId === expected.questionId;
}

/** Checks both the expected step and the shared 2-second step cooldown when a host tap passes ExpectedStep. */
function stepAllowed(state: EmojiGameState, now: number, expected: ExpectedStep | undefined): boolean {
  if (!expected) return true;
  return stepMatches(state, now, expected) && !inStepCooldown(state, now);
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

/** Raw revealed flags: games/emoji/revealed/{questionId} = true. */
async function revealedFlags(db: Db, eventId: string): Promise<Record<string, unknown>> {
  return (await db.get<Record<string, unknown>>(eventPath('games/emoji/revealed', eventId))) ?? {};
}

/** A real question counts as played once it was revealed, or once it has score entries. */
function playedIn(revealed: Record<string, unknown>, log: Record<string, ScoreEntry>, id: string): boolean {
  return revealed[id] === true || hasQuestionEntries(log, id);
}

/** The first question in play order that was not played, or null. */
export async function firstUnplayedQuestionId(db: Db, eventId: string): Promise<string | null> {
  const list = await readPlayList(db, eventId);
  const revealed = await revealedFlags(db, eventId);
  const log = (await db.get<Record<string, ScoreEntry>>(scoreLogPath(eventId))) ?? {};
  return list.find((q) => !playedIn(revealed, log, q.id))?.id ?? null;
}

/**
 * Step 1: Starts the emoji game with a 5-second countdown.
 * Continues with the first unplayed question (or the selected unplayed question).
 * Never writes question text or choices to the public game node yet.
 * This is the start of Game 1, so it also locks and scores the verse.
 */
export async function startGame(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const list = await readPlayList(db, eventId);
  if (list.length === 0) return { ok: false, message: 'No questions imported yet.' };
  const rawBefore = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  const state = normalizeGameState(rawBefore as Partial<EmojiGameState> | null);
  const eff = effectivePhase(state, now);
  if (eff !== 'closed' && !(isPractice(rawBefore) && eff === 'revealed')) {
    return { ok: false, message: 'Finish the current question first.' };
  }
  if (!isPractice(rawBefore) && (await blocksMovingOn(db, eventId, state))) {
    return { ok: false, message: REVEAL_FIRST_MESSAGE };
  }
  if (!stepAllowed(state, now, expected)) return STALE_STEP;

  const revealed = await revealedFlags(db, eventId);
  const log = (await db.get<Record<string, ScoreEntry>>(scoreLogPath(eventId))) ?? {};
  const selectedOk =
    !isPractice(rawBefore) &&
    state.currentQuestionId !== null &&
    list.some((q) => q.id === state.currentQuestionId) &&
    !playedIn(revealed, log, state.currentQuestionId);
  const id = selectedOk ? state.currentQuestionId! : (list.find((q) => !playedIn(revealed, log, q.id))?.id ?? null);
  if (!id) return { ok: false, message: 'All questions have been played.' };

  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<EmojiGameState>);
    const curEff = effectivePhase(s, now);
    if ((curEff !== 'closed' && !(isPractice(c) && curEff === 'revealed')) || !stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    return {
      ...c,
      status: { ...COUNTDOWN_STATUS },
      currentQuestionId: id,
      countdownEndsAt: now + COUNTDOWN_MS,
      opensAt: null,
      endsAt: null,
      lockedAt: null,
      stepChangedAt: now,
      question: null,
      practice: null,
      practiceReturnId: null,
      // When Game 1 first started for real. Saved with the start itself, so early
      // arrival can still tell which guests were there when it started if closing it fails.
      gameOneStartedAt: typeof c.gameOneStartedAt === 'number' ? c.gameOneStartedAt : now,
    };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Could not start the game.' };
  // Only the device whose start was accepted gets here.
  await syncGamePoints(db, eventId, 'emoji');
  // The game goes on if early arrival can't be closed; the host page then finishes it (useEarlyArrivalClose).
  let earlyArrivalFailed = false;
  try {
    await closeEarlyArrival(db, eventId, now);
  } catch {
    earlyArrivalFailed = true;
  }
  // The game goes on if the verse can't be scored; the host pages then finish it (useVerseScoring).
  const verse = await lockVerse(db, eventId).catch(() => ({ message: 'The verse could not be scored yet. Open its host page.' }));
  const early = earlyArrivalFailed ? ' Early arrival points could not be saved yet. This page will try again.' : '';
  return { ok: true, message: ('Game starting: 5 second countdown. ' + verse.message + early).trim() };
}

/**
 * Fallback for Step 2 -> Step 3 (#247): Starts answers for a question that is still in the
 * "shown" step: the host page was closed or offline when the countdown ended, or the game
 * was in the old "shown" step when the new version was published (real or practice).
 * Publishes the public question (emojis + A-D options, no answer) so phones unlock.
 */
export async function startAnswers(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  const practice = isPractice(raw);
  const state = normalizeGameState(raw as Partial<EmojiGameState> | null);
  if (!stepAllowed(state, now, expected)) return STALE_STEP;
  if (effectivePhase(state, now) !== 'shown') {
    return { ok: false, message: 'Wait for the question to be shown first.' };
  }
  const question = practice
    ? PRACTICE_EMOJI_QUESTION
    : (await readPlayList(db, eventId)).find((q) => q.id === state.currentQuestionId);
  if (!question) return { ok: false, message: 'The current question was not found.' };

  const timers = await db.get<TimerSettings>(eventPath('settings/timers', eventId));
  const seconds = emojiTimerSeconds(timers, question.level);

  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<EmojiGameState>);
    if (effectivePhase(s, now) !== 'shown' || s.currentQuestionId !== question.id || !stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    return {
      ...c,
      status: 'open',
      currentQuestionId: question.id,
      countdownEndsAt: null,
      opensAt: now,
      endsAt: now + seconds * 1000,
      lockedAt: null,
      stepChangedAt: now,
      question: publicQuestion(question),
    };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Could not start answers.' };
  if (!practice) await syncGamePoints(db, eventId, 'emoji');
  return {
    ok: true,
    message: (practice ? 'Practice answers' : 'Answers') + ' open for ' + seconds + ' seconds.',
  };
}

/**
 * Step 3 -> Step 4: Ends answering time early and locks phones immediately.
 */
export async function endTimeEarly(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<EmojiGameState>);
    if (s.status !== 'open') return undefined;
    if (!stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    return {
      ...c,
      status: { ...LOCKED_STATUS },
      lockedAt: now,
      endsAt: s.endsAt !== null ? Math.min(s.endsAt, now) : now,
      stepChangedAt: now,
    };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Answers are not open.' };
  if (!isPractice(await db.get<unknown>(emojiGamePath(eventId)))) await syncGamePoints(db, eventId, 'emoji');
  return { ok: true, message: 'Time ended early. Answers locked.' };
}

/** Alias kept for callers that used lockQuestion. */
export const lockQuestion = endTimeEarly;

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
 * Step 4 -> Step 5: Reveals the current question and scores every team whose in-time answer is correct,
 * plus the speed bonus for the fastest correct teams.
 * Only allowed once phones are locked (after 0:00 or End time early), or if closed early from /host.
 * Scoring runs in one transaction on the score log and is skipped when any entry for
 * this question already exists, so revealing twice or from two host pages never double-scores.
 */
export async function revealQuestion(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<RevealResult> {
  const rawState = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  if (isPractice(rawState)) return revealPractice(db, eventId, now, expected);
  const state = normalizeGameState(rawState as Partial<EmojiGameState> | null);
  const eff = effectivePhase(state, now);
  const questionId = state.currentQuestionId;
  // A question closed early (for example with Close game on /host) can still be
  // revealed while it was opened and not revealed yet.
  const closedEarly =
    !!questionId &&
    state.status === 'closed' &&
    state.opensAt !== null &&
    !(await isRevealed(db, eventId, questionId));
  if (!questionId || (eff !== 'locked' && !closedEarly)) {
    const msg =
      eff === 'open'
        ? 'Wait for time to end or press End time early first.'
        : eff === 'revealed'
          ? 'Already revealed.'
          : 'No locked question to reveal.';
    return { ok: false, message: msg, scoredTeamIds: [], alreadyScored: false };
  }
  if (!stepAllowed(state, now, expected)) {
    return { ...STALE_STEP, scoredTeamIds: [], alreadyScored: false };
  }
  const questions = readStoredContent(await db.get<unknown>(emojiContentPath(eventId)));
  const question = questions.find((q) => q.id === questionId);
  if (!question) {
    return { ok: false, message: 'The current question was not found.', scoredTeamIds: [], alreadyScored: false };
  }
  const answers = (await db.get<Record<string, EmojiAnswer>>(emojiAnswersPath(eventId, questionId))) ?? {};
  const scoring = levelScoring(await db.get<ScoringSettings>(eventPath('settings/scoring', eventId)), question.level);
  const correctTeamIds = correctTeams(answers, question.answer, state).map((t) => t.teamId);
  const bonuses = speedBonuses(
    correctTeams(answers, question.answer, state),
    readSpeedBonus(await db.get(eventPath('settings/speedBonus', eventId))),
  );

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
      // The bonus has its own entry, written in the same step as the points, so it is never given twice.
      const bonus = bonuses.find((b) => b.teamId === teamId);
      if (bonus) {
        next[newKey()] = {
          ...entry,
          points: bonus.points,
          activityId: EMOJI_SPEED_ACTIVITY_ID,
          reason: 'Emoji speed bonus ' + questionMarker(questionId),
        };
      }
    }
    return next;
  });

  // Reveal: now the leaders may see the answer, the reference and the meaning.
  const meaning = meaningOf(question);
  const revealTx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<EmojiGameState>);
    if (s.currentQuestionId !== questionId || !stepAllowed(s, now, expected)) return undefined;
    return {
      ...c,
      status: { ...REVEALED_STATUS },
      stepChangedAt: now,
      question: {
        ...publicQuestion(question),
        answer: question.answer,
        reference: question.reference ?? '',
        ...(meaning ? { meaning } : {}),
      },
    };
  });
  if (!revealTx.committed) return { ...STALE_STEP, scoredTeamIds: [], alreadyScored: false };
  await db.update(emojiGamePath(eventId), { ['revealed/' + questionId]: true, ['playedAt/' + questionId]: now });
  const scored = tx.committed ? correctTeamIds : [];
  // The points of this question are given now: "Still to win" drops.
  await syncGamePoints(db, eventId, 'emoji');
  return {
    ok: true,
    message: alreadyScored
      ? 'Already revealed: points were not added again.'
      : 'Revealed. ' + scored.length + ' team(s) scored ' + scoring.points + ' point(s).',
    scoredTeamIds: scored,
    alreadyScored,
  };
}

/**
 * Step 5 -> next question open (or End game after the last question) (#247):
 * One press opens the next question at once, in one transaction: status open, opensAt now,
 * endsAt from the timer of that question's level, and the public question. The big screen
 * and every phone get the question at the same moment, so there is no "shown" step in between.
 */
export async function nextQuestion(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  if (isPractice(await db.get<unknown>(emojiGamePath(eventId)))) return endPractice(db, eventId, now, expected);
  const list = await readPlayList(db, eventId);
  if (list.length === 0) return { ok: false, message: 'No questions imported yet.' };
  const state = await readState(db, eventId);
  const eff = effectivePhase(state, now);
  if (eff !== 'revealed') return { ok: false, message: REVEAL_FIRST_MESSAGE };
  if (!stepAllowed(state, now, expected)) return STALE_STEP;
  const index = state.currentQuestionId ? list.findIndex((q) => q.id === state.currentQuestionId) : -1;
  if (index >= list.length - 1 && state.currentQuestionId) {
    return endGame(db, eventId, now, expected);
  }
  const next = list[index + 1];
  const timers = await db.get<TimerSettings>(eventPath('settings/timers', eventId));
  const seconds = emojiTimerSeconds(timers, next.level);
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<EmojiGameState>);
    if (
      effectivePhase(s, now) !== 'revealed' ||
      s.currentQuestionId !== state.currentQuestionId ||
      !stepAllowed(s, now, expected)
    ) {
      stale = true;
      return undefined;
    }
    return {
      ...c,
      status: 'open',
      currentQuestionId: next.id,
      countdownEndsAt: null,
      opensAt: now,
      endsAt: now + seconds * 1000,
      lockedAt: null,
      stepChangedAt: now,
      question: publicQuestion(next),
    };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Could not move to the next question.' };
  await syncGamePoints(db, eventId, 'emoji');
  return { ok: true, message: 'Next question open for ' + seconds + ' seconds. Phones can answer now.' };
}

/**
 * After the 5 second countdown of "Start game" (or "Start practice"), the host page opens the
 * question by itself (#247), with its full time. Only a stored countdown that has ended is
 * opened, in one guarded transaction, so two host devices open it once and the timer starts once.
 * A stored "shown" step (a game from the old flow) is left for the fallback "Start answers" button.
 */
export async function openAfterCountdown(
  db: Db,
  eventId: string,
  now: number = db.now(),
): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  const practice = isPractice(raw);
  const state = normalizeGameState(raw as Partial<EmojiGameState> | null);
  const ended = state.status === 'countdown' && state.countdownEndsAt !== null && now >= state.countdownEndsAt;
  if (!ended) return { ok: false, message: 'The countdown is not finished.' };
  const question = practice
    ? PRACTICE_EMOJI_QUESTION
    : (await readPlayList(db, eventId)).find((q) => q.id === state.currentQuestionId);
  if (!question) return { ok: false, message: 'The current question was not found.' };
  const timers = await db.get<TimerSettings>(eventPath('settings/timers', eventId));
  const seconds = emojiTimerSeconds(timers, question.level);

  const tx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<EmojiGameState>);
    if (s.status !== 'countdown' || s.countdownEndsAt === null || now < s.countdownEndsAt) return undefined;
    if (s.currentQuestionId !== question.id || isPractice(c) !== practice) return undefined;
    return {
      ...c,
      status: 'open',
      currentQuestionId: question.id,
      countdownEndsAt: null,
      opensAt: now,
      endsAt: now + seconds * 1000,
      lockedAt: null,
      stepChangedAt: now,
      question: publicQuestion(question),
    };
  });
  if (!tx.committed) return { ok: false, message: 'The question is already open.' };
  if (!practice) await syncGamePoints(db, eventId, 'emoji');
  return {
    ok: true,
    message: (practice ? 'Practice answers' : 'Answers') + ' open for ' + seconds + ' seconds.',
  };
}

/** Ends the game and returns the big screen to the leaderboard. */
export async function endGame(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const state = await readState(db, eventId);
  if (await blocksMovingOn(db, eventId, state)) return { ok: false, message: REVEAL_FIRST_MESSAGE };
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<EmojiGameState>);
    if (!stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    return {
      ...c,
      status: 'closed',
      countdownEndsAt: null,
      opensAt: null,
      endsAt: null,
      lockedAt: null,
      stepChangedAt: now,
      question: null,
    };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Could not end the game.' };
  if (!isPractice(await db.get<unknown>(emojiGamePath(eventId)))) await syncGamePoints(db, eventId, 'emoji', { ended: true });
  return { ok: true, message: 'Game ended. Big screen returned to the leaderboard.' };
}

/** Selects a question from the play list while closed (or revealed). */
export async function selectQuestion(
  db: Db,
  eventId: string,
  questionId: string,
  now: number = db.now(),
): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  const state = normalizeGameState(raw as Partial<EmojiGameState> | null);
  const eff = effectivePhase(state, now);
  if (eff === 'countdown' || eff === 'shown' || eff === 'open' || eff === 'locked') {
    return { ok: false, message: REVEAL_FIRST_MESSAGE };
  }
  if (isPractice(raw)) {
    await db.update(emojiGamePath(eventId), {
      status: 'closed',
      currentQuestionId: questionId,
      countdownEndsAt: null,
      opensAt: null,
      endsAt: null,
      lockedAt: null,
      stepChangedAt: null,
      practice: null,
      practiceReturnId: null,
      question: null,
    });
    return { ok: true, message: 'Question selected. Press Start game.' };
  }
  if (questionId !== state.currentQuestionId && (await blocksMovingOn(db, eventId, state))) {
    return { ok: false, message: REVEAL_FIRST_MESSAGE };
  }
  await db.update(emojiGamePath(eventId), {
    status: 'closed',
    currentQuestionId: questionId,
    countdownEndsAt: null,
    opensAt: null,
    endsAt: null,
    lockedAt: null,
    stepChangedAt: null,
    question: null,
  });
  return { ok: true, message: 'Question selected. Press Start game.' };
}

/** Label of the one large host button for the current step. */
export function mainButtonLabel(
  phase: EmojiStatus,
  isLastQuestion: boolean,
  practice: boolean,
  closedEarly: boolean,
): string {
  if (phase === 'closed') return closedEarly ? 'Reveal answer' : 'Start game';
  if (phase === 'countdown') return 'Starting…';
  if (phase === 'shown') return 'Start answers';
  if (phase === 'open') return 'End time early';
  if (phase === 'locked') return 'Reveal answer';
  if (practice) return 'End practice';
  return isLastQuestion ? 'End game' : 'Next question';
}

/** Runs the action for the one large host button, guarded by ExpectedStep. */
export async function pressMainButton(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  const state = normalizeGameState(raw as Partial<EmojiGameState> | null);
  const eff = effectivePhase(state, now);
  const guard: ExpectedStep = expected ?? { status: eff, questionId: state.currentQuestionId };
  if (!stepAllowed(state, now, guard)) {
    return STALE_STEP;
  }
  if (eff === 'closed') {
    const closedEarly =
      !isPractice(raw) &&
      !!state.currentQuestionId &&
      state.opensAt !== null &&
      !(await isRevealed(db, eventId, state.currentQuestionId));
    if (closedEarly) return revealQuestion(db, eventId, now, guard);
    return startGame(db, eventId, now, guard);
  }
  if (eff === 'countdown') return { ok: false, message: 'Countdown in progress.' };
  if (eff === 'shown') return startAnswers(db, eventId, now, guard);
  if (eff === 'open') return endTimeEarly(db, eventId, now, guard);
  if (eff === 'locked') return revealQuestion(db, eventId, now, guard);
  return nextQuestion(db, eventId, now, guard);
}

export type SubmitResult = 'saved' | 'already-answered' | 'not-open' | 'late';

/** One tap on the leader's phone: a choice, or Submit for that choice. */
export interface AnswerTap {
  choice: Choice;
  /** When the leader tapped (shared clock). */
  at: number;
  /** True for the Submit button. */
  submit: boolean;
  /** #263: leader phone record of the phone that kept this tap. */
  leaderPhoneAt?: number;
}

/**
 * Saves a leader's tap. A choice can be changed until it is submitted: the
 * transaction refuses to change an answer that has submittedAt. Taps are refused
 * unless the question is open and the time is not after endsAt (checked when the
 * tap is sent, so one that waited for the connection cannot land late).
 */
export async function sendAnswer(
  db: Db,
  eventId: string,
  questionId: string,
  teamId: string,
  tap: AnswerTap,
  now: () => number = () => db.now(),
  /** #150, practice only: the practice round the phone was on when it tapped. */
  tapRound?: number,
): Promise<SubmitResult> {
  const tag = phoneTag(db, eventId, teamId);
  const state = await readState(db, eventId);
  if (state.status !== 'open' || state.currentQuestionId !== questionId) return 'not-open';
  if (state.endsAt !== null && now() > state.endsAt) return 'late';

  const path = emojiAnswerPath(eventId, questionId, teamId);
  // #150: a practice answer carries the id of its practice round.
  const rawGame = questionId === PRACTICE_ID ? await db.get<unknown>(emojiGamePath(eventId)) : null;
  const practice = questionId === PRACTICE_ID && isPractice(rawGame);
  const round = practice ? practiceRoundOf(rawGame) : 0;
  // #150: a tap from an earlier practice round is never saved into the current one.
  if (practice && tapRound !== undefined && tapRound !== round) return 'not-open';
  const fromEarlierRound = (a: EmojiAnswer | null | undefined) => practice && a != null && a.practiceRound !== round;
  const before = await db.get<EmojiAnswer>(path);
  if (before?.submittedAt != null && !fromEarlierRound(before)) return 'already-answered';
  const tx = await db.runTransaction<EmojiAnswer & { leaderPhoneAt?: number }>(path, (current) => {
    // An answer left from an earlier practice round does not lock this round.
    if (current?.submittedAt != null && !fromEarlierRound(current)) return undefined;
    // #263: a late save from an old leader phone never replaces a newer phone's answer.
    if (!canReplaceAnswer(current, tag)) return undefined;
    const answer: EmojiAnswer & { leaderPhoneAt?: number } = { choice: tap.choice, at: tap.at, ...tag };
    if (tap.submit) answer.submittedAt = tap.at;
    if (practice) answer.practiceRound = round;
    return answer;
  });
  return tx.committed ? 'saved' : 'already-answered';
}

/** Chooses and submits in one step: pretend teams and tests. */
export async function submitAnswer(
  db: Db,
  eventId: string,
  questionId: string,
  teamId: string,
  choice: Choice,
  now: () => number = () => db.now(),
): Promise<SubmitResult> {
  return sendAnswer(db, eventId, questionId, teamId, { choice, at: now(), submit: true }, now);
}

// ---------------------------------------------------------------------------
// Practice question (T33) — uses the exact same step-by-step flow, without points.
// ---------------------------------------------------------------------------

/**
 * Start practice: starts the built-in practice question with the 5-second countdown.
 * Practice answers from an earlier practice round are cleared first, so every
 * practice round starts empty. Real questions, revealed flags and scores are untouched.
 */
export async function startPractice(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  const state = normalizeGameState(raw as Partial<EmojiGameState> | null);
  const eff = effectivePhase(state, now);
  if (eff === 'countdown' || eff === 'shown' || eff === 'open' || eff === 'locked') {
    return { ok: false, message: 'Finish the current question first.' };
  }
  if (!isPractice(raw) && (await blocksMovingOn(db, eventId, state))) {
    return { ok: false, message: REVEAL_FIRST_MESSAGE };
  }
  const returnId = isPractice(raw)
    ? (typeof raw?.practiceReturnId === 'string' ? raw.practiceReturnId : null)
    : state.currentQuestionId;
  await db.update(emojiGamePath(eventId), {
    status: { ...COUNTDOWN_STATUS },
    currentQuestionId: PRACTICE_ID,
    countdownEndsAt: now + COUNTDOWN_MS,
    opensAt: null,
    endsAt: null,
    lockedAt: null,
    stepChangedAt: now,
    practice: true,
    practiceRound: now,
    practiceReturnId: returnId,
    question: null,
  });
  // #150: clear after the new round id is saved, so an old answer that arrives in between is cleared too.
  await db.set(emojiPracticeAnswersPath(eventId), null);
  return { ok: true, message: 'Practice starting: 5 second countdown. No points.' };
}

/** Reveals the practice question. Never writes to the score log or to the revealed flags. */
async function revealPractice(
  db: Db,
  eventId: string,
  now: number,
  expected?: ExpectedStep,
): Promise<RevealResult> {
  const raw = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  const state = normalizeGameState(raw as Partial<EmojiGameState> | null);
  const eff = effectivePhase(state, now);
  const closedEarly = state.status === 'closed' && state.opensAt !== null;
  if (eff !== 'locked' && !closedEarly) {
    const msg =
      eff === 'open'
        ? 'Wait for time to end or press End time early first.'
        : eff === 'revealed'
          ? 'Practice already revealed. Press End practice.'
          : 'No locked practice question to reveal.';
    return { ok: false, message: msg, scoredTeamIds: [], alreadyScored: false };
  }
  if (!stepAllowed(state, now, expected)) {
    return { ...STALE_STEP, scoredTeamIds: [], alreadyScored: false };
  }
  const revealTx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<EmojiGameState>);
    const curEff = effectivePhase(s, now);
    const curClosedEarly = s.status === 'closed' && s.opensAt !== null;
    if ((curEff !== 'locked' && !curClosedEarly) || !stepAllowed(s, now, expected)) {
      return undefined;
    }
    return {
      ...c,
      status: { ...REVEALED_STATUS },
      stepChangedAt: now,
      question: {
        ...publicQuestion(PRACTICE_EMOJI_QUESTION),
        answer: PRACTICE_EMOJI_QUESTION.answer,
        reference: PRACTICE_EMOJI_QUESTION.reference,
      },
    };
  });
  if (!revealTx.committed) {
    return { ...STALE_STEP, scoredTeamIds: [], alreadyScored: false };
  }
  const answers = practiceAnswersOfRound(
    await db.get<Record<string, EmojiAnswer>>(emojiPracticeAnswersPath(eventId)),
    practiceRoundOf(raw),
  );
  const right = Object.keys(answers).filter((t) => {
    const a = answers[t];
    return a && a.choice === PRACTICE_EMOJI_QUESTION.answer && isAnswerInTime(a, state);
  });
  return {
    ok: true,
    message: 'Practice revealed. ' + right.length + ' team(s) right. No points.',
    scoredTeamIds: [],
    alreadyScored: false,
  };
}

/** Values that put the game back on the first unplayed real question, closed. */
async function afterPracticeValues(db: Db, eventId: string): Promise<Record<string, unknown>> {
  const target = await firstUnplayedQuestionId(db, eventId);
  const raw = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  let current: string | null = target;
  if (current === null) {
    const list = await readPlayList(db, eventId);
    const before = raw?.practiceReturnId;
    current = typeof before === 'string' && list.some((q) => q.id === before) ? before : (list[list.length - 1]?.id ?? null);
  }
  return {
    status: 'closed',
    currentQuestionId: current,
    countdownEndsAt: null,
    opensAt: null,
    endsAt: null,
    lockedAt: null,
    practice: null,
    practiceReturnId: null,
    question: null,
  };
}

/** End practice: back to the first unplayed real question (closed, press Start game). */
export async function endPractice(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  const state = normalizeGameState(raw as Partial<EmojiGameState> | null);
  const eff = effectivePhase(state, now);
  if (eff === 'countdown' || eff === 'shown' || eff === 'open' || eff === 'locked') {
    return { ok: false, message: REVEAL_FIRST_MESSAGE };
  }
  if (!stepAllowed(state, now, expected)) return STALE_STEP;
  const values = await afterPracticeValues(db, eventId);
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(emojiGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<EmojiGameState>);
    const curEff = effectivePhase(s, now);
    if (curEff === 'countdown' || curEff === 'shown' || curEff === 'open' || curEff === 'locked') return undefined;
    if (!stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    return { ...c, ...values, stepChangedAt: now };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: REVEAL_FIRST_MESSAGE };
  return { ok: true, message: 'Practice finished. Press Start game when ready.' };
}

/**
 * Opens a question directly into Step 3 (answering). Kept for existing tests and
 * helpers; the host UI runs Step 1 -> Step 2 -> Step 3 via startGame / startAnswers.
 */
export async function openQuestion(
  db: Db,
  eventId: string,
  questionId?: string,
  now: number = db.now(),
): Promise<ActionResult> {
  const list = await readPlayList(db, eventId);
  const rawBefore = await db.get<Record<string, unknown>>(emojiGamePath(eventId));
  if (isPractice(rawBefore)) {
    const ph = effectivePhase(normalizeGameState(rawBefore as Partial<EmojiGameState>), now);
    if (ph === 'shown') return startAnswers(db, eventId, now);
    if (ph !== 'open' && ph !== 'locked') {
      await db.update(emojiGamePath(eventId), await afterPracticeValues(db, eventId));
      const target = await firstUnplayedQuestionId(db, eventId);
      if (target === null) return { ok: false, message: 'Practice finished. No unplayed question left.' };
      return openQuestion(db, eventId, target, now);
    }
    const timers = await db.get<TimerSettings>(eventPath('settings/timers', eventId));
    const seconds = emojiTimerSeconds(timers, PRACTICE_EMOJI_QUESTION.level);
    await db.update(emojiGamePath(eventId), {
      status: 'open',
      endsAt: now + seconds * 1000,
      lockedAt: null,
      countdownEndsAt: null,
      stepChangedAt: now,
      question: publicQuestion(PRACTICE_EMOJI_QUESTION),
    });
    return { ok: true, message: 'Practice opened for ' + seconds + ' seconds. No points.' };
  }
  if (list.length === 0) return { ok: false, message: 'No questions imported yet.' };
  const state = await readState(db, eventId);
  const id = questionId ?? state.currentQuestionId ?? list[0].id;
  if (!list.some((q) => q.id === id)) return { ok: false, message: 'That question is not in the play list.' };
  if (id !== state.currentQuestionId && (await blocksMovingOn(db, eventId, state))) {
    return { ok: false, message: REVEAL_FIRST_MESSAGE };
  }
  const question = list.find((q) => q.id === id)!;
  const timers = await db.get<TimerSettings>(eventPath('settings/timers', eventId));
  const seconds = emojiTimerSeconds(timers, question.level);
  const reopenSame =
    id === state.currentQuestionId &&
    state.opensAt !== null &&
    (await hasAnswers(db, eventId, id)) &&
    !(await isRevealed(db, eventId, id));
  const opensAt = reopenSame && state.opensAt !== null ? state.opensAt : now;
  await db.update(emojiGamePath(eventId), {
    status: 'open',
    currentQuestionId: id,
    countdownEndsAt: null,
    opensAt,
    endsAt: now + seconds * 1000,
    lockedAt: null,
    stepChangedAt: now,
    question: publicQuestion(question),
  });
  await syncGamePoints(db, eventId, 'emoji');
  return { ok: true, message: 'Question opened for ' + seconds + ' seconds.' };
}
