import {
  compareTeams,
  earlyArrivalEntryId,
  parseEarlyArrivalPlace,
} from '../../lib/domain/teams';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';

export type MapOf<T> = Record<string, T>;
export type ScoreLogMap = Record<string, ScoreEntry>;

/** A team that has at least one member and received an early arrival place. */
export interface PlacedTeamRow {
  place: number;
  teamId: string;
  teamName: string;
  arrivedAt: number;
  points: number;
  undone: boolean;
}

/** A team without a place: nobody is on it yet, or its first member came after Game 1 started. */
export interface WaitingTeamRow {
  teamId: string;
  teamName: string;
  memberCount: number;
  /** Points of an entry without a place, from an event played under the older rule, or null. */
  points: number | null;
  undone: boolean;
}

export interface EarlyArrivalView {
  placedTeams: PlacedTeamRow[];
  waitingTeams: WaitingTeamRow[];
}

/**
 * Builds the read-only /earlybird view:
 * - placedTeams: teams with a place entry (`early-{teamId}`), ordered by place
 * - waitingTeams: the other teams with their member counts, ordered by team number
 */
export function buildEarlyArrivalView(
  teams: MapOf<Team> | null | undefined,
  guests: MapOf<Guest> | null | undefined,
  scoreLog: ScoreLogMap | null | undefined,
): EarlyArrivalView {
  const counts: Record<string, number> = {};
  for (const g of Object.values(guests ?? {})) {
    if (g != null && g.teamId) counts[g.teamId] = (counts[g.teamId] ?? 0) + 1;
  }

  const log = scoreLog ?? {};
  const orderedTeams = Object.entries(teams ?? {})
    .filter(([, t]) => t != null)
    .map(([id, t]) => ({ ...t, id }))
    .sort(compareTeams);

  const placedTeams: PlacedTeamRow[] = [];
  const waitingTeams: WaitingTeamRow[] = [];
  const seenTeamIds = new Set<string>();
  const teamById = new Map(orderedTeams.map((t) => [t.id, t]));

  for (const team of orderedTeams) {
    seenTeamIds.add(team.id);
    const entry = log[earlyArrivalEntryId(team.id)];
    const place = entry ? parseEarlyArrivalPlace(entry.reason) : null;
    if (entry && place != null) {
      placedTeams.push({
        place,
        teamId: team.id,
        teamName: team.name,
        arrivedAt: entry.at,
        points: entry.points,
        undone: Boolean(entry.undone),
      });
    } else {
      waitingTeams.push({
        teamId: team.id,
        teamName: team.name,
        memberCount: counts[team.id] ?? 0,
        points: entry ? entry.points : null,
        undone: Boolean(entry?.undone),
      });
    }
  }

  // Include any placed entry whose team record is missing so no place is ever hidden.
  for (const [id, entry] of Object.entries(log)) {
    if (!entry || !id.startsWith('early-') || seenTeamIds.has(entry.teamId)) continue;
    const place = parseEarlyArrivalPlace(entry.reason);
    if (place == null) continue;
    placedTeams.push({
      place,
      teamId: entry.teamId,
      teamName: entry.teamId,
      arrivedAt: entry.at,
      points: entry.points,
      undone: Boolean(entry.undone),
    });
  }

  placedTeams.sort((a, b) => {
    if (a.place !== b.place) return a.place - b.place;
    if (a.arrivedAt !== b.arrivedAt) return a.arrivedAt - b.arrivedAt;
    const ta = teamById.get(a.teamId);
    const tb = teamById.get(b.teamId);
    if (ta && tb) return compareTeams(ta, tb);
    return a.teamName.localeCompare(b.teamName);
  });
  return { placedTeams, waitingTeams };
}
