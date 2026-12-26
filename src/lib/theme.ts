import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { eventPath } from './db/event';
import type { Db } from './db/types';

/** Light or dark look across the app (T75, #189). */
export type Theme = 'light' | 'dark';

/** localStorage key for the device's chosen theme on staff pages and team phones. */
export const THEME_STORAGE_KEY = 'spot-theme';

/** True for big-screen projector routes: /screen, /board, /winners and any page with ?view=screen. */
export function isBigScreenRoute(pathname: string, search = ''): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/screen' || path === '/board' || path === '/winners') return true;
  return new URLSearchParams(search).get('view') === 'screen';
}

/** Reads display/theme. Anything missing or unknown means light. */
export function normalizeBigScreenTheme(raw: unknown): Theme {
  return raw === 'dark' ? 'dark' : 'light';
}

/** Reads the saved theme choice from localStorage, or null if none or storage is blocked. */
export function readStoredTheme(): Theme | null {
  try {
    const v = window.localStorage.getItem(THEME_STORAGE_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

/** Saves the theme choice in localStorage; silently ignores blocked storage. */
export function writeStoredTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage may be blocked in private browsing; keep working in memory.
  }
}

/** Current device color-scheme preference, falling back to light when unavailable. */
export function deviceTheme(): Theme {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
  } catch {
    // Ignore matchMedia errors in restricted environments.
  }
  return 'light';
}

// In-memory choice used when localStorage is blocked, and to sync subscribers on the page.
let memoryChoice: Theme | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

/** Clears the in-memory theme choice (for unit tests). */
export function resetThemeMemoryForTests(): void {
  memoryChoice = null;
}

/** Resolves the personal theme (staff pages & team phones): saved choice > device preference. */
export function resolvePersonalTheme(): Theme {
  return readStoredTheme() ?? memoryChoice ?? deviceTheme();
}

/** Applies the theme to <html data-theme> and updates <meta name="theme-color">. */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    const fromCss =
      typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(root).getPropertyValue('--bg').trim()
        : '';
    const next = fromCss || meta.dataset[theme] || '';
    if (next) meta.setAttribute('content', next);
  }
}

/** Saves and applies the user's personal theme choice. */
export function setPersonalTheme(theme: Theme): void {
  memoryChoice = theme;
  writeStoredTheme(theme);
  applyTheme(theme);
  notify();
}

/**
 * Tracks and applies the personal theme on staff pages and team phones.
 * Follows prefers-color-scheme until the user picks a theme, and reacts to device changes.
 */
export function usePersonalTheme(active: boolean): [Theme, (next: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => resolvePersonalTheme());

  useEffect(() => {
    if (!active) return;
    const sync = () => {
      const next = resolvePersonalTheme();
      setThemeState(next);
      applyTheme(next);
    };
    sync();

    listeners.add(sync);

    let mql: MediaQueryList | null = null;
    try {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        mql = window.matchMedia('(prefers-color-scheme: dark)');
      }
    } catch {
      mql = null;
    }

    const onMediaChange = () => {
      if (readStoredTheme() === null && memoryChoice === null) {
        sync();
      }
    };
    if (mql) {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onMediaChange);
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(onMediaChange);
      }
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === THEME_STORAGE_KEY) {
        memoryChoice = readStoredTheme();
        sync();
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      listeners.delete(sync);
      if (mql) {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', onMediaChange);
        } else if (typeof mql.removeListener === 'function') {
          mql.removeListener(onMediaChange);
        }
      }
      window.removeEventListener('storage', onStorage);
    };
  }, [active]);

  const setTheme = useCallback((next: Theme) => {
    setPersonalTheme(next);
  }, []);

  return [theme, setTheme];
}

/**
 * Tracks and applies the big-screen theme from display/theme.
 * Never follows the device preference; defaults to light unless display/theme is "dark".
 */
export function useBigScreenTheme(
  db: Pick<Db, 'subscribe'>,
  eventId: string,
  active: boolean,
): Theme {
  const [theme, setTheme] = useState<Theme>('light');

  useEffect(() => {
    if (!active) return;
    applyTheme('light');
    return db.subscribe<{ theme?: unknown } | null>(eventPath('display', eventId), (val) => {
      const next = normalizeBigScreenTheme(val?.theme);
      setTheme(next);
      applyTheme(next);
    });
  }, [db, eventId, active]);

  return theme;
}

/** Provided as true by <App> so child big-screen pages do not duplicate its display/theme subscription. */
export const ThemeManagedContext = createContext(false);

/** True when <App> is already managing the document theme. */
export function useThemeManagedByApp(): boolean {
  return useContext(ThemeManagedContext);
}
