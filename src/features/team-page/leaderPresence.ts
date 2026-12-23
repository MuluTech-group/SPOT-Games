import { useEffect } from 'react';
import type { Db } from '../../lib/db/types';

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

/** While the leader page is open, writes presence now and then about every 30 seconds. */
export function useLeaderPresence(db: Db, eventId: string, teamId: string | null): void {
  useEffect(() => {
    if (!teamId) return;
    void writePresence(db, eventId, teamId);
    const timer = window.setInterval(() => void writePresence(db, eventId, teamId), PRESENCE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [db, eventId, teamId]);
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
