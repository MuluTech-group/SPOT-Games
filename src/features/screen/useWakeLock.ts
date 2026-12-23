import { useEffect } from 'react';

interface WakeLockLike {
  release(): Promise<void>;
}

interface WakeLockNavigator {
  wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> };
}

/**
 * Keeps the display awake while the big screen is open (Screen Wake Lock API).
 * Does nothing when the API is not supported or the request fails, and asks
 * again when the page becomes visible.
 */
export function useDisplayWakeLock(active: boolean): void {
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
      held?.release().catch(() => undefined);
    };
  }, [active]);
}

