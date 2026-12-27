import { rankWithTieOrder, readTieOrder } from '../../lib/domain/bonusRound';
import { computeTotals, type ScoreEntries, type TeamTotal } from '../../lib/domain/score';
import { effectiveLeaderId } from '../../lib/domain/leadership';
import type { Guest, ScoreEntry, Team, TeamColor, TeamLeadership } from '../../lib/domain/types';

/** A record stored as a map keyed by id, with the id added. */
export type WithId<T> = T & { id: string };

export type TeamMap = Record<string, Team> | null | undefined;
export type GuestMap = Record<string, Guest> | null | undefined;
export type ScoreLogMap = Record<string, ScoreEntry> | null | undefined;

/** Normalizes a team code from the URL: trims and upper-cases it. */
export function normalizeCode(code: string | undefined): string {
  return (code ?? '').trim().toUpperCase();
}

/** Finds the team whose code matches (case-insensitive), or null. */
export function findTeamByCode(teams: TeamMap, code: string | undefined): WithId<Team> | null {
  const wanted = normalizeCode(code);
  if (!wanted || !teams) return null;
  for (const [id, team] of Object.entries(teams)) {
    if (team && normalizeCode(team.code) === wanted) return { ...team, id };
  }
  return null;
}

/** Members of one team only (leader first, then by name). Never returns other teams' guests. */
export function teamMembers(
  guests: GuestMap,
  team: WithId<Team>,
  leadership?: TeamLeadership | null,
): WithId<Guest>[] {
  if (!guests) return [];
  const leaderId = effectiveLeaderId(team, leadership, guests);
  return Object.entries(guests)
    .filter(([, g]) => g && g.teamId === team.id)
    .map(([id, g]) => ({ ...g, id, isLeader: leaderId ? id === leaderId : g.isLeader }))
    .sort((a, b) => Number(b.isLeader) - Number(a.isLeader) || a.fullName.localeCompare(b.fullName));
}

export interface TeamStanding {
  total: number;
  /** Null while no team has points: there are no places yet (#223). */
  rank: number | null;
  teamCount: number;
}

/**
 * Total score and rank of a team among all teams. Teams without score entries
 * count as 0. Ties share a rank (uses rank() from src/lib/domain/score.ts).
 */
export function teamStanding(teams: TeamMap, scoreLog: ScoreEntries, teamId: string, tieOrder?: unknown): TeamStanding {
  const totals = computeTotals(scoreLog);
  const list: TeamTotal[] = Object.entries(teams ?? {}).map(([id, team]) => ({
    teamId: id,
    name: team?.name ?? id,
    total: totals[id] ?? 0,
    teamNumber: team?.teamNumber,
    createdAt: team?.createdAt,
  }));
  if (!list.some((t) => t.teamId === teamId)) {
    list.push({ teamId, name: teamId, total: totals[teamId] ?? 0 });
  }
  const ranked = rankWithTieOrder(list, readTieOrder(tieOrder));
  const mine = ranked.find((t) => t.teamId === teamId)!;
  return { total: mine.total, rank: ranked.some((t) => t.total > 0) ? mine.rank : null, teamCount: ranked.length };
}

/** Latest score log entries of one team, newest first (at most limit). */
export function teamScoreHistory(scoreLog: ScoreLogMap, teamId: string, limit = 10): WithId<ScoreEntry>[] {
  if (!scoreLog) return [];
  return Object.entries(scoreLog)
    .filter(([, e]) => e && e.teamId === teamId)
    .map(([id, e]) => ({ ...e, id }))
    .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id))
    .slice(0, limit);
}

/** Looks up the team's color in settings. */
export function teamColor(colors: readonly TeamColor[] | null | undefined, colorId: string): TeamColor | null {
  return colors?.find((c) => c.id === colorId) ?? null;
}

/** Picks black or white text for a background hex color. */
export function readableTextColor(hex: string | undefined): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.4 ? '#111111' : '#ffffff';
}

/** Activity name from scoring settings, falling back to the entry reason or activity id. */
export function activityLabel(
  scoring: { categories?: { activities?: { id: string; name: string }[] }[] } | null | undefined,
  entry: ScoreEntry,
): string {
  for (const category of scoring?.categories ?? []) {
    const found = category.activities?.find((a) => a.id === entry.activityId);
    if (found) return found.name;
  }
  // Reasons end with a marker such as [emoji:q1], which is only for the app.
  return entry.reason?.replace(/\s*\[[^\]]*\]/g, '') || entry.activityId;
}
