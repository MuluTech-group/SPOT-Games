/** One team that answered correctly. */
export interface CorrectTeam {
  teamId: string;
  /** When the team pressed Submit (shared clock), or null when time ran out first. */
  submittedAt: number | null;
}

export interface SpeedBonus {
  teamId: string;
  /** 1 for the fastest correct team. Teams with exactly the same time share a place. */
  place: number;
  points: number;
}

/**
 * Who gets the speed bonus, fastest first. Pass only the teams that answered
 * correctly: a wrong answer never takes a place. Teams that did not press
 * Submit get nothing.
 *
 * Teams with exactly the same time share the higher bonus, and the places they
 * take are used up: two teams in place 1 both get the first bonus, and the next
 * team is in place 3.
 */
export function speedBonuses(correct: readonly CorrectTeam[], bonus: readonly number[]): SpeedBonus[] {
  const times = correct.filter((t): t is { teamId: string; submittedAt: number } => t.submittedAt !== null);
  return times
    .map((t) => ({ ...t, place: 1 + times.filter((o) => o.submittedAt < t.submittedAt).length }))
    .map(({ teamId, place }) => ({ teamId, place, points: bonus[place - 1] ?? 0 }))
    .filter((t) => t.points > 0)
    .sort((a, b) => a.place - b.place || a.teamId.localeCompare(b.teamId));
}
