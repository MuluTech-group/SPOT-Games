import type { Db } from '../../lib/db/types';
import { checkStoredBonus, checkStoredEmoji, checkStoredFeud, checkStoredVerses } from '../questions/questionLimits';
import { countsOf, eventRoot, startFresh, type ArchiveCounts } from './eventToolsData';

/** Marker that identifies a SPOT Games backup file. */
export const BACKUP_FORMAT = 'spot-games-backup';
export const BACKUP_VERSION = 1;

/** Top-level parts of the live event that are never part of a backup. */
export const BACKUP_EXCLUDED_KEYS = ['archives', 'presence'] as const;

/** Keys that hold the PIN hash or sign-in data. Removed from every backup, and never written by restore. */
const SECRET_KEY = /(pin_?hash|password|passwd|token|credential|secret|sign_?in|auth)/i;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: number;
  eventName: string;
  /** Everything under the live event except archives and presence, without the PIN hash or sign-in data. */
  data: Record<string, unknown>;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Deep copy without the PIN hash or any sign-in data. */
export function stripSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripSecrets(v)) as unknown as T;
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEY.test(k)) continue;
    out[k] = stripSecrets(v);
  }
  return out as T;
}

/** Builds the backup of an event snapshot (the value at /events/{eventId}). */
export function buildBackup(
  event: Record<string, unknown> | null | undefined,
  createdAt: number,
): BackupFile {
  const source = event ?? {};
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(source)) {
    if ((BACKUP_EXCLUDED_KEYS as readonly string[]).includes(k)) continue;
    if (v === undefined || v === null) continue;
    data[k] = stripSecrets(v);
  }
  const settings = source.settings as { name?: unknown } | undefined;
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt,
    eventName: typeof settings?.name === 'string' ? settings.name : '',
    data,
  };
}

/** Reads the live event and builds its backup. */
export async function createBackup(db: Db, eventId: string, now: number = db.now()): Promise<BackupFile> {
  const event = await db.get<Record<string, unknown>>(eventRoot(eventId));
  return buildBackup(event, now);
}

export function backupText(backup: BackupFile): string {
  return JSON.stringify(backup, null, 2);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** File name: event name, date and time, e.g. "SPOT Games 2026-12-31 21-42.json". */
export function backupFileName(eventName: string, createdAt: number): string {
  const d = new Date(createdAt);
  const safeName =
    eventName
      .replace(/[\\/:*?"<>|]+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'SPOT Games';
  const date = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const time = pad(d.getHours()) + '-' + pad(d.getMinutes());
  return safeName + ' ' + date + ' ' + time + '.json';
}

/** Starts a browser download of a text file. */
export function downloadJsonFile(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type ParsedBackup = { ok: true; backup: BackupFile } | { ok: false; error: string };

const NOT_A_BACKUP = 'This is not a SPOT Games backup. Nothing was changed.';
const DAMAGED = 'This backup file is damaged. Nothing was changed.';

function looksDamaged(data: Record<string, unknown>): boolean {
  for (const key of ['teams', 'guests', 'scoreLog', 'settings', 'games', 'submissions', 'content', 'leadership', 'leaderPhones']) {
    const v = data[key];
    if (v !== undefined && v !== null && !isObject(v)) return true;
  }
  if (data.settings !== undefined && data.settings !== null) {
    const name = (data.settings as Record<string, unknown>).name;
    if (name !== undefined && typeof name !== 'string') return true;
  }
  for (const key of ['teams', 'guests', 'scoreLog']) {
    const v = data[key];
    if (isObject(v) && Object.values(v).some((r) => !isObject(r))) return true;
  }
  return false;
}

/** Checks that text from a file is a SPOT Games backup. Never throws. */
export function parseBackup(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: DAMAGED };
  }
  if (!isObject(raw) || raw.format !== BACKUP_FORMAT) return { ok: false, error: NOT_A_BACKUP };
  if (raw.version !== BACKUP_VERSION) {
    return { ok: false, error: 'This backup was made by a different version of SPOT Games. Nothing was changed.' };
  }
  if (!isObject(raw.data) || typeof raw.createdAt !== 'number' || looksDamaged(raw.data)) {
    return { ok: false, error: DAMAGED };
  }
  // Questions in the backup follow the same rules as the question editor (T51, #120).
  const content = raw.data.content;
  const questionErrors = isObject(content)
    ? [
        ...checkStoredEmoji(content.emoji),
        ...checkStoredFeud(content.feud),
        ...checkStoredVerses(content.verse),
        ...checkStoredBonus((content.bonus as { questions?: unknown } | undefined)?.questions),
      ]
    : [];
  if (questionErrors.length > 0) {
    return {
      ok: false,
      error:
        'This backup has questions the question editor would not accept, so it was refused. Nothing was changed. ' +
        questionErrors.join(' '),
    };
  }
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw.data)) {
    if ((BACKUP_EXCLUDED_KEYS as readonly string[]).includes(k)) continue;
    data[k] = stripSecrets(v);
  }
  return {
    ok: true,
    backup: {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: raw.createdAt,
      eventName: typeof raw.eventName === 'string' ? raw.eventName : '',
      data,
    },
  };
}

export function backupCounts(backup: BackupFile): ArchiveCounts {
  return countsOf(backup.data);
}

export interface RestoreResult {
  archiveEventId: string;
  counts: ArchiveCounts;
}

/**
 * Restores a checked backup. The current event is archived first with startFresh (#47).
 * Then the backup replaces everything under the live event except archives and presence.
 * The current PIN hash and sign-in data are kept. If the write fails, the event from just
 * before the restore is put back.
 */
export async function restoreBackup(
  db: Db,
  eventId: string,
  backup: BackupFile,
  now: number = db.now(),
): Promise<RestoreResult> {
  // Check again, so a caller can never restore something that is not a backup.
  const checked = parseBackup(backupText(backup));
  if (!checked.ok) throw new Error(checked.error);
  const data = checked.backup.data;

  const before = (await db.get<Record<string, unknown>>(eventRoot(eventId))) ?? {};
  const archived = await startFresh(db, eventId, now);
  const current = (await db.get<Record<string, unknown>>(eventRoot(eventId))) ?? {};

  const updates: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(current), ...Object.keys(data)]);
  for (const key of keys) {
    if ((BACKUP_EXCLUDED_KEYS as readonly string[]).includes(key)) continue;
    updates[eventId + '/' + key] = key in data ? data[key] : null;
  }
  // Keep the current PIN hash (and any sign-in data) exactly as it is now.
  const currentSettings = isObject(current.settings) ? current.settings : {};
  if (isObject(data.settings) || isObject(current.settings)) {
    const settings: Record<string, unknown> = isObject(data.settings) ? { ...data.settings } : {};
    for (const [k, v] of Object.entries(currentSettings)) {
      if (SECRET_KEY.test(k)) settings[k] = v;
    }
    updates[eventId + '/settings'] = settings;
  }

  try {
    await db.update('events', updates);
  } catch (e) {
    // Put back what was there just before the restore (the archive stays).
    try {
      const rollback: Record<string, unknown> = {};
      const all = new Set([...Object.keys(before), ...keys]);
      for (const key of all) {
        if (key === 'archives') continue;
        rollback[eventId + '/' + key] = key in before ? before[key] : null;
      }
      await db.update('events', rollback);
    } catch {
      // The archive made above still holds the event.
    }
    throw e;
  }
  return { archiveEventId: archived.archiveEventId, counts: backupCounts(checked.backup) };
}
