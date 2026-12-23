import type { Db } from '../db/types';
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
    (a, b) => b.total - a.total || a.name.localeCompare(b.name) || a.teamId.localeCompare(b.teamId),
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
 * Undoes an existing score entry atomically: marks the original entry
 * `undone: true` and appends a new audit entry with `undoOf` pointing at it.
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
  const entryPath = basePath + '/' + trimmedId;

  // Firebase RTDB does not store null, so an entry read back from Firebase
  // has no undoOf field at all. Treat missing/undefined the same as null.
  const isUndoEntry = (entry: ScoreEntry) => entry.undoOf != null;

  const tx = await db.runTransaction<ScoreEntry>(entryPath, (current) => {
    if (!current) return undefined;
    if (isUndoEntry(current) || current.undone) return undefined;
    return { ...current, undone: true };
  });

  if (!tx.value) {
    throw new Error('Score entry not found.');
  }
  if (isUndoEntry(tx.value)) {
    throw new Error('Cannot undo an undo entry.');
  }
  if (!tx.committed) {
    throw new Error('Score entry has already been undone.');
  }

  const original = tx.value;
  const customReason = options.reason?.trim();
  const auditReason = customReason || (original.reason ? 'Undo: ' + original.reason : 'Undo');

  const auditEntry: ScoreEntry = {
    teamId: original.teamId,
    points: original.points,
    categoryId: original.categoryId,
    activityId: original.activityId,
    reason: auditReason,
    at: options.at ?? Date.now(),
    byRole: options.byRole ?? 'staff',
    undone: true,
    undoOf: trimmedId,
  };

  const id = await db.push(basePath, auditEntry);
  return { id, entry: auditEntry, undoneId: trimmedId };
}
