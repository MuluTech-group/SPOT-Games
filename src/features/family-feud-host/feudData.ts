import { eventPath } from '../../lib/db/event';
import { compareTeams } from '../../lib/domain/teams';
import { DEFAULT_POINTS } from '../../lib/domain/feudMatch';
import type { Team, TimerSettings } from '../../lib/domain/types';

/** Activity id of the speed bonus in the score log. */
export const FEUD_SPEED_ACTIVITY_ID = 'family-feud-speed';
/** Game id used everywhere for Family Feud. */
export const FEUD_GAME_ID = 'family-feud';
export const DEFAULT_FEUD_TIMER_SECONDS = 150;
export const DEFAULT_FEUD_RANK_POINTS: readonly number[] = DEFAULT_POINTS;
export const MAX_BOXES = 10;
/** Late saves are accepted this long after the timer ends. */
export const GRACE_MS = 3000;

/** One survey answer of a Family Feud question (content, staff only in practice). */
export interface FeudContentAnswer {
  text: string;
  aliases: string[];
  points?: number;
  /** Optional short text with the real number behind the answer (#261), for example "38%". Never points. */
  stat?: string;
}

/** Longest stat of an answer (#261). */
export const MAX_STAT_LENGTH = 20;

/** /events/{eventId}/content/feud/{questionId}. Entered at runtime by staff. Never commit real questions. */
export interface FeudContentQuestion {
  id: string;
  text: string;
  order: number;
  ready: boolean;
  multiplier: number;
  /** Id of a general word list for suggestions, or null for plain boxes. */
  wordList: string | null;
  answers: FeudContentAnswer[];
  offBoard: string[];
  /** Optional fun fact shown on the projector after the reveal (T37). Missing on older questions. */
  fact?: string;
  /** Optional source of the fun fact, shown in small print (T37). */
  source?: string;
  /** Optional counting rule shown with the question, before teams answer (#319). At most 160 characters. */
  rule?: string;
}

/** Length of the game-start countdown in milliseconds (5, 4, 3, 2, 1). */
export const COUNTDOWN_MS = 5000;

/** Minimum time between main-button step changes across all host devices (shared server clock). */
export const STEP_COOLDOWN_MS = 2000;

/** Warning shown on every host page so nobody shares it on the projector. */
export const HOST_PROJECTOR_WARNING = 'Do not share this page on the projector. Share /screen.';

/** One answer copied to the public state as it is revealed. Rank is 1 based. */
export interface FeudBoardEntry {
  rank: number;
  text: string;
  points?: number;
  teamCount?: number;
  stat?: string;
}

export type FeudStatus = 'closed' | 'countdown' | 'shown' | 'open' | 'locked' | 'revealed';

/**
 * Value stored at games/family-feud/status. Countdown, shown, locked and revealed
 * are stored as objects the team page treats as open, so leaders see the right step
 * screen (countdown, "Look at the big screen", locked, and results after reveal).
 */
export const COUNTDOWN_STATUS = { status: 'countdown', state: 'open' } as const;
export const SHOWN_STATUS = { status: 'shown', state: 'open' } as const;
export const LOCKED_STATUS = { status: 'locked', state: 'open' } as const;
export const REVEALED_STATUS = { status: 'revealed', state: 'open' } as const;

export function phaseOf(raw: unknown): FeudStatus {
  const v = raw && typeof raw === 'object' ? (raw as { status?: unknown }).status : raw;
  return v === 'countdown' || v === 'shown' || v === 'open' || v === 'locked' || v === 'revealed' ? v : 'closed';
}

export function storedStatus(phase: FeudStatus): unknown {
  if (phase === 'countdown') return { ...COUNTDOWN_STATUS };
  if (phase === 'shown') return { ...SHOWN_STATUS };
  if (phase === 'locked') return { ...LOCKED_STATUS };
  if (phase === 'revealed') return { ...REVEALED_STATUS };
  return phase;
}

