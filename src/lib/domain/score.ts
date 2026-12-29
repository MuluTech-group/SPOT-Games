import type { Db } from '../db/types';
import { compareTeams } from './teams';
import { EVENT_ID, eventPath } from '../db/event';
import type { ScoreEntry, ScoreRole, Team } from './types';

/** Score log as stored in Firebase (map keyed by entry id) or as a list. */
export type ScoreEntries =
  | Record<string, ScoreEntry>
  | readonly ScoreEntry[]
  | null
  | undefined;

/** Total points per team id. */
export type TeamTotals = Record<string, number>;

/** A team with its total, the input to {@link rank}. */
export interface TeamTotal {
  teamId: string;
  name: string;
  total: number;
  /** Permanent team number, used to order tied teams (#200). */
  teamNumber?: number;
  createdAt?: number;
}

/** A team total with its rank. */
export interface RankedTeam extends TeamTotal {
  rank: number;
}

function toList(entries: ScoreEntries): ScoreEntry[] {
  if (!entries) return [];
  return Array.isArray(entries) ? [...entries] : Object.values(entries);
}

/**
 * Sums score log points per team. Entries with `undone: true` are ignored.
 * An undo is expected to set `undone: true` on the original entry (and add an
 * audit entry with `undoOf` set); see docs/ARCHITECTURE.md.
 * Teams with no counting entries are not included (their total is 0).
 */
export function computeTotals(entries: ScoreEntries): TeamTotals {
  const totals: TeamTotals = {};
  for (const entry of toList(entries)) {
    if (!entry || entry.undone || entry.undoOf) continue;
    const points = Number(entry.points) || 0;
    totals[entry.teamId] = (totals[entry.teamId] ?? 0) + points;
  }
  return totals;
}

/**
 * Ranks teams by total, highest first. Ties share a rank (competition
 * ranking: 1, 2, 2, 4) and tied teams are ordered by team number.
 * Does not mutate the input.
 */
export function rank(totals: readonly TeamTotal[]): RankedTeam[] {
  const sorted = [...totals].sort(
    (a, b) =>
      b.total - a.total ||
      compareTeams(
        { teamNumber: a.teamNumber, createdAt: a.createdAt, name: a.name } as Team,
        { teamNumber: b.teamNumber, createdAt: b.createdAt, name: b.name } as Team,
      ) ||
      a.teamId.localeCompare(b.teamId),
  );
  let lastTotal: number | undefined;
  let lastRank = 0;
  return sorted.map((team, index) => {
    const r = lastTotal !== undefined && team.total === lastTotal ? lastRank : index + 1;
    lastTotal = team.total;
    lastRank = r;
    return { ...team, rank: r };
  });
}

/** Activity id for manual adjustments, which always require a reason. */
export const MANUAL_ACTIVITY_ID = 'manual';

/** Database path for the event score log. */
export function scoreLogPath(eventId: string = EVENT_ID): string {
  return eventPath('scoreLog', eventId);
}

/** Input for {@link addScore}. */
export interface AddScoreInput {
  teamId: string;
  points: number;
  categoryId: string;
  activityId: string;
  reason?: string;
  byRole?: ScoreRole;
  /** Milliseconds since epoch; defaults to Date.now(). */
  at?: number;
  eventId?: string;
}

/** Result of {@link addScore}. */
export interface AddScoreResult {
  id: string;
  entry: ScoreEntry;
}

/** Options for {@link undoScore}. */
export interface UndoScoreOptions {
  byRole?: ScoreRole;
  reason?: string;
  /** Milliseconds since epoch; defaults to Date.now(). */
  at?: number;
  eventId?: string;
}

/** Result of {@link undoScore}. */
export interface UndoScoreResult {
  /** Id of the newly created undo audit entry. */
  id: string;
  /** The newly created undo audit entry. */
  entry: ScoreEntry;
  /** Id of the original entry that was marked undone. */
  undoneId: string;
}

/**
 * Appends a new score entry to `events/{eventId}/scoreLog`.
 * Manual adjustments (`activityId === 'manual'`) require a non-empty reason.
 */
export async function addScore(db: Db, input: AddScoreInput): Promise<AddScoreResult> {
  const teamId = input.teamId.trim();
  if (!teamId) throw new Error('Select a team.');
  if (typeof input.points !== 'number' || !Number.isFinite(input.points)) {
    throw new Error('Points must be a valid number.');
  }
  const categoryId = input.categoryId.trim();
  if (!categoryId) throw new Error('Select a category.');
  const activityId = input.activityId.trim();
  if (!activityId) throw new Error('Select an activity.');

  const reason = (input.reason ?? '').trim();
  if (activityId === MANUAL_ACTIVITY_ID && !reason) {
    throw new Error('A reason is required for manual adjustments.');
  }

  const entry: ScoreEntry = {
    teamId,
    points: input.points,
    categoryId,
    activityId,
    reason,
    at: input.at ?? Date.now(),
    byRole: input.byRole ?? 'staff',
    undone: false,
    undoOf: null,
  };

  const id = await db.push(scoreLogPath(input.eventId), entry);
  return { id, entry };
}

