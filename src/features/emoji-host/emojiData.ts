import type { ScoreEntry, ScoringSettings, TimerSettings } from '../../lib/domain/types';
import type { CorrectTeam } from '../../lib/domain/speedBonus';
import { checkEmojiQuestion, emojiId } from '../questions/questionLimits';
import { eventPath } from '../../lib/db/event';

/** Difficulty levels of an emoji puzzle. */
export type EmojiLevel = 'easy' | 'medium' | 'hard' | 'extreme' | 'riddle' | 'orthodox';
export const EMOJI_LEVELS: readonly EmojiLevel[] = ['easy', 'medium', 'hard', 'extreme', 'riddle', 'orthodox'];

/** Name shown to staff, for example "Riddle". */
export function levelLabel(level: string): string {
  return level ? level.charAt(0).toUpperCase() + level.slice(1) : '';
}

/** Points used when an event's saved settings have no activity for the level (events set up before the level existed). */
const DEFAULT_LEVEL_POINTS: Record<EmojiLevel, number> = { easy: 2, medium: 3, hard: 5, extreme: 7, riddle: 3, orthodox: 3 };

export const CHOICES = ['A', 'B', 'C', 'D'] as const;
export type Choice = (typeof CHOICES)[number];

/** One question in /events/{eventId}/content/emoji. Never commit real questions. */
export interface EmojiQuestion {
  id: string;
  level: EmojiLevel;
  emojis: string;
  options: Record<Choice, string>;
  answer: Choice;
  reference: string;
  /** T134 (#338): optional explanation of the emojis, parts separated by " + ". Private until the reveal. */
  meaning?: string;
  selected: boolean;
}

/** Longest meaning of an emoji question (#338). */
export const MAX_MEANING_LENGTH = 160;

/** What is wrong with a question's "meaning" (#338), or null. Missing, null or empty means no meaning. */
export function meaningProblem(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return '"meaning" must be text.';
  const length = value.trim().length;
  return length > MAX_MEANING_LENGTH
    ? '"meaning" can have at most ' + MAX_MEANING_LENGTH + ' characters, this one has ' + length + '.'
    : null;
}

/** The trimmed meaning of a stored question, or "" when it has none. */
export function meaningOf(q: { meaning?: unknown }): string {
  return typeof q.meaning === 'string' ? q.meaning.trim() : '';
}

export type EmojiStatus = 'closed' | 'countdown' | 'shown' | 'open' | 'locked' | 'revealed';

/** Length of the game-start countdown in milliseconds (5, 4, 3, 2, 1). */
export const COUNTDOWN_MS = 5000;

/** Minimum time between main-button step changes across all host devices (shared server clock). */
export const STEP_COOLDOWN_MS = 2000;

/** Warning shown on every host page so nobody shares it on the projector. */
export const HOST_PROJECTOR_WARNING = 'Do not share this page on the projector. Share /screen.';

/**
 * Value stored at games/emoji/status. The team page game area only shows a panel
 * while the game counts as open, and leaders must still see the countdown,
 * "Look at the big screen", "locked" and the result after reveal, so those
 * phases are stored as objects that the game area treats as open. Readers use {@link phaseOf}.
 */
export type StoredEmojiStatus =
  | 'closed'
  | 'open'
  | { status: 'countdown'; state: 'open' }
  | { status: 'shown'; state: 'open' }
  | { status: 'locked'; state: 'open' }
  | { status: 'revealed'; state: 'open' };

export const COUNTDOWN_STATUS = { status: 'countdown', state: 'open' } as const;
export const SHOWN_STATUS = { status: 'shown', state: 'open' } as const;
export const LOCKED_STATUS = { status: 'locked', state: 'open' } as const;
export const REVEALED_STATUS = { status: 'revealed', state: 'open' } as const;

/** Reads the game phase from a stored status value (string or object). */
export function phaseOf(raw: unknown): EmojiStatus {
  const v = raw && typeof raw === 'object' ? (raw as { status?: unknown }).status : raw;
  return v === 'countdown' || v === 'shown' || v === 'open' || v === 'locked' || v === 'revealed' ? v : 'closed';
}

