import type { Db } from '../db/types';
import { eventPath } from '../db/event';
import type { ScoreEntry, ScoringSettings } from './types';
import { gameOfActivity, scoreLogPath } from './score';
import { answerPoints } from './feudMatch';
import {
  hasQuestionEntries,
  isPractice as isEmojiPractice,
  levelScoring,
  phaseOf as emojiPhaseOf,
  playOrder as emojiPlayOrder,
  readStoredContent,
} from '../../features/emoji-host/emojiData';
import {
  isPractice as isFeudPractice,
  phaseOf as feudPhaseOf,
  playOrder as feudPlayOrder,
  readRankPoints,
  readStoredQuestions,
} from '../../features/family-feud-host/feudData';
import { versePhaseOf, versePoints } from '../../features/verse-panel/verseData';
import { normalizeNightPlan } from '../../features/host/nightPlanData';

/**
 * T61: "Points in this game" and "Still to win", both what one team can earn.
 * Phones cannot read the questions, so the host's device writes only these two
 * numbers to games/{gameId}/points at each step of the game. Speed bonuses are
 * not included.
 */
export interface GamePoints {
  inGame: number;
  stillToWin: number;
}

export type PointsGameId = 'emoji' | 'family-feud' | 'verse';

export const POINTS_GAME_NAMES: Record<PointsGameId, string> = {
  emoji: 'Emoji Bible Puzzles',
  'family-feud': 'Family Feud',
  verse: 'Unscramble the verse',
};

export const gamePointsPath = (gameId: string, eventId: string) => eventPath('games/' + gameId + '/points', eventId);

/** Reads stored points. Null when the host has not written them yet or the value is broken. */
export function readGamePoints(raw: unknown): GamePoints | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { inGame?: unknown; stillToWin?: unknown };
  if (typeof r.inGame !== 'number' || typeof r.stillToWin !== 'number') return null;
  if (!Number.isFinite(r.inGame) || !Number.isFinite(r.stillToWin)) return null;
  return { inGame: r.inGame, stillToWin: r.stillToWin };
}

const round = (n: number) => Math.round(n * 100) / 100;

type Log = Record<string, ScoreEntry>;

async function computeEmoji(db: Db, eventId: string, ended: boolean): Promise<GamePoints> {
  const [content, scoring, revealedRaw, logRaw, gameRaw] = await Promise.all([
    db.get<unknown>(eventPath('content/emoji', eventId)),
    db.get<ScoringSettings>(eventPath('settings/scoring', eventId)),
    db.get<Record<string, unknown>>(eventPath('games/emoji/revealed', eventId)),
    db.get<Log>(scoreLogPath(eventId)),
    db.get<Record<string, unknown>>(eventPath('games/emoji', eventId)),
  ]);
  const list = emojiPlayOrder(readStoredContent(content));
  const revealed = revealedRaw ?? {};
  const log = logRaw ?? {};
  const pointsOf = (level: Parameters<typeof levelScoring>[1]) => levelScoring(scoring, level).points;
  const inGame = list.reduce((sum, q) => sum + pointsOf(q.level), 0);
  // A question's points are given once it was revealed (or scored).
  const currentRevealed =
    gameRaw && !isEmojiPractice(gameRaw) && emojiPhaseOf(gameRaw.status) === 'revealed' ? gameRaw.currentQuestionId : null;
  const still = list
    .filter((q) => !(revealed[q.id] === true || hasQuestionEntries(log, q.id) || q.id === currentRevealed))
    .reduce((sum, q) => sum + pointsOf(q.level), 0);
  return { inGame: round(inGame), stillToWin: ended ? 0 : round(still) };
}

function feudHasEntries(log: Log, questionId: string): boolean {
  const prefix = 'feud-' + questionId + '-';
  return Object.keys(log).some((id) => id.startsWith(prefix));
}

async function computeFeud(db: Db, eventId: string, ended: boolean): Promise<GamePoints> {
  const [content, rankRaw, logRaw, gameRaw] = await Promise.all([
    db.get<unknown>(eventPath('content/feud', eventId)),
    db.get<unknown>(eventPath('settings/feudRankPoints', eventId)),
    db.get<Log>(scoreLogPath(eventId)),
    db.get<Record<string, unknown>>(eventPath('games/family-feud', eventId)),
  ]);
  const rankPoints = readRankPoints(rankRaw);
  const list = feudPlayOrder(readStoredQuestions(content));
  const log = logRaw ?? {};
  // The full board of a question, with its multiplier.
  const boardOf = (q: (typeof list)[number]) =>
    q.answers.reduce((sum, a, i) => sum + answerPoints(a, i, rankPoints), 0) * q.multiplier;
  const inGame = list.reduce((sum, q) => sum + boardOf(q), 0);
  // Points are written once, when the last answer of the board is revealed.
  const currentDone =
    gameRaw && !isFeudPractice(gameRaw) && feudPhaseOf(gameRaw.status) === 'revealed' ? gameRaw.questionId : null;
  const still = list
    .filter((q) => !(feudHasEntries(log, q.id) || q.id === currentDone))
    .reduce((sum, q) => sum + boardOf(q), 0);
  return { inGame: round(inGame), stillToWin: ended ? 0 : round(still) };
}

