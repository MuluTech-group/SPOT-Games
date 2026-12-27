import { eventPath } from '../../lib/db/event';
import { rankWithTieOrder, type TieOrder } from '../../lib/domain/bonusRound';
import { computeTotals } from '../../lib/domain/score';
import type { Guest, ScoreEntry, Team, TeamColor } from '../../lib/domain/types';

export const WINNERS_GAME_ID = 'winners';

export const winnersPublicPath = (eventId: string) => eventPath('games/winners', eventId);
export const winnersFrozenPath = (eventId: string) => eventPath('content/winners', eventId);
export const displayPath = (eventId: string) => eventPath('display', eventId);

/** One team in the frozen results (host side, content/winners). */
export interface WinnerTeam {
  teamId: string;
  name: string;
  colorName: string;
  colorHex: string;
  points: number;
  rank: number;
  members: string[];
  /** True when the bonus round decided the place (#212). */
  tieBreak?: true;
}

/** /events/{eventId}/content/winners: frozen at Prepare, host side only. */
export interface FrozenResults {
  preparedAt: number;
  teams: WinnerTeam[];
  /** boardHidden before Prepare, restored on End. */
  previousBoardHidden: boolean;
}

/** Ceremony steps in order. */
export type WinnersStep = 'idle' | 'prepared' | 'third' | 'second' | 'first' | 'top10';
export const STEP_ORDER: readonly WinnersStep[] = ['idle', 'prepared', 'third', 'second', 'first', 'top10'];

/** /events/{eventId}/games/winners: public. Only places revealed so far. */
export interface WinnersPublicState {
  step: WinnersStep;
  /** Places revealed so far, each with its teams (ties together). */
  places: { place: number; teams: WinnerTeam[] }[];
  /** Full top 10, only once the top 10 step is reached. */
  top10: WinnerTeam[] | null;
  /** Kept after End when 1st place was revealed, so ranks are not secret any more (#220). */
  announced?: true;
}

/** True from the moment 1st place is revealed, also after End. "Back" to 2nd place makes it false again. */
export function winnersAnnounced(raw: { step?: unknown; announced?: unknown } | null | undefined): boolean {
  return raw?.step === 'first' || raw?.step === 'top10' || raw?.announced === true;
}

export function toList<T>(value: unknown): T[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((v) => v != null) as T[];
  if (typeof value === 'object') return Object.values(value as Record<string, T>).filter((v) => v != null);
  return [];
}

/** Builds the ranked results from the current data. */
export function buildResults(
  teams: Record<string, Team> | null | undefined,
  guests: Record<string, Guest> | null | undefined,
  log: Record<string, ScoreEntry> | ScoreEntry[] | null | undefined,
  colors: readonly TeamColor[] | null | undefined,
  /** The order of tied teams from the bonus round. */
  order?: TieOrder | null,
): WinnerTeam[] {
  const totals = computeTotals(log ?? {});
  const list = Object.entries(teams ?? {}).map(([teamId, team]) => ({
    teamId,
    name: team.name ?? teamId,
    total: totals[teamId] ?? 0,
    teamNumber: team.teamNumber,
    createdAt: team.createdAt,
  }));
  const guestList = Object.values(guests ?? {}).filter(Boolean);
  // Teams with no points are not winners: they never appear on the podium or in the top 10.
  return rankWithTieOrder(list.filter((t) => t.total > 0), order).map((r) => {
    const team = teams?.[r.teamId];
    const color = (colors ?? []).find((c) => c.id === team?.color);
    return {
      teamId: r.teamId,
      name: r.name,
      colorName: color?.name ?? team?.color ?? '',
      colorHex: color?.hex ?? '',
      points: r.total,
      rank: r.rank,
      members: guestList
        .filter((g) => g.teamId === r.teamId)
        .map((g) => g.fullName)
        .sort((a, b) => a.localeCompare(b)),
      ...(r.tieBreak ? { tieBreak: true as const } : {}),
    };
  });
}

export function normalizeFrozen(raw: Partial<FrozenResults> | null | undefined): FrozenResults | null {
  if (!raw || typeof raw !== 'object' || typeof raw.preparedAt !== 'number') return null;
  return {
    preparedAt: raw.preparedAt,
    // Drop teams with 0 (or fewer) points, e.g. results frozen before they were excluded.
    teams: scoringTeams(toList<WinnerTeam>(raw.teams).map((t) => ({ ...t, members: toList<string>(t.members) }))),
    previousBoardHidden: raw.previousBoardHidden === true,
  };
}

export function normalizePublic(raw: Partial<WinnersPublicState> | null | undefined): WinnersPublicState {
  const step = raw && STEP_ORDER.includes(raw.step as WinnersStep) ? (raw.step as WinnersStep) : 'idle';
  const places = toList<{ place: number; teams: unknown }>(raw?.places)
    .map((p) => ({
      place: p.place,
      teams: scoringTeams(toList<WinnerTeam>(p.teams).map((t) => ({ ...t, members: toList<string>(t.members) }))),
    }))
    .filter((p) => p.teams.length > 0);
  const top10 = raw?.top10
    ? topTenTeams(scoringTeams(toList<WinnerTeam>(raw.top10).map((t) => ({ ...t, members: toList<string>(t.members) }))))
    : null;
  return { step, places, top10 };
}