/** Stored status value for a phase. */
export function storedStatus(phase: EmojiStatus): StoredEmojiStatus {
  if (phase === 'countdown') return { ...COUNTDOWN_STATUS };
  if (phase === 'shown') return { ...SHOWN_STATUS };
  if (phase === 'locked') return { ...LOCKED_STATUS };
  if (phase === 'revealed') return { ...REVEALED_STATUS };
  return phase;
}

/**
 * Effective step at time `now` on the shared clock:
 * - countdown becomes 'shown' once countdownEndsAt is reached
 * - open becomes 'locked' once endsAt is reached (even if the host page was asleep)
 */
export function effectivePhase(state: EmojiGameState, now: number): EmojiStatus {
  if (state.status === 'countdown' && state.countdownEndsAt !== null && now >= state.countdownEndsAt) {
    return 'shown';
  }
  if (state.status === 'open' && state.endsAt !== null && now >= state.endsAt) {
    return 'locked';
  }
  return state.status;
}

/** Countdown number (5, 4, 3, 2, 1) during step 1, or 0 once finished. */
export function countdownSecondsLeft(countdownEndsAt: number | null, now: number): number {
  if (countdownEndsAt === null) return 0;
  return Math.max(0, Math.ceil((countdownEndsAt - now) / 1000));
}

/**
 * Public part of the open question, stored at games/emoji/question. Leaders
 * receive only this, never content/emoji. answer and reference are added only
 * when the question is revealed. The same holds for meaning.
 */
export interface PublicEmojiQuestion {
  id: string;
  emojis: string;
  level: EmojiLevel;
  options: Record<Choice, string>;
  answer?: Choice;
  reference?: string;
  meaning?: string;
}

/** /events/{eventId}/games/emoji */
export interface EmojiGameState {
  status: EmojiStatus;
  currentQuestionId: string | null;
  countdownEndsAt: number | null;
  opensAt: number | null;
  endsAt: number | null;
  lockedAt: number | null;
  stepChangedAt: number | null;
  question?: PublicEmojiQuestion | null;
}

/** /events/{eventId}/submissions/emoji/{questionId}/{teamId} */
export interface EmojiAnswer {
  choice: Choice;
  /** When the choice was last changed (shared clock). */
  at: number;
  /** When the leader pressed Submit. Missing: the choice still counts at time out, without a speed bonus. */
  submittedAt?: number;
  /** Practice only (#150): the id of the practice round this answer was saved in. */
  practiceRound?: number;
}

export const EMOJI_GAME_ID = 'emoji';
export const DEFAULT_EMOJI_TIMER_SECONDS = 30;
/** Extreme questions ask for a whole verse, so they get more time. */
export const DEFAULT_EXTREME_TIMER_SECONDS = 60;

export const emojiContentPath = (eventId: string) => eventPath('content/emoji', eventId);
export const emojiGamePath = (eventId: string) => eventPath('games/emoji', eventId);
/** Team answers live outside games/emoji, so the game state leaders subscribe to holds no answers. */
export const emojiAnswersPath = (eventId: string, questionId: string) =>
  eventPath('submissions/emoji/' + questionId, eventId);
export const emojiAnswerPath = (eventId: string, questionId: string, teamId: string) =>
  emojiAnswersPath(eventId, questionId) + '/' + teamId;
/** games/emoji/playedAt/{questionId}: when it was revealed. Phones list questions that no team got right from it (#310). */
export const emojiPlayedAtPath = (eventId: string) => eventPath('games/emoji/playedAt', eventId);
/** games/emoji/revealed/{questionId}: true once that question was revealed (scored). */
export const emojiRevealedPath = (eventId: string, questionId: string) =>
  eventPath('games/emoji/revealed/' + questionId, eventId);

