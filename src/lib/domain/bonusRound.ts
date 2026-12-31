import { rank, type RankedTeam, type TeamTotal } from './score';

/**
 * Bonus round (T79, #208): the 60 second lightning round that breaks a tie for a top place (top 5, or top 3 in the settings).
 * Pure functions only. The bonus score is never added to a team's total and never written to
 * the score log. It only decides the order inside a tie.
 */

export const BONUS_CHOICES = ['A', 'B', 'C', 'D'] as const;
export type BonusChoice = (typeof BONUS_CHOICES)[number];

/** Teams that share one place. */
export interface TieGroup {
  place: number;
  /** The total points the teams share. */
  total: number;
  teamIds: string[];
}

/** One saved tap. */
export interface BonusAnswer {
  choice: BonusChoice;
  /** When the leader tapped, on the shared clock. */
  at: number;
}

export interface BonusScore {
  right: number;
  wrong: number;
  /** Can go below 0. */
  score: number;
  /** When the last right answer was tapped, or null when nothing was right. */
  lastRightAt: number | null;
}

export interface BonusPoints {
  right: number;
  /** Taken off for a wrong answer, as a positive number. */
  wrong: number;
}

export const DEFAULT_BONUS_POINTS: BonusPoints = { right: 3, wrong: 1 };

/** Place of a team inside its group (1 is first), with the total it had when the round was played. */
export interface TieOrderEntry {
  total: number;
  pos: number;
}
export type TieOrder = Record<string, TieOrderEntry>;

/** A ranked team. `tieBreak` is true when the bonus round decided its place. */
export type TieRankedTeam<T extends TeamTotal = TeamTotal> = T & RankedTeam & { tieBreak?: true };

/** How many top places the bonus round decides (settings.bonusPlaces). */
export const BONUS_PLACES = [3, 5] as const;
export type BonusPlaces = (typeof BONUS_PLACES)[number];
export const DEFAULT_BONUS_PLACES: BonusPlaces = 5;

export function readBonusPlaces(raw: unknown): BonusPlaces {
  return BONUS_PLACES.find((n) => n === raw) ?? DEFAULT_BONUS_PLACES;
}

/** Groups of 2 or more teams that share one of the top `places`. Teams with 0 points are left out. */
export function findTies(ranked: readonly RankedTeam[], places: BonusPlaces): TieGroup[] {
  const groups = new Map<number, TieGroup>();
  for (const team of ranked) {
    if (team.rank > places || team.total <= 0) continue;
    const group = groups.get(team.rank);
    if (group) group.teamIds.push(team.teamId);
    else groups.set(team.rank, { place: team.rank, total: team.total, teamIds: [team.teamId] });
  }
  return [...groups.values()].filter((g) => g.teamIds.length > 1);
}

/** Answers of one team by question number. The database gives a list back when the numbers have no gaps. */
export type TeamBonusAnswers = Record<string, unknown> | readonly unknown[] | null | undefined;

export function readBonusAnswers(raw: TeamBonusAnswers): Map<number, BonusAnswer> {
  const out = new Map<number, BonusAnswer>();
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw)) {
    const n = Number(key);
    const a = value as Partial<BonusAnswer> | null;
    if (!Number.isInteger(n) || n < 0 || !a || typeof a !== 'object') continue;
    if (typeof a.at !== 'number' || !BONUS_CHOICES.includes(a.choice as BonusChoice)) continue;
    out.set(n, { choice: a.choice as BonusChoice, at: a.at });
  }
  return out;
}

export interface BonusWindow {
  opensAt: number;
  endsAt: number;
}

/**
 * Right, wrong, score and the time of the last right answer for every team in the round.
 * `key` holds the right choice of each question. It always counts from all saved answers, so
 * running it twice gives the same result. Answers tapped outside the 60 seconds do not count.
 */
export function scoreBonus(
  key: readonly BonusChoice[],
  answers: Record<string, TeamBonusAnswers> | null | undefined,
  teamIds: readonly string[],
  window: BonusWindow,
  points: BonusPoints = DEFAULT_BONUS_POINTS,
): Record<string, BonusScore> {
  const out: Record<string, BonusScore> = {};
  for (const teamId of teamIds) {
    const s: BonusScore = { right: 0, wrong: 0, score: 0, lastRightAt: null };
    for (const [n, a] of readBonusAnswers(answers?.[teamId])) {
      if (n >= key.length || a.at < window.opensAt || a.at > window.endsAt) continue;
      if (a.choice === key[n]) {
        s.right += 1;
        s.lastRightAt = Math.max(s.lastRightAt ?? a.at, a.at);
      } else {
        s.wrong += 1;
      }
    }
    s.score = Math.round((s.right * points.right - s.wrong * points.wrong) * 100) / 100;
    out[teamId] = s;
  }
  return out;
}

