import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { defaultSettings } from '../../lib/domain/seed';
import type { ScoringSettings, TimerSettings } from '../../lib/domain/types';
import {
  DEFAULT_EARLY_ARRIVAL,
  DEFAULT_SPEED_BONUS,
  readEarlyArrival,
  readSpeedBonus,
  type EarlyArrivalPoints,
} from '../../lib/domain/bonusPoints';
import { DEFAULT_BONUS_POINTS } from '../../lib/domain/bonusRound';
import { readBonusPoints } from '../bonus-host/bonusData';
import { DEFAULT_FEUD_RANK_POINTS, readRankPoints } from '../family-feud-host/feudData';
import { normalizeScoring, normalizeTimers } from './scoringData';

/** Everything the "Load the new default points and timers" button replaces. */
export interface PointSettings {
  scoring?: Partial<ScoringSettings> | null;
  timers?: Partial<TimerSettings> | null;
  feudRankPoints?: unknown;
  speedBonus?: unknown;
  earlyArrival?: unknown;
  bonusPoints?: unknown;
}

const EARLY_LABELS: Record<keyof EarlyArrivalPoints, string> = {
  firstTeams: 'Early arrival, teams in the first group',
  firstPoints: 'Early arrival, points for the first group',
  nextTeams: 'Early arrival, teams in the next group',
  nextPoints: 'Early arrival, points for the next group',
  restPoints: 'Early arrival, points for the other teams',
};

/** Name -> value of every point and timer, so two sets can be compared. */
function flatten(settings: PointSettings): Map<string, string> {
  const out = new Map<string, string>();
  for (const category of normalizeScoring(settings.scoring).categories) {
    for (const a of category.activities) out.set(a.name, a.points + ' points');
  }
  for (const t of normalizeTimers(settings.timers).timers) out.set('Timer ' + t.name, t.seconds + ' seconds');
  readRankPoints(settings.feudRankPoints).forEach((p, i) => out.set('Family Feud rank ' + (i + 1), p + ' points'));
  readSpeedBonus(settings.speedBonus).forEach((p, i) => out.set('Speed bonus place ' + (i + 1), p + ' points'));
  const early = readEarlyArrival(settings.earlyArrival);
  for (const key of Object.keys(EARLY_LABELS) as (keyof EarlyArrivalPoints)[]) out.set(EARLY_LABELS[key], String(early[key]));
  const bonus = readBonusPoints(settings.bonusPoints);
  out.set('Bonus round, right answer', bonus.right + ' points');
  out.set('Bonus round, wrong answer', bonus.wrong + ' points off');
  return out;
}

export function defaultPointSettings(): Required<PointSettings> {
  const { scoring, timers } = defaultSettings();
  return {
    scoring,
    timers,
    feudRankPoints: [...DEFAULT_FEUD_RANK_POINTS],
    speedBonus: [...DEFAULT_SPEED_BONUS],
    earlyArrival: { ...DEFAULT_EARLY_ARRIVAL },
    bonusPoints: { ...DEFAULT_BONUS_POINTS },
  };
}

/** One line per value that loading the defaults would change, add or remove. */
export function defaultChanges(current: PointSettings | null | undefined): string[] {
  const before = flatten(current ?? {});
  const after = flatten(defaultPointSettings());
  const lines: string[] = [];
  for (const [name, value] of after) {
    const old = before.get(name);
    if (old === undefined) lines.push(name + ': new, ' + value);
    else if (old !== value) lines.push(name + ': ' + old + ' becomes ' + value);
  }
  for (const [name, value] of before) if (!after.has(name)) lines.push(name + ': removed (' + value + ')');
  return lines;
}

/**
 * One line per part that is not saved at all. The games then play with the defaults, so
 * defaultChanges finds no difference, but /host/ready still reports the part as missing.
 */
export function missingDefaults(current: PointSettings | null | undefined): string[] {
  const lines: string[] = [];
  if (current?.scoring?.categories == null) lines.push('Points: not saved yet, the defaults will be saved');
  if (current?.timers?.timers == null) lines.push('Timers: not saved yet, the defaults will be saved');
  return lines;
}

/** Replaces points and timers only. PIN, colors, name and team size are not written. */
export async function loadDefaultPoints(db: Db, eventId: string): Promise<void> {
  await db.update(eventPath('settings', eventId), { ...defaultPointSettings() });
}
