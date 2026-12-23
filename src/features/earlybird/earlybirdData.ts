import type { Db } from '../../lib/db/types';
import { EVENT_ID, eventPath } from '../../lib/db/event';
import { addScore, undoScore } from '../../lib/domain/score';
import type { Guest, ScoreEntry, ScoringActivity, ScoringCategory, Team } from '../../lib/domain/types';
import { toArray } from '../auth/settingsStore';

/** settings.earlyBird */
export interface EarlyBirdSettings {
  /** ISO timestamp. Guests checked in strictly before this time are early. */
  cutoffTime: string;
  pointsPerGuest: number;
}

export const GATHERING_CATEGORY_ID = 'gathering';
export const EARLY_ARRIVAL_ACTIVITY_ID = 'early-arrival';
/** Reason prefix marking entries written by the early-bird calculation. */
export const CALC_REASON_PREFIX = 'Early-bird calculation';
/** Reason prefix marking gathering entries added from the /earlybird page. */
export const PAGE_REASON_PREFIX = 'Early-bird page';

export type MapOf<T> = Record<string, T>;
export type ScoreLogMap = Record<string, ScoreEntry>;

export function earlyBirdSettingsPath(eventId: string = EVENT_ID): string {
  return eventPath('settings/earlyBird', eventId);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Default cutoff: 21:00 local time on the event date (Dec 31 for a "nye-YYYY" event id, else today). */
export function defaultCutoffIso(eventId: string = EVENT_ID, now: Date = new Date()): string {
  const m = /nye-(\d{4})/i.exec(eventId);
  const d = m ? new Date(Number(m[1]), 11, 31, 21, 0, 0, 0) : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21, 0, 0, 0);
  return d.toISOString();
}

export function defaultEarlyBirdSettings(eventId: string = EVENT_ID): EarlyBirdSettings {
  return { cutoffTime: defaultCutoffIso(eventId), pointsPerGuest: 1 };
}

/** Normalizes stored early-bird settings, falling back to defaults. */
export function normalizeEarlyBird(raw: Partial<EarlyBirdSettings> | null | undefined, eventId: string = EVENT_ID): EarlyBirdSettings {
  const def = defaultEarlyBirdSettings(eventId);
  const cutoff = typeof raw?.cutoffTime === 'string' && !Number.isNaN(Date.parse(raw.cutoffTime)) ? raw.cutoffTime : def.cutoffTime;
  const ppg = Number(raw?.pointsPerGuest);
  return {
    cutoffTime: cutoff,
    pointsPerGuest: raw?.pointsPerGuest !== undefined && raw?.pointsPerGuest !== null && Number.isFinite(ppg) && ppg >= 0 ? ppg : def.pointsPerGuest,
  };
}

/** ISO timestamp -> value for <input type="datetime-local"> in local time. */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

/** datetime-local value (local time) -> ISO timestamp, or null when invalid. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function saveEarlyBirdSettings(db: Db, settings: EarlyBirdSettings, eventId: string = EVENT_ID): Promise<void> {
  if (Number.isNaN(Date.parse(settings.cutoffTime))) throw new Error('Enter a valid cutoff date and time.');
  if (!Number.isFinite(settings.pointsPerGuest) || settings.pointsPerGuest < 0) {
    throw new Error('Points per guest must be zero or more.');
  }
  await db.set(earlyBirdSettingsPath(eventId), {
    cutoffTime: new Date(settings.cutoffTime).toISOString(),
    pointsPerGuest: settings.pointsPerGuest,
  });
}

export interface PreviewRow {
  teamId: string;
  teamName: string;
  count: number;
  points: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Counts, per team, guests whose checkedInAt is strictly before the cutoff
 * (exactly at the cutoff counts as late). Every team gets a row.
 */
export function computeEarlyBirdPreview(
  teams: MapOf<Team> | null | undefined,
  guests: MapOf<Guest> | null | undefined,
  settings: EarlyBirdSettings,
): PreviewRow[] {
  const cutoff = Date.parse(settings.cutoffTime);
  const counts = new Map<string, number>();
  for (const g of Object.values(guests ?? {})) {
    if (!g || typeof g.checkedInAt !== 'number') continue;
    if (g.checkedInAt < cutoff) counts.set(g.teamId, (counts.get(g.teamId) ?? 0) + 1);
  }
  return Object.entries(teams ?? {})
    .filter(([, t]) => t != null)
    .map(([teamId, t]) => {
      const count = counts.get(teamId) ?? 0;
      return { teamId, teamName: t.name ?? teamId, count, points: round2(count * settings.pointsPerGuest) };
    })
    .sort((a, b) => a.teamName.localeCompare(b.teamName, undefined, { numeric: true }) || a.teamId.localeCompare(b.teamId));
}

function isCalcEntry(e: ScoreEntry | null | undefined): boolean {
  return !!e && e.categoryId === GATHERING_CATEGORY_ID && e.activityId === EARLY_ARRIVAL_ACTIVITY_ID &&
    typeof e.reason === 'string' && e.reason.startsWith(CALC_REASON_PREFIX) && !e.undone && e.undoOf == null;
}

/** Ids of the currently active early-bird calculation entries. */
export function activeCalcEntryIds(log: ScoreLogMap | null | undefined): string[] {
  return Object.entries(log ?? {}).filter(([, e]) => isCalcEntry(e)).map(([id]) => id);
}

export interface ApplyResult {
  preview: PreviewRow[];
  undoneIds: string[];
  writtenIds: string[];
}

