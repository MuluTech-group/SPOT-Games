/**
 * Points that depend on the order of teams: the speed bonus and early arrival.
 * Both are editable settings; a missing or broken value falls back to the default.
 */

/** settings.speedBonus: extra points for the first, second and third correct team. */
export const DEFAULT_SPEED_BONUS: readonly number[] = [3, 2, 1];

/** settings.earlyArrival: points by the place in which a team got its first member. */
export interface EarlyArrivalPoints {
  /** The first `firstTeams` teams get `firstPoints`. */
  firstTeams: number;
  firstPoints: number;
  /** The next `nextTeams` teams get `nextPoints`. */
  nextTeams: number;
  nextPoints: number;
  /** Every later team. */
  restPoints: number;
}

export const DEFAULT_EARLY_ARRIVAL: Readonly<EarlyArrivalPoints> = {
  firstTeams: 10,
  firstPoints: 5,
  nextTeams: 5,
  nextPoints: 3,
  restPoints: 1,
};

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Reads settings.speedBonus (an array, or the object Firebase may turn it into). */
export function readSpeedBonus(raw: unknown): number[] {
  const list = (raw && typeof raw === 'object' ? raw : {}) as Record<number, unknown>;
  return DEFAULT_SPEED_BONUS.map((points, i) => numberOr(list[i], points));
}

/** Reads settings.earlyArrival. */
export function readEarlyArrival(raw: unknown): EarlyArrivalPoints {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof EarlyArrivalPoints, unknown>>;
  return {
    firstTeams: numberOr(r.firstTeams, DEFAULT_EARLY_ARRIVAL.firstTeams),
    firstPoints: numberOr(r.firstPoints, DEFAULT_EARLY_ARRIVAL.firstPoints),
    nextTeams: numberOr(r.nextTeams, DEFAULT_EARLY_ARRIVAL.nextTeams),
    nextPoints: numberOr(r.nextPoints, DEFAULT_EARLY_ARRIVAL.nextPoints),
    restPoints: numberOr(r.restPoints, DEFAULT_EARLY_ARRIVAL.restPoints),
  };
}

/** Early arrival points for a place (1 is the first team that got a member). */
export function earlyArrivalPointsFor(place: number, points: EarlyArrivalPoints): number {
  if (place <= points.firstTeams) return points.firstPoints;
  if (place <= points.firstTeams + points.nextTeams) return points.nextPoints;
  return points.restPoints;
}
