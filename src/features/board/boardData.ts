import { computeTotals, rank, type RankedTeam, type ScoreEntries } from '../../lib/domain/score';
import type { Team, TeamColor } from '../../lib/domain/types';

/** Default number of teams shown on the board. */
export const DEFAULT_TOP = 10;

/** Message shown in "hide ranking" mode. */
export const HIDDEN_MESSAGE = 'Scores are hidden - winners at midnight';

/** A ranked team with its color chip. */
export interface BoardRow extends RankedTeam {
  colorId: string;
  colorHex: string | null;
  colorName: string | null;
}

export interface BoardOptions {
  /** How many teams to show. */
  top: number;
  /** True when scores are hidden (?hide=1). */
  hidden: boolean;
}

/**
 * Reads ?top=N and ?hide=1 from a query string.
 * top: a positive integer; anything missing or invalid falls back to DEFAULT_TOP.
 * hide: "1" or "true" turns hide mode on.
 */
export function parseBoardOptions(search: string): BoardOptions {
  const params = new URLSearchParams(search);
  const rawTop = params.get('top');
  let top = DEFAULT_TOP;
  if (rawTop !== null && /^\d+$/.test(rawTop.trim())) {
    const n = Number(rawTop.trim());
    if (n >= 1) top = n;
  }
  const rawHide = (params.get('hide') ?? '').trim().toLowerCase();
  const hidden = rawHide === '1' || rawHide === 'true';
  return { top, hidden };
}

export type TeamMap = Record<string, Team> | null | undefined;

/**
 * Ranks all teams by total score (teams without entries count as 0).
 * Ties share a rank and tied teams are ordered by team name (rank()).
 */
export function buildBoardRows(
  teams: TeamMap,
  scoreLog: ScoreEntries,
  colors: readonly TeamColor[] | null | undefined,
): BoardRow[] {
  const totals = computeTotals(scoreLog);
  const list = Object.entries(teams ?? {})
    .filter(([, team]) => Boolean(team))
    .map(([id, team]) => ({ teamId: id, name: team.name ?? id, total: totals[id] ?? 0 }));
  return rank(list).map((row) => {
    const colorId = teams?.[row.teamId]?.color ?? '';
    const color = colors?.find((c) => c.id === colorId) ?? null;
    return { ...row, colorId, colorHex: color?.hex ?? null, colorName: color?.name ?? null };
  });
}

/** The first N rows of the ranking. */
export function takeTop<T>(rows: readonly T[], top: number): T[] {
  return rows.slice(0, Math.max(0, top));
}