async function computeVerse(db: Db, eventId: string): Promise<GamePoints> {
  const [scoring, status] = await Promise.all([
    db.get<ScoringSettings>(eventPath('settings/scoring', eventId)),
    db.get<unknown>(eventPath('games/verse/status', eventId)),
  ]);
  const inGame = versePoints(scoring).correct;
  const phase = versePhaseOf(status);
  // Locked: scored when Game 1 started. Closed: not open (never opened, or closed by the host).
  return { inGame, stillToWin: phase === 'open' ? inGame : 0 };
}

/** The two numbers for a game, from the questions and what was revealed so far. */
export async function computeGamePoints(
  db: Db,
  eventId: string,
  gameId: PointsGameId,
  ended = false,
): Promise<GamePoints> {
  if (gameId === 'emoji') return computeEmoji(db, eventId, ended);
  if (gameId === 'family-feud') return computeFeud(db, eventId, ended);
  return computeVerse(db, eventId);
}

/**
 * Writes only { inGame, stillToWin } to games/{gameId}/points, and only when they
 * changed, so a refresh or a second host device writing the same numbers changes nothing.
 * Never throws: the game goes on if the points cannot be written.
 */
export async function syncGamePoints(
  db: Db,
  eventId: string,
  gameId: PointsGameId,
  options: { ended?: boolean } = {},
): Promise<void> {
  try {
    const next = await computeGamePoints(db, eventId, gameId, options.ended === true);
    const path = gamePointsPath(gameId, eventId);
    const current = readGamePoints(await db.get<unknown>(path));
    if (current && current.inGame === next.inGame && current.stillToWin === next.stillToWin) return;
    await db.set(path, { inGame: next.inGame, stillToWin: next.stillToWin });
  } catch {
    // Ignore: the next step writes the numbers again.
  }
}

/** Games in the order of the night plan (default: verse, emoji, Family Feud). */
export function gameOrder(nightPlan: unknown): PointsGameId[] {
  const ids: PointsGameId[] = [];
  for (const step of normalizeNightPlan(nightPlan)) {
    const byPath =
      step.path === '/host/verse' ? 'verse' : step.path === '/host/emoji' ? 'emoji' : step.path === '/host/family-feud' ? 'family-feud' : null;
    const byId = step.id === 'verse' || step.id === 'emoji' || step.id === 'family-feud' ? step.id : null;
    const id = byPath ?? byId;
    if (id && !ids.includes(id)) ids.push(id);
  }
  for (const id of ['verse', 'emoji', 'family-feud'] as PointsGameId[]) if (!ids.includes(id)) ids.push(id);
  return ids;
}

export interface NextGame {
  id: PointsGameId;
  name: string;
  total: number;
}

/** The games with at least one score log entry that counts, matched like the leaderboard columns. */
export function gamesWithScores(log: Log | null | undefined, scoring?: { categories?: unknown } | null): PointsGameId[] {
  const found = new Set<string>();
  for (const entry of Object.values(log ?? {})) {
    if (!entry || entry.undone || entry.undoOf) continue;
    found.add(gameOfActivity(entry.activityId, scoring));
  }
  return (Object.keys(POINTS_GAME_NAMES) as PointsGameId[]).filter((id) => found.has(id));
}

/**
 * Between games: the next game of the night plan, with its total for one team.
 * - A game is finished when the verse is locked, or when an emoji or Family Feud game ended (it is
 *   closed and its stored "Still to win" is 0). An event from before the stored points counts a
 *   closed game with scores as finished.
 * - "Next" never goes back (#217): games before the last started one were skipped by the host.
 * - A game that was started and closed early stays next, until a later game starts.
 */
export async function findNextGame(db: Db, eventId: string): Promise<NextGame | null> {
  const [plan, scoring, log, verse, emoji, feud] = await Promise.all([
    db.get<unknown>(eventPath('settings/nightPlan', eventId)),
    db.get<ScoringSettings>(eventPath('settings/scoring', eventId)),
    db.get<Log>(scoreLogPath(eventId)),
    db.get<Record<string, unknown>>(eventPath('games/verse', eventId)),
    db.get<Record<string, unknown>>(eventPath('games/emoji', eventId)),
    db.get<Record<string, unknown>>(eventPath('games/family-feud', eventId)),
  ]);
  const scored = gamesWithScores(log, scoring);
  const progress = (id: PointsGameId, raw: Record<string, unknown> | null, phase: string, practice: boolean) => {
    const points = readGamePoints(raw?.points);
    const closed = phase === 'closed' && !practice;
    const ended = id === 'verse' ? phase === 'locked' : closed && points !== null && points.stillToWin === 0;
    const finished = ended || (closed && points === null && scored.includes(id));
    // The points of emoji and Family Feud are first stored when the game starts for real.
    const begun = id !== 'verse' && points !== null;
    return { finished, started: finished || begun || scored.includes(id) || (phase !== 'closed' && !practice) };
  };
  const games: Record<PointsGameId, { finished: boolean; started: boolean }> = {
    verse: progress('verse', verse, versePhaseOf(verse?.status), false),
    emoji: progress('emoji', emoji, emojiPhaseOf(emoji?.status), isEmojiPractice(emoji)),
    'family-feud': progress('family-feud', feud, feudPhaseOf(feud?.status), isFeudPractice(feud)),
  };
  const order = gameOrder(plan);
  const lastStarted = order.reduce((last, id, i) => (games[id].started ? i : last), 0);
  const id = order.slice(lastStarted).find((g) => !games[g].finished);
  if (!id) return null;
  return { id, name: POINTS_GAME_NAMES[id], total: (await computeGamePoints(db, eventId, id)).inGame };
}
