import { eventPath } from '../../lib/db/event';
import {
  BONUS_CHOICES,
  DEFAULT_BONUS_POINTS,
  readTieOrder,
  type BonusChoice,
  type BonusPoints,
  type BonusScore,
  type TieGroup,
  type TieOrder,
} from '../../lib/domain/bonusRound';
import type { TimerSettings } from '../../lib/domain/types';

export const BONUS_GAME_ID = 'bonus';
export const BONUS_NAME = 'Bonus round';
export const BONUS_COUNTDOWN_MS = 5000;
/** Answers tapped in time still count when they arrive this long after 0:00. */
export const BONUS_GRACE_MS = 5000;
export const DEFAULT_BONUS_SECONDS = 60;
/** After a step, taps on every host device wait this long (as in emoji and Family Feud). */
export const BONUS_STEP_COOLDOWN_MS = 2000;
export const PRACTICE_LABEL = 'Practice, no points';

export const bonusContentPath = (eventId: string) => eventPath('content/bonus/questions', eventId);
/** The answers and the tied places of each round. Staff only. */
export const bonusRoundsPath = (eventId: string) => eventPath('content/bonus/rounds', eventId);
export const bonusRoundPath = (eventId: string, roundId: string) => bonusRoundsPath(eventId) + '/' + roundId;
export const bonusGamePath = (eventId: string) => eventPath('games/bonus', eventId);
export const bonusOrderPath = (eventId: string) => bonusGamePath(eventId) + '/order';
export const bonusScoresPath = (eventId: string) => bonusGamePath(eventId) + '/scores';
export const bonusAnswersPath = (eventId: string, roundId: string) => eventPath('submissions/bonus/' + roundId, eventId);
export const bonusTeamAnswersPath = (eventId: string, roundId: string, teamId: string) =>
  bonusAnswersPath(eventId, roundId) + '/' + teamId;
export const bonusReadyPath = (eventId: string, roundId: string) => eventPath('submissions/bonusReady/' + roundId, eventId);
export const bonusPointsPath = (eventId: string) => eventPath('settings/bonusPoints', eventId);
/** 3 or 5: which ties the bonus round decides. */
export const bonusPlacesPath = (eventId: string) => eventPath('settings/bonusPlaces', eventId);

/**
 * What is stored at games/bonus/status. While a round runs, the countdown, the 60 seconds and
 * the end follow from opensAt and endsAt, so no device has to be online to move it on.
 */
export type StoredBonusStatus = 'closed' | 'offered' | 'running' | 'done' | 'skipped';
export type BonusPhase = 'closed' | 'offered' | 'countdown' | 'open' | 'locked' | 'done' | 'skipped';

const STATUSES: readonly StoredBonusStatus[] = ['closed', 'offered', 'running', 'done', 'skipped'];

export interface PublicBonusQuestion {
  question: string;
  choices: Record<BonusChoice, string>;
}

/** games/bonus: every signed-in phone can read it, so it never holds answers or places. */
export interface BonusState {
  status: StoredBonusStatus;
  roundId: string | null;
  practice: boolean;
  teamIds: string[];
  /** True once the host opened the round, so the big screen shows it. */
  onScreen: boolean;
  opensAt: number | null;
  endsAt: number | null;
  questions: PublicBonusQuestion[];
  scores: Record<string, BonusScore>;
  order: TieOrder;
  stepChangedAt: number | null;
}

/** content/bonus/rounds/{roundId}: fixed when the round starts. */
export interface BonusRound {
  groups: TieGroup[];
  key: BonusChoice[];
  points: BonusPoints;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A list as the database gives it back: an array, or an object keyed by number. */
export function toList<T>(value: unknown): T[] {
  if (!value || typeof value !== 'object') return [];
  return (Array.isArray(value) ? value : Object.values(value)).filter((v) => v != null) as T[];
}

function readScores(raw: unknown, roundId: string | null): Record<string, BonusScore> {
  const r = raw as { roundId?: unknown; teams?: Record<string, Partial<BonusScore>> } | null | undefined;
  const out: Record<string, BonusScore> = {};
  if (!r || r.roundId !== roundId || !r.teams) return out;
  for (const [teamId, s] of Object.entries(r.teams)) {
    if (!s) continue;
    out[teamId] = { right: num(s.right) ?? 0, wrong: num(s.wrong) ?? 0, score: num(s.score) ?? 0, lastRightAt: num(s.lastRightAt) };
  }
  return out;
}

export function readBonusState(raw: unknown): BonusState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const roundId = typeof r.roundId === 'string' ? r.roundId : null;
  return {
    status: STATUSES.includes(r.status as StoredBonusStatus) ? (r.status as StoredBonusStatus) : 'closed',
    roundId,
    practice: r.practice === true,
    teamIds: Object.entries((r.teamIds as Record<string, unknown>) ?? {})
      .filter(([, on]) => on === true)
      .map(([id]) => id),
    onScreen: r.onScreen === true,
    opensAt: num(r.opensAt),
    endsAt: num(r.endsAt),
    questions: toList<Partial<PublicBonusQuestion>>(r.questions).map((q) => ({
      question: String(q.question ?? ''),
      choices: readChoices(q.choices),
    })),
    scores: readScores(r.scores, roundId),
    order: readTieOrder(r.order),
    stepChangedAt: num(r.stepChangedAt),
  };
}