/**
 * Undoes an existing score entry atomically in a single transaction: marks the
 * original entry `undone: true` and appends a new audit entry with `undoOf` pointing at it.
 * Nothing is deleted, and undoing an already-undone entry (or an undo entry)
 * is rejected.
 */
export async function undoScore(
  db: Db,
  entryId: string,
  options: UndoScoreOptions = {},
): Promise<UndoScoreResult> {
  const trimmedId = entryId.trim();
  if (!trimmedId) throw new Error('Score entry id is required.');

  const basePath = scoreLogPath(options.eventId);

  // Firebase RTDB does not store null, so an entry read back from Firebase
  // has no undoOf field at all. Treat missing/undefined the same as null.
  const isUndoEntry = (entry: ScoreEntry) => entry.undoOf != null;

  type ScoreLogMap = Record<string, ScoreEntry>;
  const customReason = options.reason?.trim();
  const at = options.at ?? Date.now();
  const byRole = options.byRole ?? 'staff';

  // Generate the audit entry id up front so a transaction retry reuses it.
  let undoId = newScoreLogKey();
  let auditEntry: ScoreEntry | undefined;

  // One transaction on the whole score log: marking the original undone and
  // adding the audit entry are written together, and concurrent undos of the
  // same entry are serialized, so only one of them can commit.
  const tx = await db.runTransaction<ScoreLogMap>(basePath, (current) => {
    auditEntry = undefined;
    const log: ScoreLogMap = current && typeof current === 'object' ? { ...current } : {};
    const original = log[trimmedId];
    if (!original || isUndoEntry(original) || original.undone) return undefined;
    while (undoId in log || undoId === trimmedId) undoId = newScoreLogKey();
    const auditReason = customReason || (original.reason ? 'Undo: ' + original.reason : 'Undo');
    auditEntry = {
      teamId: original.teamId,
      points: original.points,
      categoryId: original.categoryId,
      activityId: original.activityId,
      reason: auditReason,
      at,
      byRole,
      undone: true,
      undoOf: trimmedId,
    };
    log[trimmedId] = { ...original, undone: true };
    log[undoId] = auditEntry;
    return log;
  });

  const written = auditEntry as ScoreEntry | undefined;
  if (tx.committed && written) {
    return { id: undoId, entry: written, undoneId: trimmedId };
  }

  const current = tx.value?.[trimmedId];
  if (!current) {
    throw new Error('Score entry not found.');
  }
  if (isUndoEntry(current)) {
    throw new Error('Cannot undo an undo entry.');
  }
  if (current.undone) {
    throw new Error('Score entry has already been undone.');
  }
  throw new Error('Undo could not be saved. Please try again.');
}

let keyCounter = 0;

/**
 * Generates a unique, chronologically sortable score log key in the same
 * format as Firebase push ids, so the id can be chosen before a transaction.
 */
