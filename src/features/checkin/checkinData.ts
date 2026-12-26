import { USE_EMULATOR } from '../../lib/db/emulator';
import { EVENT_ID } from '../../lib/db/event';
import type { Guest, Settings, Team, TeamColor } from '../../lib/domain/types';
import { compareTeams, teamMatchesSearch, type GuestWithId, type OpenTeam, type TeamWithId } from '../../lib/domain/teams';

export const MAX_GROUP_SIZE = 12;

export type TeamMap = Record<string, Team> | null | undefined;
export type GuestMap = Record<string, Guest> | null | undefined;

/** Teams as a list, in team number (creation) order. */
export function teamList(teams: TeamMap): TeamWithId[] {
  return Object.entries(teams ?? {})
    .filter(([, t]) => t != null)
    .map(([id, t]) => ({ ...t, id }))
    .sort(compareTeams);
}

/** Guests as a list, in check-in order. */
export function guestList(guests: GuestMap): GuestWithId[] {
  return Object.entries(guests ?? {})
    .filter(([, g]) => g != null)
    .map(([id, g]) => ({ ...g, id }))
    .sort((a, b) => (a.checkedInAt ?? 0) - (b.checkedInAt ?? 0) || a.fullName.localeCompare(b.fullName));
}

/** Number of guests on each team, keyed by team id. */
export function memberCounts(guests: GuestMap): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const g of Object.values(guests ?? {})) {
    if (!g || !g.teamId) continue;
    counts[g.teamId] = (counts[g.teamId] ?? 0) + 1;
  }
  return counts;
}

/** Teams that are not full (fewer members than the team size), in arrival order. */
export function openTeams(teams: readonly TeamWithId[], counts: Record<string, number>, teamSize: number): OpenTeam[] {
  return teams
    .filter((t) => (counts[t.id] ?? 0) < teamSize)
    .map((t) => ({ teamId: t.id, memberCount: counts[t.id] ?? 0 }));
}

export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** True when a guest with the same full name (ignoring case and extra spaces) is already checked in. */
export function isPossibleDuplicate(name: string, guests: GuestMap): boolean {
  const key = normalizeName(name);
  if (!key) return false;
  return Object.values(guests ?? {}).some((g) => g != null && normalizeName(g.fullName ?? '') === key);
}

/** Color record for a stored team color id (or name). */
export function colorOf(colors: readonly TeamColor[] | undefined, colorId: string): TeamColor | undefined {
  return colors?.find((c) => c.id === colorId) ?? colors?.find((c) => c.name === colorId);
}

export function teamSizeOf(settings: Partial<Settings> | null | undefined): number {
  const size = settings?.teamSize;
  return typeof size === 'number' && size > 0 ? size : 10;
}

/** The public leader link for a team code: {origin}/t/{code}. */
export function teamLink(code: string, origin = typeof window === 'undefined' ? '' : window.location.origin): string {
  // In an emulator build the team link carries the test event, so a second phone opens the same event.
  const query = USE_EMULATOR ? '?event=' + encodeURIComponent(EVENT_ID) : '';
  return origin + '/t/' + code + query;
}

/** Guests whose name contains the query (case-insensitive). */
export function searchGuests(
  guests: readonly GuestWithId[],
  query: string,
  /** Nickname of a team, so staff can find a team's guests by the team nickname too. */
  nicknameOfTeam?: (teamId: string) => string | null,
  /** Teams by id, so staff can find a team's guests by the team name ("Red-1", "red 1") or number ("1"). */
  teamOf?: (teamId: string) => Pick<Team, 'name' | 'teamNumber'> | null | undefined,
): GuestWithId[] {
  const q = normalizeName(query);
  if (!q) return [...guests];
  return guests.filter(
    (g) =>
      normalizeName(g.fullName ?? '').includes(q) ||
      Boolean(g.teamId && normalizeName(nicknameOfTeam?.(g.teamId) ?? '').includes(q)) ||
      Boolean(g.teamId && teamOf && teamOf(g.teamId) && teamMatchesSearch(teamOf(g.teamId), query)),
  );
}