/**
 * Effective step at time `now` on the shared clock:
 * - countdown becomes 'shown' once countdownEndsAt is reached
 * - open becomes 'locked' once endsAt is reached
 */
export function effectivePhase(state: FeudGameState, now: number): FeudStatus {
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

/** Human-readable count of teams that matched a revealed answer ("No team", "1 team", "12 teams"). */
export function formatTeamCount(count: number): string {
  if (count <= 0) return 'No team';
  if (count === 1) return '1 team';
  return count + ' teams';
}

/** True when a team pressed Submit for the current question. */
export function isSubmitted(sub: Partial<FeudSubmission> | null | undefined): boolean {
  return typeof sub?.submittedAt === 'number';
}

/**
 * /events/{eventId}/games/family-feud. Public: never holds answers or aliases before the reveal.
 * T37: at the reveal the shown answers are copied to "board" (one by one: only the shown ones),
 * and the question's fact and source to "fact" and "source". They are cleared on the next step.
 */
export interface FeudGameState {
  status: FeudStatus;
  questionId: string | null;
  questionText: string;
  boxCount: number;
  wordList: string | null;
  countdownEndsAt: number | null;
  opensAt: number | null;
  endsAt: number | null;
  lockedAt: number | null;
  stepChangedAt: number | null;
}

/** One box result shown to the team after scoring. */
export interface FeudResultRow {
  box: string;
  result: string;
  /** Real rank (1 based). Missing when there is no match (Firebase does not store null). */
  rank?: number | null;
  points: number;
}

/** /events/{eventId}/submissions/family-feud/{questionId}/{teamId}. Outside the public game node, so a leader phone never downloads other teams' answers. */
export interface FeudSubmission {
  boxes: string[];
  updatedAt: number;
  /** When the leader pressed Submit. The boxes can't change after it. Missing: the boxes still count, without a speed bonus. */
  submittedAt?: number;
  /** `total` is without the speed bonus. */
  result?: { rows: FeudResultRow[]; total: number; bonus?: number; scoredAt: number };
  /** Practice only (#150): the id of the practice round this answer was saved in. */
  practiceRound?: number;
  /** #263: time of the leader phone record that saved this answer. */
  leaderPhoneAt?: number;
}

export const feudContentPath = (eventId: string) => eventPath('content/feud', eventId);
export const feudQuestionPath = (eventId: string, questionId: string) => feudContentPath(eventId) + '/' + questionId;
export const feudGamePath = (eventId: string) => eventPath('games/' + FEUD_GAME_ID, eventId);
export const feudSubmissionsPath = (eventId: string, questionId: string) =>
  eventPath('submissions/' + FEUD_GAME_ID, eventId) + '/' + questionId;
export const feudSubmissionPath = (eventId: string, questionId: string, teamId: string) =>
  feudSubmissionsPath(eventId, questionId) + '/' + teamId;
export const feudRankPointsPath = (eventId: string) => eventPath('settings/feudRankPoints', eventId);

export const CLOSED_STATE: FeudGameState = {
  status: 'closed',
  questionId: null,
  questionText: '',
  boxCount: 0,
  wordList: null,
  countdownEndsAt: null,
  opensAt: null,
  endsAt: null,
  lockedAt: null,
  stepChangedAt: null,
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function normalizeGameState(raw: Partial<Record<keyof FeudGameState, unknown>> | null | undefined): FeudGameState {
  if (!raw || typeof raw !== 'object') return { ...CLOSED_STATE };
  return {
    status: phaseOf(raw.status),
    questionId: typeof raw.questionId === 'string' ? raw.questionId : null,
    questionText: typeof raw.questionText === 'string' ? raw.questionText : '',
    boxCount: Math.max(0, Math.min(MAX_BOXES, Math.floor(num(raw.boxCount) ?? 0))),
    wordList: typeof raw.wordList === 'string' && raw.wordList ? raw.wordList : null,
    countdownEndsAt: num(raw.countdownEndsAt),
    opensAt: num(raw.opensAt),
    endsAt: num(raw.endsAt),
    lockedAt: num(raw.lockedAt),
    stepChangedAt: num(raw.stepChangedAt),
  };
}

/** True while a step changed on any host device less than STEP_COOLDOWN_MS ago (shared server clock). */
export function inStepCooldown(state: Pick<FeudGameState, 'stepChangedAt'>, now: number): boolean {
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

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** Reads the stored question map into a sorted list. */
export function readStoredQuestions(raw: unknown): FeudContentQuestion[] {
  if (!raw || typeof raw !== 'object') return [];
  const out: FeudContentQuestion[] = [];
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const q = value as Record<string, unknown>;
    const answers = toList<Record<string, unknown>>(q.answers)
      .filter((a) => a && typeof a === 'object')
      .map((a) => ({
        text: str(a.text),
        aliases: toList<unknown>(a.aliases).map(str).filter(Boolean),
        points: num(a.points) ?? undefined,
        ...(str(a.stat).trim() ? { stat: str(a.stat).trim() } : {}),
      }));
    out.push({
      id,
      text: str(q.text),
      order: num(q.order) ?? Number.MAX_SAFE_INTEGER,
      ready: q.ready !== false,
      multiplier: num(q.multiplier) && (num(q.multiplier) as number) > 0 ? (num(q.multiplier) as number) : 1,
      wordList: typeof q.wordList === 'string' && q.wordList.trim() ? q.wordList.trim() : null,
      answers,
      offBoard: toList<unknown>(q.offBoard).map(str).filter(Boolean),
      ...(str(q.fact).trim() ? { fact: str(q.fact).trim() } : {}),
      ...(str(q.source).trim() ? { source: str(q.source).trim() } : {}),
      ...(str(q.rule).trim() ? { rule: str(q.rule).trim() } : {}),
    });
  }
  return out.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/** Questions that can be played: ready and with at least one answer. */
export function playOrder(questions: readonly FeudContentQuestion[]): FeudContentQuestion[] {
  return questions.filter((q) => q.ready && q.answers.length > 0);
}

/** Shown answers stored in the public state (board), sorted by rank. */
export function readBoard(raw: unknown): FeudBoardEntry[] {
  return toList<unknown>(raw)
    .map((e) => {
      if (!e || typeof e !== 'object') return null;
      const o = e as Record<string, unknown>;
      const rank = num(o.rank);
      if (rank === null || typeof o.text !== 'string') return null;
      const entry: FeudBoardEntry = { rank, text: o.text };
      const pts = num(o.points);
      const tc = num(o.teamCount);
      if (pts !== null) entry.points = pts;
      if (tc !== null) entry.teamCount = tc;
      if (typeof o.stat === 'string' && o.stat.trim()) entry.stat = o.stat.trim();
      return entry;
    })
    .filter((e): e is FeudBoardEntry => e !== null)
    .sort((a, b) => a.rank - b.rank);
}

/** Practice board copied at the reveal: one text per rank, '' for an answer not shown yet. */
export function readPracticeBoard(raw: unknown): string[] | null {
  if (Array.isArray(raw)) return raw.map(str);
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const keys = Object.keys(o).map(Number).filter((k) => Number.isInteger(k) && k >= 0);
    if (keys.length === 0) return [];
    return Array.from({ length: Math.max(...keys) + 1 }, (_, i) => str(o[String(i)]));
  }
  return null;
}

export function boxCountOf(question: FeudContentQuestion): number {
  return Math.max(1, Math.min(MAX_BOXES, question.answers.length));
}

/** Boxes of a stored submission, padded/cut to the box count. */
export function readBoxes(sub: Partial<FeudSubmission> | null | undefined, boxCount: number): string[] {
  const stored = toList<unknown>(sub?.boxes).map(str);
  return Array.from({ length: boxCount }, (_, i) => stored[i] ?? '');
}

/** Timer length in seconds from settings.timers (timer id "family-feud"). Uses DEFAULT_FEUD_TIMER_SECONDS when missing. */
export function feudTimerSeconds(timers: TimerSettings | null | undefined): number {
  const list = toList<{ id?: string; name?: string; seconds?: number }>(timers?.timers);
  const found =
    list.find((t) => t.id === FEUD_GAME_ID) ??
    list.find((t) => typeof t.name === 'string' && t.name.trim().toLowerCase() === 'family feud');
  const seconds = Number(found?.seconds);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_FEUD_TIMER_SECONDS;
}

/** Points by rank from settings.feudRankPoints, falling back to the default points. */
export function readRankPoints(raw: unknown): number[] {
  const list = toList<unknown>(raw).map(Number);
  const out = DEFAULT_FEUD_RANK_POINTS.map((d, i) => (Number.isFinite(list[i]) && list[i] >= 0 ? list[i] : d));
  return out;
}

export function secondsLeft(endsAt: number | null, now: number): number {
  if (endsAt === null) return 0;
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/** Time from which saved answers count as final: endsAt (or the early lock) plus the grace. */
export function scoringDueAt(state: FeudGameState): number | null {
  if (state.status !== 'open' && state.status !== 'locked') return null;
  if (state.status === 'locked' && state.lockedAt !== null) {
    const end = state.endsAt === null ? state.lockedAt : Math.min(state.endsAt, state.lockedAt);
    return end + GRACE_MS;
  }
  return state.endsAt === null ? null : state.endsAt + GRACE_MS;
}

/** True when the boxes can no longer be edited on the leader phone. */
export function boxesLocked(state: FeudGameState, now: number): boolean {
  if (state.status !== 'open') return true;
  return state.endsAt !== null && now >= state.endsAt;
}

/** Fixed score log id: one entry per team per question. */
export function scoreEntryId(questionId: string, teamId: string): string {
  return 'feud-' + questionId + '-' + teamId;
}

/** Fixed score log id of the speed bonus. */
export function speedEntryId(questionId: string, teamId: string): string {
  return scoreEntryId(questionId, teamId) + '-speed';
}

export function localBoxesKey(eventId: string, questionId: string, teamId: string): string {
  return 'spot-games:feud:' + eventId + ':' + questionId + ':' + teamId;
}

/**
 * FAKE sample questions for tests and DEMO MODE only. Not real event content.
 */
export const FAKE_FEUD_QUESTIONS: Record<string, Omit<FeudContentQuestion, 'id'>> = {
  'fake-feud-1': {
    text: 'Name a fake fruit',
    order: 1,
    ready: true,
    multiplier: 1,
    wordList: 'demo',
    answers: [
      { text: 'Fake apple', aliases: ['apple fake'] },
      { text: 'Fake banana', aliases: [] },
      { text: 'Fake cherry', aliases: [] },
      { text: 'Fake date', aliases: [] },
      { text: 'Fake elderberry', aliases: [] },
    ],
    offBoard: ['Fake kiwi'],
  },
  'fake-feud-2': {
    text: 'Name a fake animal',
    order: 2,
    ready: true,
    multiplier: 2,
    wordList: null,
    answers: Array.from({ length: 8 }, (_, i) => ({ text: 'Fake animal ' + (i + 1), aliases: [] })),
    offBoard: [],
  },
};

// ---------------------------------------------------------------------------
// Practice question (T33). Built in, obviously fake, never saved under content/.
// ---------------------------------------------------------------------------

/** Question id of the practice question. Practice answers live at submissions/family-feud/practice/{teamId}. */
export const PRACTICE_ID = 'practice';
export const PRACTICE_LABEL = 'Practice, no points';
export const PRACTICE_BOX_COUNT = 4;

export const PRACTICE_FEUD_QUESTION: FeudContentQuestion = {
  id: PRACTICE_ID,
  text: 'Practice: name a fake practice thing',
  order: 0,
  ready: true,
  multiplier: 1,
  wordList: null,
  answers: [
    { text: 'Fake practice one', aliases: [] },
    { text: 'Fake practice two', aliases: [] },
    { text: 'Fake practice three', aliases: [] },
    { text: 'Fake practice four', aliases: [] },
  ],
  offBoard: [],
};

/** True while the Family Feud game is showing the practice question. */
export function isPractice(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as { practice?: unknown; questionId?: unknown };
  return r.practice === true || r.questionId === PRACTICE_ID;
}

/** Round number of the current practice round (changes every time practice starts). */
export function practiceRoundOf(raw: unknown): number {
  const v = raw && typeof raw === 'object' ? (raw as { practiceRound?: unknown }).practiceRound : undefined;
  return typeof v === 'number' ? v : 0;
}

/**
 * #150: true when a saved practice answer belongs to the practice round `round`.
 * Every practice round shares submissions/family-feud/practice/{teamId}, so an answer a phone
 * queued while offline can land in a later round. Only answers saved with the current round id count.
 */
export function isPracticeAnswerOfRound(sub: { practiceRound?: unknown } | null | undefined, round: number): boolean {
  return !sub || sub.practiceRound === round;
}

/** The practice answers of round `round`; answers from another practice round are left out. */
export function practiceAnswersOfRound<T extends { practiceRound?: unknown }>(
  subs: Record<string, T> | null | undefined,
  round: number,
): Record<string, T> {
  return Object.fromEntries(Object.entries(subs ?? {}).filter(([, s]) => isPracticeAnswerOfRound(s, round)));
}

/** submissions/family-feud/practice */
export const feudPracticeSubmissionsPath = (eventId: string) =>
  eventPath('submissions/' + FEUD_GAME_ID + '/' + PRACTICE_ID, eventId);

// ---------------------------------------------------------------------------
// T37: fun fact and "Best this round"
// ---------------------------------------------------------------------------

/** "Reveal one by one" choice of this host device. */
export const ONE_BY_ONE_KEY = 'spot-games:feud:reveal-one-by-one';

export function readOneByOneChoice(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(ONE_BY_ONE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveOneByOneChoice(on: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ONE_BY_ONE_KEY, on ? '1' : '0');
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

/** True when the host hid the scores (display.boardHidden), read like the leader page and ready check. */
export function scoresHidden(display: unknown): boolean {
  if (!display || typeof display !== 'object') return false;
  const v = (display as Record<string, unknown>).boardHidden;
  return v === true || v === 'true' || v === 1 || v === '1';
}

export interface RoundTeam {
  teamId: string;
  name: string;
  points: number;
  /** Permanent team number, used to order tied teams (#200). */
  teamNumber?: number;
  createdAt?: number;
}

export interface BestTeam extends RoundTeam {
  place: number;
}

/**
 * "Best this round": teams with points for this question, best first, keeping every team
 * whose place is 3 or better. Ties share a place (1, 1, 3), like rank() on the leaderboard.
 */
export function bestThisRound(teams: readonly RoundTeam[]): BestTeam[] {
  const sorted = teams
    .filter((t) => t.points > 0)
    .sort((a, b) => b.points - a.points ||
      compareTeams(
        { teamNumber: a.teamNumber, createdAt: a.createdAt, name: a.name } as Team,
        { teamNumber: b.teamNumber, createdAt: b.createdAt, name: b.name } as Team,
      ) ||
      a.teamId.localeCompare(b.teamId));
  const out: BestTeam[] = [];
  let lastPoints: number | undefined;
  let lastPlace = 0;
  sorted.forEach((t, i) => {
    const place = lastPoints !== undefined && t.points === lastPoints ? lastPlace : i + 1;
    lastPoints = t.points;
    lastPlace = place;
    if (place <= 3) out.push({ ...t, place });
  });
  return out;
}

/** Points of one team for a question, from its saved result (null when not scored). */
export function resultTotal(sub: FeudSubmission | undefined): number | null {
  const t = sub?.result?.total;
  return typeof t === 'number' && Number.isFinite(t) ? t : null;
}