function newScoreLogKey(): string {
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


// ---------------------------------------------------------------------------
// Which game a score log entry belongs to (T49 side table, reused by T60 columns)
// ---------------------------------------------------------------------------

/** The game (or other source) a score log entry belongs to. */
export type ScoreGame = 'emoji' | 'family-feud' | 'verse' | 'early-arrival' | 'other';

/** A game that can be on the big screen beside the side table. */
export type ScreenGame = 'emoji' | 'family-feud' | 'verse';

/** Header of the "this game" column for each game on screen. */
export const SCREEN_GAME_HEADERS: Record<ScreenGame, string> = {
  emoji: 'Emoji',
  'family-feud': 'Feud',
  verse: 'Verse',
};

/**
 * Activity ids written by the games, as found in the code that writes them:
 * - Emoji: the level activities emoji-<level> (emojiData.ts levelScoring), the older
 *   emoji-puzzle-<level> ids, and the speed bonus emoji-speed (#143).
 * - Family Feud: family-feud (feudGame.ts) and the speed bonus family-feud-speed (#145).
 * - Verse: verse-first, verse-second and verse-wrong-order (verse approvals and the
 *   wrong order penalty), and the packet entries verse-correct, verse-close and verse-tried (#144, #256).
 * - Early arrival: early-arrival (earlybirdData.ts).
 * Manual adjustments use manual and belong to no game.
 */
const KNOWN_ACTIVITY_GAMES: Record<string, ScoreGame> = {
  'emoji-speed': 'emoji',
  'family-feud': 'family-feud',
  'family-feud-speed': 'family-feud',
  'verse-first': 'verse',
  'verse-second': 'verse',
  'verse-wrong-order': 'verse',
  'verse-correct': 'verse',
  'verse-close': 'verse',
  'verse-tried': 'verse',
  'early-arrival': 'early-arrival',
};

function normalizeActivityName(name: unknown): string {
  return typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

/**
 * Decides the game of a score log entry from its activity id.
 * Staff can add activities in the scoring settings; a new activity gets an id made from
 * its name, and the emoji game scores with a hand-added activity whose name is
 * "Emoji puzzle <level>" (emojiData.ts levelScoring). So when scoring is given,
 * an unknown id is also matched by the name of its activity in the settings.
 * Manual adjustments and anything else that fits no game return 'other'.
 */
export function gameOfActivity(activityId: unknown, scoring?: { categories?: unknown } | null): ScoreGame {
  const id = typeof activityId === 'string' ? activityId.trim() : '';
  if (!id) return 'other';
  const known = KNOWN_ACTIVITY_GAMES[id];
  if (known) return known;
  if (id === 'emoji' || id.startsWith('emoji-')) return 'emoji';
  if (id.startsWith('family-feud-')) return 'family-feud';
  if (id.startsWith('verse-')) return 'verse';
  if (id === 'manual') return 'other';

  const categories = scoring?.categories;
  const list: unknown[] = Array.isArray(categories)
    ? categories
    : categories && typeof categories === 'object'
      ? Object.values(categories)
      : [];
  for (const category of list) {
    const activities = (category as { activities?: unknown } | null)?.activities;
    const acts: unknown[] = Array.isArray(activities)
      ? activities
      : activities && typeof activities === 'object'
        ? Object.values(activities)
        : [];
    for (const activity of acts) {
      const a = activity as { id?: unknown; name?: unknown } | null;
      if (!a || a.id !== id) continue;
      const name = normalizeActivityName(a.name);
      if (name.startsWith('emoji puzzle')) return 'emoji';
      if (name.startsWith('family feud')) return 'family-feud';
      if (name.startsWith('unscramble the verse') || name.startsWith('scrambled verse')) return 'verse';
      if (name === 'early arrival') return 'early-arrival';
    }
  }
  return 'other';
}

/**
 * Points per team from the entries of one game. Entries with undone: true (undone
 * originals and undo audit entries) and undo audit entries never count, the same way
 * as computeTotals.
 */
export function computeGameTotals(
  entries: ScoreEntries,
  game: ScoreGame,
  scoring?: { categories?: unknown } | null,
): TeamTotals {
  const totals: TeamTotals = {};
  for (const entry of toList(entries)) {
    if (!entry || entry.undone || entry.undoOf) continue;
    if (gameOfActivity(entry.activityId, scoring) !== game) continue;
    const points = Number(entry.points) || 0;
    totals[entry.teamId] = (totals[entry.teamId] ?? 0) + points;
  }
  return totals;
}

/** All score columns in display order. */
export const SCORE_COLUMNS: readonly ScoreGame[] = [
  'early-arrival',
  'verse',
  'emoji',
  'family-feud',
  'other',
];

/** Per-column point totals for one team. The five columns always add up to total. */
export interface TeamColumnTotals {
  'early-arrival': number;
  verse: number;
  emoji: number;
  'family-feud': number;
  other: number;
  total: number;
}

/**
 * Sums score log points per team broken down by game column using {@link gameOfActivity}.
 * Undone entries and undo audit entries count nowhere.
 * For every team, early-arrival + verse + emoji + family-feud + other === total.
 */
export function computeColumnTotals(
  entries: ScoreEntries,
  scoring?: { categories?: unknown } | null,
): Record<string, TeamColumnTotals> {
  const byTeam: Record<string, TeamColumnTotals> = {};
  for (const entry of toList(entries)) {
    if (!entry || entry.undone || entry.undoOf) continue;
    const points = Number(entry.points) || 0;
    const col = gameOfActivity(entry.activityId, scoring);
    let row = byTeam[entry.teamId];
    if (!row) {
      row = { 'early-arrival': 0, verse: 0, emoji: 0, 'family-feud': 0, other: 0, total: 0 };
      byTeam[entry.teamId] = row;
    }
    row[col] += points;
    row.total += points;
  }
  return byTeam;
}