/**
 * Applies the early-bird calculation: undoes (never deletes) earlier calculated
 * entries, then writes one Gathering / Early arrival entry per team.
 * The preview is recomputed from the database at confirm time.
 */
export async function applyEarlyBird(db: Db, eventId: string = EVENT_ID): Promise<ApplyResult> {
  const [rawSettings, teams, guests] = await Promise.all([
    db.get<Partial<EarlyBirdSettings>>(earlyBirdSettingsPath(eventId)),
    db.get<MapOf<Team>>(eventPath('teams', eventId)),
    db.get<MapOf<Guest>>(eventPath('guests', eventId)),
  ]);
  const settings = normalizeEarlyBird(rawSettings, eventId);
  const preview = computeEarlyBirdPreview(teams, guests, settings);

  const log = await db.get<ScoreLogMap>(eventPath('scoreLog', eventId));
  const undoneIds: string[] = [];
  for (const id of activeCalcEntryIds(log)) {
    try {
      await undoScore(db, id, { byRole: 'staff', reason: 'Undo: ' + CALC_REASON_PREFIX + ' (recalculated)', eventId });
      undoneIds.push(id);
    } catch (e) {
      // Already undone by another device in the meantime: fine.
      if (!(e instanceof Error && /already been undone/.test(e.message))) throw e;
    }
  }

  const writtenIds: string[] = [];
  const cutoffLabel = new Date(settings.cutoffTime).toLocaleString();
  for (const row of preview) {
    const { id } = await addScore(db, {
      teamId: row.teamId,
      points: row.points,
      categoryId: GATHERING_CATEGORY_ID,
      activityId: EARLY_ARRIVAL_ACTIVITY_ID,
      reason: CALC_REASON_PREFIX + ': ' + row.count + ' guest(s) before ' + cutoffLabel,
      byRole: 'staff',
      eventId,
    });
    writtenIds.push(id);
  }
  return { preview, undoneIds, writtenIds };
}

/** Finds the Gathering category in the scoring settings (by id, then by name). */
export function findGatheringCategory(categories: readonly ScoringCategory[]): ScoringCategory | undefined {
  return categories.find((c) => c.id === GATHERING_CATEGORY_ID) ?? categories.find((c) => c.name.trim().toLowerCase() === 'gathering');
}

/** Gathering activities offered on this page (all Gathering activities except Early arrival, which the calculation owns). */
export function gatheringActivities(categories: readonly ScoringCategory[]): { category: ScoringCategory; activities: ScoringActivity[] } | null {
  const category = findGatheringCategory(categories);
  if (!category) return null;
  return {
    category,
    activities: category.activities.filter((a) => a.id !== EARLY_ARRIVAL_ACTIVITY_ID && a.name.trim().toLowerCase() !== 'early arrival'),
  };
}

export interface GatheringInput {
  teamId: string;
  activityId: string;
  points: number;
  /** Category the UI believes the activity is in; must be Gathering. */
  categoryId?: string;
}

/**
 * Adds gathering activity points. Only activities of the Gathering category are
 * accepted; anything else (e.g. a Games activity) is rejected.
 */
export async function addGatheringPoints(
  db: Db,
  categories: readonly ScoringCategory[],
  input: GatheringInput,
  eventId: string = EVENT_ID,
): Promise<{ id: string; entry: ScoreEntry }> {
  const found = gatheringActivities(categories);
  if (!found) throw new Error('No Gathering category in the scoring settings.');
  if (input.categoryId !== undefined && input.categoryId !== found.category.id) {
    throw new Error('This page can only add points in the Gathering category.');
  }
  const activity = found.activities.find((a) => a.id === input.activityId);
  if (!activity) {
    const elsewhere = categories.some((c) => c.activities.some((a) => a.id === input.activityId));
    throw new Error(
      elsewhere || input.activityId
        ? 'This page can only add Gathering activities.'
        : 'Pick an activity.',
    );
  }
  if (!input.teamId) throw new Error('Pick a team.');
  if (!Number.isFinite(input.points)) throw new Error('Enter the points as a number.');
  return addScore(db, {
    teamId: input.teamId,
    points: input.points,
    categoryId: found.category.id,
    activityId: activity.id,
    reason: PAGE_REASON_PREFIX + ': ' + activity.name,
    byRole: 'staff',
    eventId,
  });
}

/** True when the entry was added from the /earlybird page (gathering activity). */
export function isPageEntry(e: ScoreEntry | null | undefined): boolean {
  return !!e && e.undoOf == null && typeof e.reason === 'string' && e.reason.startsWith(PAGE_REASON_PREFIX + ':');
}

/** Undoes an entry added from this page; refuses entries from other pages. */
export async function undoPageEntry(db: Db, entryId: string, eventId: string = EVENT_ID): Promise<void> {
  const entry = await db.get<ScoreEntry>(eventPath('scoreLog/' + entryId, eventId));
  if (!isPageEntry(entry)) throw new Error('Only entries added from this page can be undone here.');
  await undoScore(db, entryId, { byRole: 'staff', eventId });
}

/** Recent entries added from this page, newest first. */
export function recentPageEntries(log: ScoreLogMap | null | undefined): { id: string; entry: ScoreEntry }[] {
  return Object.entries(log ?? {})
    .filter(([, e]) => isPageEntry(e))
    .map(([id, entry]) => ({ id, entry }))
    .sort((a, b) => b.entry.at - a.entry.at || b.id.localeCompare(a.id));
}

export { toArray };