export const CLOSED_STATE: EmojiGameState = {
  status: 'closed',
  currentQuestionId: null,
  countdownEndsAt: null,
  opensAt: null,
  endsAt: null,
  lockedAt: null,
  stepChangedAt: null,
};

/** Public part of a question (no answer, no reference). */
export function publicQuestion(q: EmojiQuestion): PublicEmojiQuestion {
  const options = { A: '', B: '', C: '', D: '' } as Record<Choice, string>;
  for (const c of CHOICES) options[c] = typeof q.options?.[c] === 'string' ? q.options[c] : '';
  return { id: q.id, emojis: typeof q.emojis === 'string' ? q.emojis : '', level: q.level, options };
}

/** Reads the public question from a stored game state, or null. */
export function readPublicQuestion(raw: unknown, questionId: string | null): PublicEmojiQuestion | null {
  if (!raw || typeof raw !== 'object' || !questionId) return null;
  const q = (raw as { question?: unknown }).question;
  if (!q || typeof q !== 'object') return null;
  const p = q as Partial<PublicEmojiQuestion>;
  if (p.id !== questionId) return null;
  const out: PublicEmojiQuestion = {
    id: questionId,
    emojis: typeof p.emojis === 'string' ? p.emojis : '',
    level: p.level ?? 'easy',
    options: (p.options ?? {}) as Record<Choice, string>,
  };
  if (isChoice(p.answer)) out.answer = p.answer;
  if (typeof p.reference === 'string') out.reference = p.reference;
  if (phaseOf((raw as { status?: unknown }).status) === 'revealed' && meaningOf(p)) out.meaning = meaningOf(p);
  return out;
}

/** Normalizes a stored game state. */
export function normalizeGameState(
  raw: {
    status?: unknown;
    currentQuestionId?: unknown;
    countdownEndsAt?: unknown;
    opensAt?: unknown;
    endsAt?: unknown;
    lockedAt?: unknown;
    stepChangedAt?: unknown;
  } | null | undefined,
): EmojiGameState {
  if (!raw || typeof raw !== 'object') return { ...CLOSED_STATE };
  return {
    status: phaseOf(raw.status),
    currentQuestionId: typeof raw.currentQuestionId === 'string' ? raw.currentQuestionId : null,
    countdownEndsAt: typeof raw.countdownEndsAt === 'number' ? raw.countdownEndsAt : null,
    opensAt: typeof raw.opensAt === 'number' ? raw.opensAt : null,
    endsAt: typeof raw.endsAt === 'number' ? raw.endsAt : null,
    lockedAt: typeof raw.lockedAt === 'number' ? raw.lockedAt : null,
    stepChangedAt: typeof raw.stepChangedAt === 'number' && Number.isFinite(raw.stepChangedAt) ? raw.stepChangedAt : null,
  };
}

/** True while a step changed on any host device less than STEP_COOLDOWN_MS ago (shared server clock). */
export function inStepCooldown(state: Pick<EmojiGameState, 'stepChangedAt'>, now: number): boolean {
  return state.stepChangedAt !== null && now - state.stepChangedAt < STEP_COOLDOWN_MS;
}

/** Turns a Firebase value that may be an array or an object keyed by index into an array. */
export function toList<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value.filter((v) => v != null) as T[];
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => (value as Record<string, T>)[k])
      .filter((v) => v != null);
  }
  return [];
}

function isChoice(v: unknown): v is Choice {
  return typeof v === 'string' && (CHOICES as readonly string[]).includes(v);
}

export interface ValidationResult {
  ok: boolean;
  questions: EmojiQuestion[];
  errors: string[];
}

/**
 * Validates pasted question JSON: an array (or { questions: [...] }) of questions,
 * each with a unique id, a valid level, a non-empty emoji string, exactly four
 * options A-D, and an answer that is one of A-D.
 */