function readChoices(raw: unknown): Record<BonusChoice, string> {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = {} as Record<BonusChoice, string>;
  for (const letter of BONUS_CHOICES) out[letter] = typeof c[letter] === 'string' ? (c[letter] as string).trim() : '';
  return out;
}

export function bonusPhase(state: BonusState, now: number): BonusPhase {
  if (state.status !== 'running') return state.status;
  if (state.opensAt === null || state.endsAt === null) return 'locked';
  if (now < state.opensAt) return 'countdown';
  return now < state.endsAt ? 'open' : 'locked';
}

/** Phones show the bonus round from the offer until the result. */
export function isBonusOnPhones(status: unknown): boolean {
  return status === 'offered' || status === 'running' || status === 'done';
}

/**
 * From the call until 1st place is revealed, phones and the big screen must not show ranks: with a
 * tie for a top place they would give the winners away. Practice changes nothing.
 */
export function isRankSecret(status: unknown, practice: unknown, announced: boolean): boolean {
  return isBonusOnPhones(status) && practice !== true && !announced;
}

export function bonusSecondsLeft(until: number | null, now: number): number {
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

export function inBonusCooldown(state: Pick<BonusState, 'stepChangedAt'>, now: number): boolean {
  return state.stepChangedAt !== null && now - state.stepChangedAt < BONUS_STEP_COOLDOWN_MS;
}

export function readBonusRound(raw: unknown): BonusRound | null {
  const r = raw as { groups?: unknown; key?: unknown; points?: unknown } | null;
  const key = toList<BonusChoice>(r?.key);
  if (key.length === 0) return null;
  return {
    key,
    groups: toList<Partial<TieGroup>>(r?.groups).map((g) => ({
      place: num(g.place) ?? 0,
      total: num(g.total) ?? 0,
      teamIds: toList<string>(g.teamIds),
    })),
    points: readBonusPoints(r?.points),
  };
}

export function readBonusPoints(raw: unknown): BonusPoints {
  const r = raw as Partial<Record<keyof BonusPoints, unknown>> | null | undefined;
  const value = (v: unknown, fallback: number) => {
    const n = num(v);
    return n !== null && n >= 0 ? n : fallback;
  };
  return { right: value(r?.right, DEFAULT_BONUS_POINTS.right), wrong: value(r?.wrong, DEFAULT_BONUS_POINTS.wrong) };
}

/** Length of the round from settings.timers (timer id "bonus"). Default 60. */
export function bonusTimerSeconds(timers: Partial<TimerSettings> | null | undefined): number {
  const found = toList<{ id?: string; seconds?: number }>(timers?.timers).find((t) => t.id === BONUS_GAME_ID);
  const seconds = Number(found?.seconds);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_BONUS_SECONDS;
}

// ---------------------------------------------------------------------------
// Questions (content/bonus/questions, staff only)
// ---------------------------------------------------------------------------

export interface BonusQuestion {
  id: string;
  question: string;
  choices: Record<BonusChoice, string>;
  answer: BonusChoice;
  /** Missing means ready. */
  ready?: boolean;
}

/** Fewer ready questions than this gives a warning: a fast team could run out. */
export const BONUS_MIN_QUESTIONS = 20;

export function readBonusQuestions(raw: unknown): BonusQuestion[] {
  return toList<Partial<BonusQuestion>>(raw)
    .filter((q) => typeof q === 'object' && q.id !== undefined)
    .map((q) => ({
      id: String(q.id),
      question: String(q.question ?? ''),
      choices: readChoices(q.choices),
      answer: q.answer as BonusChoice,
      ready: q.ready !== false,
    }));
}

export const readyBonusQuestions = (list: readonly BonusQuestion[]) => list.filter((q) => q.ready !== false);

/** Built-in fake questions for the practice round. */
export const PRACTICE_BONUS_QUESTIONS: readonly BonusQuestion[] = [
  { id: 'p1', question: 'Practice: which one is a color?', choices: { A: 'Blue', B: 'Table', C: 'Seven', D: 'Run' }, answer: 'A' },
  { id: 'p2', question: 'Practice: how much is 2 + 2?', choices: { A: '3', B: '5', C: '4', D: '22' }, answer: 'C' },
  { id: 'p3', question: 'Practice: which one is an animal?', choices: { A: 'Chair', B: 'Lion', C: 'Cloud', D: 'Spoon' }, answer: 'B' },
  { id: 'p4', question: 'Practice: which day comes after Monday?', choices: { A: 'Sunday', B: 'Friday', C: 'Monday', D: 'Tuesday' }, answer: 'D' },
  { id: 'p5', question: 'Practice: which one can you eat?', choices: { A: 'Bread', B: 'Stone', C: 'Shoe', D: 'Lamp' }, answer: 'A' },
];
