import type { Db } from '../db/types';
import {
  effectiveLeaderId,
  leaderPhonePath,
  PHONE_ID_STORAGE_KEY,
  phoneNoteStorageKey,
  type LeaderPhone,
  type PhoneNote,
} from './leadership';
import type { Guest, Team, TeamLeadership } from './types';

export function isRefused(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return (
    code === 'PERMISSION_DENIED' ||
    code === 'permission_denied' ||
    /permission[_ ]denied/i.test(message)
  );
}

let memoryPhoneId: string | null = null;

/** Random id of this phone, kept in localStorage. */
export function getPhoneId(): string {
  try {
    const saved = window.localStorage.getItem(PHONE_ID_STORAGE_KEY);
    if (saved) return saved;
    const id = randomId();
    window.localStorage.setItem(PHONE_ID_STORAGE_KEY, id);
    memoryPhoneId = id;
    return id;
  } catch {
    memoryPhoneId ??= randomId();
    return memoryPhoneId;
  }
}

function randomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const memoryNotes = new Map<string, PhoneNote>();

export function readPhoneNote(eventId: string, teamId: string): PhoneNote | null {
  const key = phoneNoteStorageKey(eventId, teamId);
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const n = JSON.parse(raw) as Partial<PhoneNote>;
      if ((n.state === 'active' || n.state === 'signed-out') && typeof n.guestId === 'string') {
        return { state: n.state, guestId: n.guestId };
      }
    }
  } catch {
    return memoryNotes.get(key) ?? null;
  }
  return memoryNotes.get(key) ?? null;
}

export function writePhoneNote(eventId: string, teamId: string, note: PhoneNote): void {
  const key = phoneNoteStorageKey(eventId, teamId);
  try {
    window.localStorage.setItem(key, JSON.stringify(note));
    memoryNotes.delete(key);
  } catch {
    memoryNotes.set(key, note);
  }
}

/** Marks the leader phone of a team for writes from this page. */
export interface PhoneSession {
  phone: string;
  guestId: string;
  at: number;
}

type TrackedSession = PhoneSession & { active: boolean };
const sessions = new WeakMap<Db, Map<string, TrackedSession>>();

function sessionKey(eventId: string, teamId: string) {
  return eventId + '/' + teamId;
}

export function setPhoneSession(db: Db, eventId: string, teamId: string, session: PhoneSession | null): void {
  let map = sessions.get(db);
  if (!map) {
    map = new Map();
    sessions.set(db, map);
  }
  const key = sessionKey(eventId, teamId);
  if (session) map.set(key, { phone: session.phone, guestId: session.guestId, at: session.at, active: true });
  else {
    const old = map.get(key);
    if (old) old.active = false;
  }
}

export function clearPhoneSession(db: Db, eventId: string, teamId: string): void {
  sessions.get(db)?.delete(sessionKey(eventId, teamId));
}

export function getPhoneSession(db: Db, eventId: string, teamId: string): TrackedSession | null {
  return sessions.get(db)?.get(sessionKey(eventId, teamId)) ?? null;
}

/** Field added to an answer so the database can refuse a late save from an old phone. */
export function phoneTag(db: Db, eventId: string, teamId: string): { leaderPhoneAt?: number } {
  const s = getPhoneSession(db, eventId, teamId);
  return s ? { leaderPhoneAt: s.at } : {};
}

/**
 * True when a transaction may replace the current answer.
 * An old phone may only save over an answer that no newer phone has changed.
 */
export function canReplaceAnswer(current: unknown, tag: { leaderPhoneAt?: number }): boolean {
  if (tag.leaderPhoneAt === undefined || !current || typeof current !== 'object') return true;
  const previous = (current as { leaderPhoneAt?: unknown }).leaderPhoneAt;
  return typeof previous !== 'number' || previous <= tag.leaderPhoneAt;
}

export async function readEffectiveLeader(db: Db, eventId: string, teamId: string): Promise<string | null> {
  const base = 'events/' + eventId;
  const [team, leadership] = await Promise.all([
    db.get<Team>(base + '/teams/' + teamId),
    db.get<TeamLeadership>(base + '/leadership/' + teamId),
  ]);
  const currentId = leadership?.current?.guestId;
  const guest = currentId ? await db.get<Guest>(base + '/guests/' + currentId) : null;
  return effectiveLeaderId(team, leadership, currentId && guest ? { [currentId]: guest } : {}, teamId);
}

/** Time for a new leader phone record: always later than the record it replaces. */
export function nextLeaderPhoneTime(db: Db, current: LeaderPhone | null): number {
  const now = Math.round(db.now());
  return current && typeof current.at === 'number' ? Math.max(now, current.at + 1) : now;
}

/**
 * Makes this phone the leader phone.
 * onlyIfEmpty: used when the team has no record yet, so the first phone gets it.
 */
export async function claimLeaderPhone(
  db: Db,
  eventId: string,
  teamId: string,
  guestId: string,
  onlyIfEmpty: boolean,
): Promise<{ committed: boolean; value: LeaderPhone | null }> {
  const phone = getPhoneId();
  return db.runTransaction<LeaderPhone>(leaderPhonePath(eventId, teamId), (current) => {
    if (onlyIfEmpty && current) return undefined;
    return { phone, guestId, at: nextLeaderPhoneTime(db, current) };
  });
}
