import { resetNightPlanStatuses } from '../host/nightPlanData';
import type { Db } from '../../lib/db/types';

/** Parts of the event that Start fresh archives and then clears. */
export const ARCHIVE_KEYS = [
  'teams',
  'guests',
  'scoreLog',
  'games',
  'presence',
  'removedGuests',
  'removedTeams',
  'display',
  'submissions',
  'leadership',
  'leaderPhones',
  'nicknames',
  'nicknameBlocks',
  'nicknameIndex',
  'earlyArrival',
] as const;

/**
 * Parts of the event that Start fresh keeps. Every top-level key of an event is on this list or on
 * ARCHIVE_KEYS (a test checks it), so a new key can not be forgotten (#218).
 */
export const KEPT_KEYS = ['settings', 'content', 'wordLists', 'archives'] as const;

export interface ArchiveCounts {
  teams: number;
  guests: number;
  scoreEntries: number;
}

/** /events/{eventId}/archives/{archiveId} */
export interface ArchiveIndexEntry {
  /** Event id of the archive, e.g. nye-2026-archive-1798761600000. */
  archiveEventId: string;
  archivedAt: number;
  eventName: string;
  counts: ArchiveCounts;
}

export const eventRoot = (eventId: string) => 'events/' + eventId;
export const archivesIndexPath = (eventId: string) => 'events/' + eventId + '/archives';
export const eventNamePath = (eventId: string) => 'events/' + eventId + '/settings/name';

export function archiveEventId(eventId: string, timestamp: number): string {
  return eventId + '-archive-' + timestamp;
}

function countKeys(value: unknown): number {
  return value && typeof value === 'object' ? Object.keys(value as object).length : 0;
}

export function countsOf(event: Record<string, unknown> | null | undefined): ArchiveCounts {
  return {
    teams: countKeys(event?.teams),
    guests: countKeys(event?.guests),
    scoreEntries: countKeys(event?.scoreLog),
  };
}

/** Saves the event name shown on the board. */
export async function saveEventName(db: Db, eventId: string, name: string): Promise<void> {
  const clean = name.trim();
  if (!clean) throw new Error('Enter an event name.');
  await db.set(eventNamePath(eventId), clean);
}

export interface ResetResult {
  archiveEventId: string;
  counts: ArchiveCounts;
}

/**
 * Start fresh: copies the archived parts of the event to a new archive event and
 * clears them from the live event, in ONE multi-path update, so either everything
 * happens or nothing does. settings, wordLists, the archives index and content (the questions) stay,
 * except the played bonus rounds and the frozen winners inside content.
 */
export async function startFresh(db: Db, eventId: string, now: number = db.now()): Promise<ResetResult> {
  const event = (await db.get<Record<string, unknown>>(eventRoot(eventId))) ?? {};
  let timestamp = now;
  // Never overwrite an earlier archive.
  while ((await db.get('events/' + archiveEventId(eventId, timestamp))) !== null) timestamp += 1;
  const archiveId = archiveEventId(eventId, timestamp);
  const counts = countsOf(event);
  const settings = event.settings as { name?: unknown; nightPlan?: unknown } | undefined;

  const updates: Record<string, unknown> = {};
  for (const key of ARCHIVE_KEYS) {
    const value = event[key];
    if (value !== undefined && value !== null) updates[archiveId + '/' + key] = value;
    updates[eventId + '/' + key] = null;
  }
  // The bonus questions stay. The rounds played with them (answers and tied places) belong to the old event (#208).
  const content = event.content as { bonus?: { rounds?: unknown }; winners?: unknown } | undefined;
  const rounds = content?.bonus?.rounds;
  if (rounds !== undefined && rounds !== null) {
    updates[archiveId + '/content/bonus/rounds'] = rounds;
    updates[eventId + '/content/bonus/rounds'] = null;
  }
  // The frozen final results belong to the old event too (#218).
  if (content?.winners !== undefined && content.winners !== null) {
    updates[archiveId + '/content/winners'] = content.winners;
    updates[eventId + '/content/winners'] = null;
  }
  updates[archiveId + '/archivedAt'] = timestamp;
  if (settings !== undefined) updates[archiveId + '/settings'] = settings;
  if (settings?.nightPlan !== undefined && settings?.nightPlan !== null) {
    updates[eventId + '/settings/nightPlan'] = resetNightPlanStatuses(settings.nightPlan);
  }
  const entry: ArchiveIndexEntry = {
    archiveEventId: archiveId,
    archivedAt: timestamp,
    eventName: typeof settings?.name === 'string' ? settings.name : '',
    counts,
  };
  updates[eventId + '/archives/' + timestamp] = entry;
  await db.update('events', updates);
  return { archiveEventId: archiveId, counts };
}

/** Archives from the index, newest first. */
export function readArchiveIndex(raw: unknown): (ArchiveIndexEntry & { id: string })[] {
  if (!raw || typeof raw !== 'object') return [];
  return Object.entries(raw as Record<string, ArchiveIndexEntry>)
    .filter(([, e]) => e && typeof e === 'object')
    .map(([id, e]) => ({ ...e, id }))
    .sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
}

/** Reads one archive event for download. */
export async function readArchive(db: Db, archiveId: string): Promise<unknown> {
  return (await db.get('events/' + archiveId)) ?? {};
}