export function validateEmojiContent(text: string): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, questions: [], errors: ['The text is not valid JSON.'] };
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'questions' in parsed) {
    parsed = (parsed as { questions: unknown }).questions;
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, questions: [], errors: ['Expected a JSON array of questions.'] };
  }
  const list: unknown[] = parsed;
  if (list.length === 0) return { ok: false, questions: [], errors: ['The list has no questions.'] };

  const errors: string[] = [];
  const questions: EmojiQuestion[] = [];
  const seen = new Set<string>();

  list.forEach((raw, index) => {
    const label = 'Question ' + (index + 1);
    // Field rules shared with the backup restore (T51, #120).
    errors.push(...checkEmojiQuestion(raw, label));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const q = raw as Record<string, unknown>;
    const id = emojiId(raw);
    if (id && seen.has(id)) errors.push(label + ': duplicate id "' + id + '".');
    seen.add(id);

    const level = typeof q.level === 'string' ? q.level.trim().toLowerCase() : '';
    const emojis = typeof q.emojis === 'string' ? q.emojis.trim() : '';
    const options: Record<Choice, string> = { A: '', B: '', C: '', D: '' };
    const rawOptions = q.options;
    if (Array.isArray(rawOptions)) {
      CHOICES.forEach((c, i) => {
        const v: unknown = rawOptions[i];
        options[c] = typeof v === 'string' ? v.trim() : '';
      });
    } else if (rawOptions && typeof rawOptions === 'object') {
      const obj = rawOptions as Record<string, unknown>;
      CHOICES.forEach((c) => {
        const v = obj[c];
        options[c] = typeof v === 'string' ? v.trim() : '';
      });
    }
    const answer = typeof q.answer === 'string' ? q.answer.trim().toUpperCase() : '';
    const meaning = meaningOf(q);

    questions.push({
      id,
      level: (EMOJI_LEVELS as readonly string[]).includes(level) ? (level as EmojiLevel) : 'easy',
      emojis,
      options,
      answer: isChoice(answer) ? answer : 'A',
      reference: typeof q.reference === 'string' ? q.reference.trim() : '',
      ...(meaning ? { meaning } : {}),
      selected: q.selected === undefined || q.selected === null ? true : q.selected !== false,
    });
  });

  return { ok: errors.length === 0, questions: errors.length === 0 ? questions : [], errors };
}

/** Reads stored content into questions (tolerant of Firebase array-to-object conversion). */
export function readStoredContent(raw: unknown): EmojiQuestion[] {
  return toList<EmojiQuestion>(raw).filter((q) => q && typeof q === 'object' && typeof q.id === 'string');
}

/** Selected questions, in stored (play) order. */
export function playOrder(questions: readonly EmojiQuestion[]): EmojiQuestion[] {
  return questions.filter((q) => q.selected !== false);
}

/**
 * Timer length in seconds for a question of this level, from settings.timers.
 * Extreme uses the timer "Emoji puzzle extreme"; every other level, and practice, uses "Emoji puzzle".
 */
export function emojiTimerSeconds(timers: TimerSettings | null | undefined, level: EmojiLevel): number {
  const extreme = level === 'extreme';
  const id = extreme ? 'emoji-extreme' : 'emoji';
  const name = extreme ? 'emoji puzzle extreme' : 'emoji puzzle';
  const list = toList<{ id?: string; name?: string; seconds?: number }>(timers?.timers);
  const found =
    list.find((t) => typeof t.name === 'string' && normalizeName(t.name) === name) ?? list.find((t) => t.id === id);
  const seconds = Number(found?.seconds);
  if (Number.isFinite(seconds) && seconds > 0) return seconds;
  return extreme ? DEFAULT_EXTREME_TIMER_SECONDS : DEFAULT_EMOJI_TIMER_SECONDS;
}

export interface LevelScoring {
  categoryId: string;
  activityId: string;
  points: number;
  activityName: string;
}

