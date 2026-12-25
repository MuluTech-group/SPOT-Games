import type { Db } from '../db/types';
import { compareTeamNames } from './teams';
import { EVENT_ID, eventPath } from '../db/event';
import type { ScoreEntry, ScoreRole } from './types';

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
    if (!entry || entry.undone) continue;
    const points = Number(entry.points) || 0;
    totals[entry.teamId] = (totals[entry.teamId] ?? 0) + points;
  }
  return totals;
}

/**
 * Ranks teams by total, highest first. Ties share a rank (competition
 * ranking: 1, 2, 2, 4) and tied teams are ordered by team name.
 * Does not mutate the input.
 */
export function rank(totals: readonly TeamTotal[]): RankedTeam[] {
  const sorted = [...totals].sort(
    (a, b) => b.total - a.total || compareTeamNames(a.name, b.name) || a.teamId.localeCompare(b.teamId),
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