/** Most teams the Top 10 list ever shows. */
export const TOP_TEN_LIMIT = 10;

/** Teams that scored points. Teams with 0 or fewer points are never winners. */
export function scoringTeams(teams: readonly WinnerTeam[]): WinnerTeam[] {
  return teams.filter((t) => (Number(t.points) || 0) > 0);
}

/**
 * Top 10: scoring teams ranked 10 or better, capped at 10 teams so a large tie
 * (for example many teams tied at rank 6) can never overflow the list.
 * Input order (rank, then name) is kept.
 */
export function topTenTeams(teams: readonly WinnerTeam[]): WinnerTeam[] {
  return scoringTeams(teams)
    .filter((t) => t.rank <= TOP_TEN_LIMIT)
    .slice(0, TOP_TEN_LIMIT);
}

/** The places that exist among the top 3, from 3rd down to 1st (ties share a place). */
export function podiumPlaces(teams: readonly WinnerTeam[]): number[] {
  return [3, 2, 1].filter((p) => teams.some((t) => t.rank === p));
}

export function teamsAtPlace(teams: readonly WinnerTeam[], place: number): WinnerTeam[] {
  return teams.filter((t) => t.rank === place);
}

/** Step reached after pressing the main button. Places that do not exist are skipped. */
export function nextStep(step: WinnersStep, teams: readonly WinnerTeam[]): WinnersStep {
  if (step === 'idle') return 'idle';
  if (step === 'top10') return 'top10';
  const podium = podiumPlaces(teams);
  const sequence: WinnersStep[] = ['prepared'];
  if (podium.includes(3)) sequence.push('third');
  if (podium.includes(2)) sequence.push('second');
  if (podium.includes(1)) sequence.push('first');
  sequence.push('top10');
  const i = sequence.indexOf(step);
  return i < 0 ? sequence[1] ?? 'top10' : sequence[Math.min(i + 1, sequence.length - 1)];
}

/** Step reached by Back. */
export function previousStep(step: WinnersStep, teams: readonly WinnerTeam[]): WinnersStep {
  const podium = podiumPlaces(teams);
  const sequence: WinnersStep[] = ['prepared'];
  if (podium.includes(3)) sequence.push('third');
  if (podium.includes(2)) sequence.push('second');
  if (podium.includes(1)) sequence.push('first');
  sequence.push('top10');
  const i = sequence.indexOf(step);
  return i <= 0 ? step : sequence[i - 1];
}

const PLACE_OF_STEP: Partial<Record<WinnersStep, number>> = { third: 3, second: 2, first: 1 };

/** Places revealed at a step, in reveal order (3rd, 2nd, 1st). */
export function revealedPlaces(step: WinnersStep, teams: readonly WinnerTeam[]): number[] {
  if (step === 'idle' || step === 'prepared') return [];
  const podium = podiumPlaces(teams);
  if (step === 'top10') return podium;
  const upTo = PLACE_OF_STEP[step] ?? 0;
  return podium.filter((p) => p >= upTo);
}

/** Public state for a step: only what has been revealed so far. */
export function publicStateFor(step: WinnersStep, frozen: FrozenResults | null): WinnersPublicState {
  if (!frozen || step === 'idle') return { step: 'idle', places: [], top10: null };
  return {
    step,
    places: revealedPlaces(step, frozen.teams).map((place) => ({ place, teams: teamsAtPlace(frozen.teams, place) })),
    top10: step === 'top10' ? topTenTeams(frozen.teams) : null,
  };
}

/** True when the live results differ from the frozen ones. */
export function resultsChanged(frozen: FrozenResults | null, live: readonly WinnerTeam[]): boolean {
  if (!frozen) return false;
  const key = (t: WinnerTeam) => [t.teamId, t.name, t.points, t.rank, t.members.join('|')].join('#');
  const a = frozen.teams.map(key).sort();
  const b = live.map(key).sort();
  return a.length !== b.length || a.some((k, i) => k !== b[i]);
}

export function stepLabel(step: WinnersStep): string {
  switch (step) {
    case 'prepared':
      return 'Prepared';
    case 'third':
      return '3rd place shown';
    case 'second':
      return '2nd place shown';
    case 'first':
      return '1st place shown';
    case 'top10':
      return 'Top 10 shown';
    default:
      return 'Not started';
  }
}

/** Label of the main button for the next step. */
export function nextButtonLabel(step: WinnersStep, teams: readonly WinnerTeam[]): string {
  const n = nextStep(step, teams);
  if (n === 'third') return 'Show 3rd place';
  if (n === 'second') return 'Show 2nd place';
  if (n === 'first') return 'Show 1st place';
  if (n === 'top10') return 'Show top 10';
  return 'Show next';
}

export function placeName(place: number): string {
  return place === 1 ? '1st place' : place === 2 ? '2nd place' : place === 3 ? '3rd place' : place + 'th place';
}
