import type { ScoreEntry } from './types';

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
