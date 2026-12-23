import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Db } from '../../lib/db/types';

export interface SubscribedValue<T> {
  value: T | null;
  /** True once the first value for this path has arrived. */
  loaded: boolean;
}

/** Subscribes to a db path and returns its latest value (live updates). */
export function useDbValue<T>(db: Db, path: string): SubscribedValue<T> {
  const [state, setState] = useState<SubscribedValue<T> & { path: string }>({
    value: null,
    loaded: false,
    path,
  });

  useEffect(() => {
    return db.subscribe<T>(path, (value) => setState({ value, loaded: true, path }));
  }, [db, path]);

  // Ignore a value that belongs to a previous path.
  if (state.path !== path) return { value: null, loaded: false };
  return { value: state.value, loaded: state.loaded };
}

/** True when the backend connection and the browser are both online. */
export function useOnline(db: Db): boolean {
  const [backendOnline, setBackendOnline] = useState(true);
  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );

  useEffect(() => db.subscribeConnection(setBackendOnline), [db]);

  useEffect(() => {
    const goOnline = () => setBrowserOnline(true);
    const goOffline = () => setBrowserOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  return backendOnline && browserOnline;
}

/** True when the user asked for reduced motion. */
export function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return reduced;
}

const MOVE_MS = 600;

/**
 * FLIP animation: when the elements marked data-flip-key change position
 * (e.g. ranks re-order), they slide from their old spot to the new one.
 * Does nothing when disabled (reduced motion) or when layout cannot be measured.
 */
export function useFlipReorder(
  containerRef: { current: HTMLElement | null },
  orderKey: string,
  enabled: boolean,
): void {
  const previous = useRef<Map<string, { left: number; top: number }> | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const items = Array.from(container.querySelectorAll<HTMLElement>('[data-flip-key]'));
    const next = new Map<string, { left: number; top: number }>();
    for (const el of items) {
      const rect = el.getBoundingClientRect();
      next.set(el.dataset.flipKey ?? '', { left: rect.left, top: rect.top });
    }
    const before = previous.current;
    previous.current = next;
    if (!enabled || !before) return;

    for (const el of items) {
      const key = el.dataset.flipKey ?? '';
      const oldPos = before.get(key);
      const newPos = next.get(key);
      if (!oldPos || !newPos || typeof el.animate !== 'function') continue;
      const dx = oldPos.left - newPos.left;
      const dy = oldPos.top - newPos.top;
      if (dx === 0 && dy === 0) continue;
      el.animate(
        [{ transform: 'translate(' + dx + 'px, ' + dy + 'px)' }, { transform: 'translate(0, 0)' }],
        { duration: MOVE_MS, easing: 'ease-in-out' },
      );
    }
  }, [containerRef, orderKey, enabled]);
}