const NO_SCORE: BonusScore = { right: 0, wrong: 0, score: 0, lastRightAt: null };

/** Higher score first, then the earlier last right answer. 0 means they share the place. */
export function compareBonusScores(a: BonusScore, b: BonusScore): number {
  const byScore = b.score - a.score;
  if (byScore !== 0) return byScore;
  if (a.lastRightAt === b.lastRightAt) return 0;
  return (a.lastRightAt ?? Infinity) - (b.lastRightAt ?? Infinity);
}

/** The order inside each group. All groups play one race, but each group is ordered on its own. */
export function tieOrder(groups: readonly TieGroup[], scores: Record<string, BonusScore>): TieOrder {
  const out: TieOrder = {};
  for (const group of groups) {
    const of = (id: string) => scores[id] ?? NO_SCORE;
    for (const teamId of group.teamIds) {
      const ahead = group.teamIds.filter((other) => compareBonusScores(of(other), of(teamId)) < 0).length;
      out[teamId] = { total: group.total, pos: ahead + 1 };
    }
  }
  return out;
}

/** Reads a saved order. Broken entries are left out. */
export function readTieOrder(raw: unknown): TieOrder {
  const out: TieOrder = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [teamId, value] of Object.entries(raw as Record<string, Partial<TieOrderEntry> | null>)) {
    if (value && typeof value.total === 'number' && typeof value.pos === 'number') {
      out[teamId] = { total: value.total, pos: value.pos };
    }
  }
  return out;
}

/** True when the round was played by every team that now shares this total. */
function isDecided(teamIds: readonly string[], total: number, order: TieOrder): boolean {
  return teamIds.every((id) => order[id]?.total === total);
}

/**
 * Like rank(), but teams of one group with equal totals get their own places by the bonus round.
 * The order only counts while the totals are what they were in the round. When a total changed, or
 * another team reached the same total, those teams share the place as before.
 */
export function rankWithTieOrder<T extends TeamTotal>(
  teams: readonly T[],
  order: TieOrder | null | undefined,
): TieRankedTeam<T>[] {
  const ranked = rank(teams) as TieRankedTeam<T>[];
  if (!order || Object.keys(order).length === 0) return ranked;
  const out: TieRankedTeam<T>[] = [];
  for (let i = 0; i < ranked.length; ) {
    let end = i;
    while (end < ranked.length && ranked[end].rank === ranked[i].rank) end += 1;
    const group = ranked.slice(i, end);
    const ids = group.map((t) => t.teamId);
    if (group.length > 1 && isDecided(ids, group[0].total, order)) {
      const pos = (t: TieRankedTeam<T>) => order[t.teamId].pos;
      // sort() is stable, so teams that still share a place keep the order of their team numbers.
      for (const t of [...group].sort((a, b) => pos(a) - pos(b))) {
        const ahead = group.filter((o) => pos(o) < pos(t)).length;
        const shared = group.filter((o) => pos(o) === pos(t)).length;
        out.push({ ...t, rank: t.rank + ahead, ...(shared < group.length ? { tieBreak: true as const } : {}) });
      }
    } else {
      out.push(...group);
    }
    i = end;
  }
  return out;
}

/** Ties for the top `places` that the bonus round has not decided yet. */
export function openTies(
  teams: readonly TeamTotal[],
  order: TieOrder | null | undefined,
  places: BonusPlaces,
): TieGroup[] {
  return findTies(rank(teams), places).filter((g) => !isDecided(g.teamIds, g.total, order ?? {}));
}

/** True when a saved order no longer counts, because a total changed after the round. */
export function isTieOrderStale(teams: readonly TeamTotal[], order: TieOrder | null | undefined): boolean {
  const entries = Object.entries(order ?? {});
  if (entries.length === 0) return false;
  const byId = new Map(teams.map((t) => [t.teamId, t.total]));
  return entries.some(([teamId, o]) => {
    if (byId.get(teamId) !== o.total) return true;
    return !isDecided(teams.filter((t) => t.total === o.total).map((t) => t.teamId), o.total, order ?? {});
  });
}

/**
 * Rows of the live race: highest score first. Teams with equal scores keep the order they had,
 * so rows do not jump back and forth.
 */
export function raceOrder(previous: readonly string[], scores: Record<string, BonusScore>): string[] {
  const of = (id: string) => (scores[id] ?? NO_SCORE).score;
  return [...previous].sort((a, b) => of(b) - of(a));
}

/** Rows of the final result: score, then the earlier last right answer. */
export function finalRaceOrder(previous: readonly string[], scores: Record<string, BonusScore>): string[] {
  return [...previous].sort((a, b) => compareBonusScores(scores[a] ?? NO_SCORE, scores[b] ?? NO_SCORE));
}
