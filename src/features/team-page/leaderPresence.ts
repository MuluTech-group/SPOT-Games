import { useEffect } from 'react';
import type { Db } from '../../lib/db/types';
import type { LeaderPhone } from '../../lib/domain/leadership';
import { getPhoneSession } from '../../lib/domain/leaderPhone';


/** How often the leader page writes its presence time. */
export const PRESENCE_INTERVAL_MS = 30_000;

/** A leader page counts as connected when it was seen within this time. */
export const PRESENCE_CONNECTED_MS = 90_000;

/** Path of a team's leader-page presence: /events/{eventId}/presence/{teamId}. */
export function presencePath(eventId: string, teamId: string): string {
  return 'events/' + eventId + '/presence/' + teamId;
}

/**
 * Writes the current shared-clock time as this team's presence.
 * Never throws and never rejects: a missing or failed write is ignored.
 */
export function writePresence(db: Db, eventId: string, teamId: string): Promise<void> {
  try {
    return Promise.resolve(db.set(presencePath(eventId, teamId), db.now())).then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return Promise.resolve();
  }
}

/** Writes presence only while this phone is still the leader phone, naming that phone. */
export function writePhonePresence(db: Db, eventId: string, teamId: string, record: LeaderPhone): Promise<void> {
  const current = getPhoneSession(db, eventId, teamId);
  if (!current || !current.active || current.phone !== record.phone || current.at !== record.at) {
    return Promise.resolve();
  }
  try {
    return Promise.resolve(
      db.set(presencePath(eventId, teamId), {
        at: db.now(),
        phone: record.phone,
        leaderPhoneAt: record.at,
      }),
    ).then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return Promise.resolve();
  }
}

/** While the leader page is open, writes presence now and then about every 30 seconds. */
export function useLeaderPresence(
  db: Db,
  eventId: string,
  teamId: string | null,
  record: LeaderPhone | null = null,
): void {
  const phone = record?.phone ?? null;
  const guestId = record?.guestId ?? null;
  const at = record?.at ?? null;
  useEffect(() => {
    if (!teamId) return;
    const write = () =>
      phone !== null && guestId !== null && at !== null
        ? writePhonePresence(db, eventId, teamId, { phone, guestId, at })
        : writePresence(db, eventId, teamId);
    void write();
    const timer = window.setInterval(() => void write(), PRESENCE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [db, eventId, teamId, phone, guestId, at]);
}

/** True when check-in should show the current leader phone as connected. */
export function isCurrentLeaderPhoneConnected(
  presence: unknown,
  record: LeaderPhone | null | undefined,
  leaderId: string | null,
  now: number,
): boolean {
  if (!record) {
    // Before the new rules are published, or for an older page: the presence of the team as before.
    return typeof presence === 'number' && presence > 0 && now - presence <= PRESENCE_CONNECTED_MS;
  }
  if (!leaderId || record.guestId !== leaderId || !presence || typeof presence !== 'object') return false;
  const p = presence as { at?: unknown; phone?: unknown; leaderPhoneAt?: unknown };
  return (
    p.phone === record.phone &&
    p.leaderPhoneAt === record.at &&
    typeof p.at === 'number' &&
    now - p.at <= PRESENCE_CONNECTED_MS
  );
}

interface WakeLockLike {
  release(): Promise<void>;
}

interface WakeLockNavigator {
  wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> };
}

/**
 * Keeps the screen awake while `active` is true (Screen Wake Lock API).
 * Does nothing when the API is not supported or the request fails, and asks
 * again when the page becomes visible.
 */
export function useScreenWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const nav = typeof navigator === 'undefined' ? undefined : (navigator as unknown as WakeLockNavigator);
    if (!nav || !nav.wakeLock || typeof nav.wakeLock.request !== 'function') return;
    const wakeLock = nav.wakeLock;

    let cancelled = false;
    let lock: WakeLockLike | null = null;
    let pending = false;

    const request = () => {
      if (cancelled || pending || lock) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      pending = true;
      try {
        wakeLock.request('screen').then(
          (sentinel) => {
            pending = false;
            if (cancelled) {
              sentinel.release().catch(() => undefined);
              return;
            }
            lock = sentinel;
          },
          () => {
            pending = false;
          },
        );
      } catch {
        pending = false;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        // The browser releases the lock when the page is hidden; ask again.
        lock = null;
        request();
      }
    };

    request();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      const held = lock;
      lock = null;
      if (held) held.release().catch(() => undefined);
    };
  }, [active]);
}

/** True when the host hid the scores on the board (display.boardHidden). */
export function isBoardHidden(display: unknown): boolean {
  if (!display || typeof display !== 'object') return false;
  const v = (display as Record<string, unknown>).boardHidden;
  return v === true || v === 'true' || v === 1 || v === '1';
}
