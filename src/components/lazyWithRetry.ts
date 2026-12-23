import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export const CHUNK_RELOAD_KEY = 'spot-games:chunk-reloaded';

export interface LazyRetryOptions {
  reload?: () => void;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  key?: string;
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * React.lazy wrapper for on-demand pages.
 * If a page file fails to load (for example, after a new deploy replaces old hashed chunks),
 * it reloads the page once. If it still fails after reloading once, it rethrows so
 * ErrorBoundary shows "Something went wrong" with a Reload button.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
  options: LazyRetryOptions = {},
): LazyExoticComponent<T> {
  const key = options.key ?? CHUNK_RELOAD_KEY;
  const reload = options.reload ?? (() => window.location.reload());

  return lazy(async () => {
    const storage = options.storage !== undefined ? options.storage : defaultStorage();
    try {
      const mod = await loader();
      try {
        storage?.removeItem(key);
      } catch {
        // Ignore storage errors (private mode or quota).
      }
      return mod;
    } catch (error) {
      let alreadyReloaded: boolean;
      try {
        alreadyReloaded = storage?.getItem(key) === '1';
      } catch {
        alreadyReloaded = false;
      }

      if (!alreadyReloaded && storage) {
        try {
          storage.setItem(key, '1');
        } catch {
          // Cannot persist reload guard; avoid an infinite reload loop.
          throw error;
        }
        reload();
        // Keep Suspense pending while the browser reloads.
        return new Promise<never>(() => {});
      }

      try {
        storage?.removeItem(key);
      } catch {
        // Ignore storage errors.
      }
      throw error;
    }
  });
}