/** Lower case with extra spaces removed, so names compare the same however they were typed. */
function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Points for a level from scoring settings (category Games, activity "Emoji puzzle <level>"). */
export function levelScoring(scoring: ScoringSettings | null | undefined, level: EmojiLevel): LevelScoring {
  const categories = toList<{ id: string; name: string; activities: unknown }>(scoring?.categories);
  const games =
    categories.find((c) => typeof c.name === 'string' && c.name.trim().toLowerCase() === 'games') ??
    categories.find((c) => c.id === 'games');
  const activityName = 'Emoji puzzle ' + level;
  const wanted = normalizeName(activityName);
  const activities = toList<{ id: string; name: string; points: number }>(games?.activities);
  // A name match wins over the built-in id. When the built-in activity has the same name,
  // the hand-added one (any id other than the built-in) is the one staff set on purpose.
  const nameMatches = activities.filter((a) => typeof a.name === 'string' && normalizeName(a.name) === wanted);
  const activity =
    nameMatches.find((a) => a.id !== 'emoji-' + level) ??
    nameMatches[0] ??
    activities.find((a) => a.id === 'emoji-' + level) ??
    activities.find((a) => a.id === 'emoji-puzzle-' + level);
  return {
    categoryId: games?.id ?? 'games',
    activityId: activity?.id ?? 'emoji-' + level,
    points: activity && Number.isFinite(Number(activity.points)) ? Number(activity.points) : DEFAULT_LEVEL_POINTS[level],
    activityName,
  };
}

/** Marker stored in a score entry reason so entries of one question can be found again. */
export function questionMarker(questionId: string): string {
  return '[emoji:' + questionId + ']';
}

/** True when any score entry (undone or not, or an undo audit entry) belongs to this question. */
export function hasQuestionEntries(
  log: Record<string, ScoreEntry> | null | undefined,
  questionId: string,
): boolean {
  if (!log) return false;
  const marker = questionMarker(questionId);
  return Object.values(log).some((e) => e && typeof e.reason === 'string' && e.reason.includes(marker));
}

/** Activity id of the speed bonus in the score log. */
export const EMOJI_SPEED_ACTIVITY_ID = 'emoji-speed';

/** Speed bonus this team earned for a question (already part of teamQuestionPoints). */
export function teamQuestionBonus(
  log: Record<string, ScoreEntry> | null | undefined,
  questionId: string,
  teamId: string,
): number {
  const bonusOnly = Object.entries(log ?? {}).filter(([, e]) => e?.activityId === EMOJI_SPEED_ACTIVITY_ID);
  return teamQuestionPoints(Object.fromEntries(bonusOnly), questionId, teamId);
}

/** All points this team earned for a question, with the speed bonus (counting entries only). */
export function teamQuestionPoints(
  log: Record<string, ScoreEntry> | null | undefined,
  questionId: string,
  teamId: string,
): number {
  if (!log) return 0;
  const marker = questionMarker(questionId);
  return Object.values(log)
    .filter(
      (e) =>
        e &&
        e.teamId === teamId &&
        !e.undone &&
        !e.undoOf &&
        typeof e.reason === 'string' &&
        e.reason.includes(marker),
    )
    .reduce((sum, e) => sum + (Number(e.points) || 0), 0);
}

/**
 * Clock tolerance for answer times. at is stamped with the phone's clock, while opensAt and
 * endsAt come from the host, so a phone clock a little ahead or behind must not lose points.
 * Answers sent after the lock are still refused when they are sent (submitAnswer returns
 * 'not-open' or 'late'), so this does not let late answers in.
 */
export const ANSWER_TIME_TOLERANCE_MS = 1000;

/** True when an answer arrived in time: not before opensAt and not after endsAt, with a 1 s clock tolerance. */
export function isAnswerInTime(answer: EmojiAnswer | null | undefined, state: EmojiGameState): boolean {
  if (!answer || typeof answer.at !== 'number') return false;
  if (state.opensAt !== null && answer.at < state.opensAt - ANSWER_TIME_TOLERANCE_MS) return false;
  if (state.endsAt !== null && answer.at > state.endsAt + ANSWER_TIME_TOLERANCE_MS) return false;
  return true;
}

/** True when the team pressed Submit. */
export function isSubmitted(answer: EmojiAnswer | null | undefined): boolean {
  return typeof answer?.submittedAt === 'number';
}

