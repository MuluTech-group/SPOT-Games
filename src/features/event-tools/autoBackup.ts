import type { Db } from '../../lib/db/types';
import { backupFileName, backupText, createBackup } from './backup';

/** Time between automatic backups while the host page is open. */
export const AUTO_BACKUP_INTERVAL_MS = 5 * 60 * 1000;
/** How many automatic copies are kept. */
export const AUTO_BACKUP_KEEP = 6;

export interface AutoBackupCopy {
  at: number;
  fileName: string;
  text: string;
}

interface StoredState {
  enabled: boolean;
  copies: AutoBackupCopy[];
}

/** The small part of Storage that automatic backups use. */
export interface BackupStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function autoBackupKey(eventId: string): string {
  return 'spot-games:auto-backup:' + eventId;
}

/** Browser storage, or null when it is not available. Never throws. */
export function browserStorage(): BackupStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readState(storage: BackupStorage | null, eventId: string): StoredState {
  const empty: StoredState = { enabled: false, copies: [] };
  if (!storage) return empty;
  try {
    const raw = storage.getItem(autoBackupKey(eventId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<StoredState> | null;
    if (!parsed || typeof parsed !== 'object') return empty;
    const copies = Array.isArray(parsed.copies)
      ? parsed.copies.filter(
          (c): c is AutoBackupCopy =>
            !!c && typeof c === 'object' && typeof c.at === 'number' && typeof c.text === 'string',
        )
      : [];
    return { enabled: parsed.enabled === true, copies: copies.slice(-AUTO_BACKUP_KEEP) };
  } catch {
    return empty;
  }
}

/**
 * Saves the state. When storage is full, drops the oldest copy and tries again.
 * Never throws; returns the copies that are stored afterwards.
 */
function writeState(storage: BackupStorage | null, eventId: string, state: StoredState): AutoBackupCopy[] {
  if (!storage) return state.copies;
  const key = autoBackupKey(eventId);
  let copies = state.copies.slice(-AUTO_BACKUP_KEEP);
  for (;;) {
    try {
      storage.setItem(key, JSON.stringify({ enabled: state.enabled, copies }));
      return copies;
    } catch {
      if (copies.length === 0) {
        try {
          storage.removeItem(key);
        } catch {
          // Storage unavailable: nothing to do.
        }
        return [];
      }
      copies = copies.slice(1);
    }
  }
}

/** Automatic backup is off by default. */
export function isAutoBackupOn(storage: BackupStorage | null, eventId: string): boolean {
  return readState(storage, eventId).enabled;
}

export function setAutoBackupOn(storage: BackupStorage | null, eventId: string, enabled: boolean): void {
  const state = readState(storage, eventId);
  writeState(storage, eventId, { ...state, enabled });
}

/** Stored copies, oldest first. */
export function readAutoBackups(storage: BackupStorage | null, eventId: string): AutoBackupCopy[] {
  return readState(storage, eventId).copies;
}

/** Takes one automatic copy and keeps the last 6. Never throws. */
export async function takeAutoBackup(
  db: Db,
  eventId: string,
  storage: BackupStorage | null,
  now: number = db.now(),
): Promise<AutoBackupCopy[]> {
  try {
    const backup = await createBackup(db, eventId, now);
    const copy: AutoBackupCopy = {
      at: backup.createdAt,
      fileName: backupFileName(backup.eventName, backup.createdAt),
      text: backupText(backup),
    };
    const state = readState(storage, eventId);
    return writeState(storage, eventId, { ...state, copies: [...state.copies, copy] });
  } catch {
    return readAutoBackups(storage, eventId);
  }
}

/** "9:42 PM" */
export function formatBackupTime(at: number): string {
  const d = new Date(at);
  let h = d.getHours();
  const suffix = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return h + ':' + String(d.getMinutes()).padStart(2, '0') + ' ' + suffix;
}
