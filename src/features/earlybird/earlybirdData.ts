import {
  compareTeams,
  earlyArrivalEntryId,
  parseEarlyArrivalPlace,
} from '../../lib/domain/teams';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';

export type MapOf<T> = Record<string, T>;
export type ScoreLogMap = Record<string, ScoreEntry>;

/** A team that filled up and received an early arrival place. */
export interface FullTeamRow {
  place: number;
  teamId: string;
  teamName: string;
  filledAt: number;
  points: number;
  undone: boolean;
}

/** A team that has not filled up yet. */
export interface NotFullTeamRow {
  teamId: string;
  teamName: string;
  memberCount: number;
  teamSize: number;
  /** Points given when Game 1 started for a team with guests that never filled up, or null. */
  closingPoints: number | null;
  closingUndone: boolean;
}

export interface EarlyArrivalView {
  fullTeams: FullTeamRow[];
  notFullTeams: NotFullTeamRow[];
}

/**
 * Builds the read-only /earlybird view:
 * - fullTeams: teams with a place entry (`early-{teamId}`), ordered by place
 * - notFullTeams: remaining teams with their current member counts, ordered by team name
 */
export function buildEarlyArrivalView(
  teams: MapOf<Team> | null | undefined,
  guests: MapOf<Guest> | null | undefined,
  scoreLog: ScoreLogMap | null | undefined,
  teamSize: number,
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

  const fullTeams: FullTeamRow[] = [];
  const notFullTeams: NotFullTeamRow[] = [];
  const seenTeamIds = new Set<string>();
  const teamById = new Map(orderedTeams.map((t) => [t.id, t]));

  for (const team of orderedTeams) {
    seenTeamIds.add(team.id);
    const entry = log[earlyArrivalEntryId(team.id)];
    const place = entry ? parseEarlyArrivalPlace(entry.reason) : null;
    if (entry && place != null) {
      fullTeams.push({
        place,
        teamId: team.id,
        teamName: team.name,
        filledAt: entry.at,
        points: entry.points,
        undone: Boolean(entry.undone),
      });
    } else {
      notFullTeams.push({
        teamId: team.id,
        teamName: team.name,
        memberCount: counts[team.id] ?? 0,
        teamSize,
        closingPoints: entry ? entry.points : null,
        closingUndone: Boolean(entry?.undone),
      });
    }
  }

  // Include any full-team entry whose team record is missing so no place is ever hidden.
  for (const [id, entry] of Object.entries(log)) {
    if (!entry || !id.startsWith('early-') || seenTeamIds.has(entry.teamId)) continue;
    const place = parseEarlyArrivalPlace(entry.reason);
    if (place == null) continue;
    fullTeams.push({
      place,
      teamId: entry.teamId,
      teamName: entry.teamId,
      filledAt: entry.at,
      points: entry.points,
      undone: Boolean(entry.undone),
    });
  }

  fullTeams.sort((a, b) => {
    if (a.place !== b.place) return a.place - b.place;
    if (a.filledAt !== b.filledAt) return a.filledAt - b.filledAt;
    const ta = teamById.get(a.teamId);
    const tb = teamById.get(b.teamId);
    if (ta && tb) return compareTeams(ta, tb);
    return a.teamName.localeCompare(b.teamName);
  });
  return { fullTeams, notFullTeams };
}