/**
 * Teams whose answer is correct and in time, with the time of their Submit.
 * A Submit time outside the question's time counts as not submitted.
 */
export function correctTeams(
  answers: Record<string, EmojiAnswer> | null | undefined,
  correct: Choice,
  state: EmojiGameState,
): CorrectTeam[] {
  return Object.entries(answers ?? {})
    .filter(([, a]) => a && a.choice === correct && isAnswerInTime(a, state))
    .map(([teamId, a]) => ({
      teamId,
      submittedAt:
        typeof a.submittedAt === 'number' && isAnswerInTime({ ...a, at: a.submittedAt }, state) ? a.submittedAt : null,
    }))
    .sort((a, b) => a.teamId.localeCompare(b.teamId));
}

/** Seconds left on the countdown (0 when over). */
export function secondsLeft(endsAt: number | null, now: number): number {
  if (endsAt === null) return 0;
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/**
 * FAKE sample questions for tests and DEMO MODE only. Not real event content.
 */
export const FAKE_EMOJI_QUESTIONS: EmojiQuestion[] = [
  { id: 'fake-1', level: 'easy', emojis: '1', options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' }, answer: 'A', reference: 'Fake 1:1', selected: true },
  { id: 'fake-2', level: 'medium', emojis: '2', options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' }, answer: 'B', reference: 'Fake 1:2', selected: true },
  { id: 'fake-3', level: 'hard', emojis: '3', options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' }, answer: 'C', reference: 'Fake 1:3', selected: true },
  { id: 'fake-4', level: 'extreme', emojis: '4', options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' }, answer: 'D', reference: 'Fake 1:4', selected: false },
];

// ---------------------------------------------------------------------------
// Practice question (T33). Built in, obviously fake, never saved under content/.
// ---------------------------------------------------------------------------

/** Question id of the practice question. Practice answers live at submissions/emoji/practice/{teamId}. */
export const PRACTICE_ID = 'practice';
export const PRACTICE_LABEL = 'Practice, no points';

export const PRACTICE_EMOJI_QUESTION: EmojiQuestion = {
  id: PRACTICE_ID,
  level: 'easy',
  emojis: '🧪 ❓',
  options: { A: 'Fake practice A', B: 'Fake practice B', C: 'Fake practice C', D: 'Fake practice D' },
  answer: 'B',
  reference: 'Fake practice',
  selected: true,
};

/** Games/emoji fields added while a practice round runs. */
export interface EmojiPracticeFields {
  practice?: unknown;
  practiceRound?: unknown;
}

/** True while the emoji game is showing the practice question. */
export function isPractice(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as EmojiPracticeFields & { currentQuestionId?: unknown };
  return r.practice === true || r.currentQuestionId === PRACTICE_ID;
}

/** Round number of the current practice round (changes every time practice starts). */
export function practiceRoundOf(raw: unknown): number {
  const v = raw && typeof raw === 'object' ? (raw as EmojiPracticeFields).practiceRound : undefined;
  return typeof v === 'number' ? v : 0;
}

/**
 * #150: true when a saved practice answer belongs to the practice round `round`.
 * Every practice round shares submissions/emoji/practice/{teamId}, so an answer from an earlier
 * round can be in a later one. Only answers saved with the current round id count.
 */
export function isPracticeAnswerOfRound(answer: { practiceRound?: unknown } | null | undefined, round: number): boolean {
  return !answer || answer.practiceRound === round;
}

/** The practice answers of round `round`; answers from another practice round are left out. */
export function practiceAnswersOfRound<T extends { practiceRound?: unknown }>(
  answers: Record<string, T> | null | undefined,
  round: number,
): Record<string, T> {
  return Object.fromEntries(Object.entries(answers ?? {}).filter(([, a]) => isPracticeAnswerOfRound(a, round)));
}

/** submissions/emoji/practice */
export const emojiPracticeAnswersPath = (eventId: string) => eventPath('submissions/emoji/' + PRACTICE_ID, eventId);
