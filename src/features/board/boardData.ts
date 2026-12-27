import {
  computeColumnTotals,
  type RankedTeam,
  type ScoreEntries,
} from '../../lib/domain/score';
import { rankWithTieOrder, readTieOrder } from '../../lib/domain/bonusRound';
import type { Team, TeamColor } from '../../lib/domain/types';

/** Default number of teams shown on the board. */
export const DEFAULT_TOP = 10;

/** Message shown in "hide ranking" mode. */
export const HIDDEN_MESSAGE = 'Scores are hidden until the winners are announced';

/** A ranked team with its wristband color and per-game point columns. */
export interface BoardRow extends RankedTeam {
  colorId: string;
  colorHex: string | null;
  colorName: string | null;
  earlyArrival: number;
  verse: number;
  emoji: number;
  familyFeud: number;
  other: number;
}

/** A team row when scores are hidden (no rank or points). */
export interface HiddenBoardRow {
  teamId: string;
  name: string;
  colorId: string;
  colorHex: string | null;
  colorName: string | null;
  teamNumber?: number;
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
 * Ranks all teams by total score (teams without entries count as 0) and fills
 * each game's column from the same score log entries so the columns always add up to total.
 * Ties share a rank, unless the bonus round decided them, and tied teams are ordered by team number.
 */
export function buildBoardRows(
  teams: TeamMap,
  scoreLog: ScoreEntries,
  colors: readonly TeamColor[] | null | undefined,
  scoring?: { categories?: unknown } | null,
  /** games/bonus/order: the order of tied teams from the bonus round (#212). */
  tieOrder?: unknown,
): BoardRow[] {
  const byTeam = computeColumnTotals(scoreLog, scoring);
  const list = Object.entries(teams ?? {})
    .filter(([, team]) => Boolean(team))
    .map(([id, team]) => ({
      teamId: id,
      name: team.name ?? id,
      total: byTeam[id]?.total ?? 0,
      teamNumber: team.teamNumber,
      createdAt: team.createdAt,
    }));
  return rankWithTieOrder(list, readTieOrder(tieOrder)).map((row) => {
    const colorId = teams?.[row.teamId]?.color ?? '';
    const color = colors?.find((c) => c.id === colorId) ?? null;
    const cols = byTeam[row.teamId];
    return {
      ...row,
      colorId,
      colorHex: color?.hex ?? null,
      colorName: color?.name ?? null,
      earlyArrival: cols?.['early-arrival'] ?? 0,
      verse: cols?.verse ?? 0,
      emoji: cols?.emoji ?? 0,
      familyFeud: cols?.['family-feud'] ?? 0,
      other: cols?.other ?? 0,
    };
  });
}

/** True when at least one of the shown teams has non-zero "Other" points. */
export function hasOtherColumn(rows: readonly BoardRow[]): boolean {
  return rows.some((row) => row.other !== 0);
}

/**
 * Lists all teams in wristband color order (matching settings.teamColors), then by team name.
 * Used when scores are hidden so neither points nor score-based order are revealed.
 */
export function buildHiddenBoardRows(
  teams: TeamMap,
  colors: readonly TeamColor[] | null | undefined,
): HiddenBoardRow[] {
  const colorOrder = new Map<string, number>();
  (colors ?? []).forEach((c, index) => colorOrder.set(c.id, index));

  return Object.entries(teams ?? {})
    .filter(([, team]) => Boolean(team))
    .map(([id, team]) => {
      const colorId = team.color ?? '';
      const color = colors?.find((c) => c.id === colorId) ?? null;
      return {
        teamId: id,
        name: team.name ?? id,
        teamNumber: team.teamNumber,
        colorId,
        colorHex: color?.hex ?? null,
        colorName: color?.name ?? null,
      };
    })
    .sort((a, b) => {
      const orderA = colorOrder.has(a.colorId) ? colorOrder.get(a.colorId)! : Number.MAX_SAFE_INTEGER;
      const orderB = colorOrder.has(b.colorId) ? colorOrder.get(b.colorId)! : Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      if (a.colorId !== b.colorId) return a.colorId.localeCompare(b.colorId, undefined, { sensitivity: 'base' });
      const byNumber = (a.teamNumber ?? 0) - (b.teamNumber ?? 0);
      if (byNumber !== 0) return byNumber;
      const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      if (byName !== 0) return byName;
      return a.teamId.localeCompare(b.teamId);
    });
}

/** True when the team gets a crown and a highlight: place 1 to 3, with points (T90). */
export function isPodium(row: { rank: number; total: number }): boolean {
  return row.rank >= 1 && row.rank <= 3 && row.total > 0;
}

/** Before any team has points, everybody shares place 1, so the place shows as "-". */
export const NO_PLACE = '-';

export function hasPoints(rows: readonly { total: number }[]): boolean {
  return rows.some((row) => row.total > 0);
}

/**
 * Teams on places 1 to 3 among the shown rows (T68). Teams that share a place have the same rank.
 */
export function podiumRows<T extends { rank: number; total: number }>(rows: readonly T[]): T[] {
  return rows.filter(isPodium);
}

/**
 * The three place cards show only when 1 to 3 teams are on places 1 to 3.
 * With more than three teams on places 1 to 3 (ties), only the table shows.
 */
export function showPodiumCards(rows: readonly { rank: number; total: number }[]): boolean {
  const count = podiumRows(rows).length;
  return count >= 1 && count <= 3;
}

/** The first N rows of the ranking. */
export function takeTop<T>(rows: readonly T[], top: number): T[] {
  return rows.slice(0, Math.max(0, top));
}

/** Display settings stored by the host page at /events/{eventId}/display (read only here). */
export interface BoardDisplaySettings {
  boardHidden?: unknown;
  boardTopN?: unknown;
  sideBoard?: unknown;
}

function isTrue(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1';
}

/** Reads display/sideBoard. On by default; only explicit false/0 turns it off. */
export function normalizeSideBoard(raw: unknown): boolean {
  if (raw === false || raw === 'false' || raw === 0 || raw === '0') return false;
  return true;
}

/**
 * Combines the URL parameters with the display settings saved by the host page.
 * A URL parameter that is present and valid always wins:
 * - ?top=N (positive integer) overrides boardTopN
 * - ?hide=... overrides boardHidden (?hide=1 or ?hide=true hides, ?hide=0 or ?hide=false shows)
 * Without a URL parameter, the stored setting is used, then the default (top 10, not hidden).
 */
export function resolveBoardOptions(search: string, display: BoardDisplaySettings | null | undefined): BoardOptions {
  const params = new URLSearchParams(search);
  const fallback = parseBoardOptions('');
  let top = fallback.top;
  const storedTop = Number(display?.boardTopN);
  if (display?.boardTopN !== undefined && display?.boardTopN !== null && Number.isInteger(storedTop) && storedTop >= 1) {
    top = storedTop;
  }
  const rawTop = params.get('top');
  if (rawTop !== null && /^\d+$/.test(rawTop.trim()) && Number(rawTop.trim()) >= 1) {
    top = Number(rawTop.trim());
  }

  let hidden = isTrue(display?.boardHidden);
  const rawHide = params.get('hide');
  if (rawHide !== null) {
    const v = rawHide.trim().toLowerCase();
    if (v === '1' || v === 'true') hidden = true;
    else if (v === '0' || v === 'false' || v === '') hidden = false;
  }
  return { top, hidden };
}
