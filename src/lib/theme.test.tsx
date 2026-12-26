import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import HostPage from '../features/host';
import { hashPin, markUnlocked } from '../features/auth/pin';
import ScreenPage from '../features/screen';
import { createMemoryDb } from './db/memoryDb';
import { EVENT_ID } from './db/event';
import { seedDemoEvent } from './domain/seed';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  isBigScreenRoute,
  normalizeBigScreenTheme,
  resetThemeMemoryForTests,
} from './theme';

function mockMatchMedia(initialDark: boolean) {
  let dark = initialDark;
  const listeners = new Set<(e: MediaQueryListEvent) => void>();
  const mql = {
    get matches() {
      return dark;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_type: string, fn: (e: MediaQueryListEvent) => void) => listeners.add(fn),
    removeEventListener: (_type: string, fn: (e: MediaQueryListEvent) => void) => listeners.delete(fn),
    addListener: (fn: (e: MediaQueryListEvent) => void) => listeners.add(fn),
    removeListener: (fn: (e: MediaQueryListEvent) => void) => listeners.delete(fn),
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;

  vi.spyOn(window, 'matchMedia').mockImplementation(() => mql);

  return {
    setDark(next: boolean) {
      dark = next;
      const ev = { matches: next, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent;
      for (const fn of listeners) fn(ev);
    },
  };
}

function ensureThemeMeta() {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', '#fbfaf8');
  meta.dataset.light = '#fbfaf8';
  meta.dataset.dark = '#12151a';
  return meta;
}

describe('T75 dark mode switch', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetThemeMemoryForTests();
    document.documentElement.dataset.theme = 'light';
    ensureThemeMeta();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetThemeMemoryForTests();
  });

  it('follows the device setting when no choice is saved and reacts to device changes', async () => {
    const mm = mockMatchMedia(true);
    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 4, eventId: EVENT_ID });

    render(
      <MemoryRouter initialEntries={['/']}>
        <App db={db} />
      </MemoryRouter>,
    );

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#12151a');
    expect(screen.getByRole('button', { name: 'Switch to light mode' })).toBeInTheDocument();

    act(() => mm.setDark(false));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#fbfaf8');
    expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toBeInTheDocument();
  });

  it('a manual choice wins over the device setting and survives a reload', async () => {
    const user = userEvent.setup();
    const mm = mockMatchMedia(false);
    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 4, eventId: EVENT_ID });

    const first = render(
      <MemoryRouter initialEntries={['/']}>
        <App db={db} />
      </MemoryRouter>,
    );

    expect(document.documentElement.dataset.theme).toBe('light');
    await user.click(screen.getByRole('button', { name: 'Switch to dark mode' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    // Device changes to light, then dark, then light — user choice must keep winning.
    act(() => mm.setDark(true));
    act(() => mm.setDark(false));
    expect(document.documentElement.dataset.theme).toBe('dark');

    // Simulate a full page reload (unmount + reset in-memory choice).
    first.unmount();
    resetThemeMemoryForTests();
    document.documentElement.dataset.theme = 'light';

    render(
      <MemoryRouter initialEntries={['/']}>
        <App db={db} />
      </MemoryRouter>,
    );

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: 'Switch to light mode' })).toBeInTheDocument();
  });

  it('shows the toggle on team phone pages (/t/:code) and works even when localStorage is blocked', async () => {
    const user = userEvent.setup();
    mockMatchMedia(false);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 2, eventId: EVENT_ID });
    const teams = await db.get<Record<string, { code: string }>>('events/' + EVENT_ID + '/teams');
    const firstTeam = Object.values(teams ?? {})[0] as { code?: string } | undefined;
    const code = firstTeam?.code ?? 'DEMO01';

    render(
      <MemoryRouter initialEntries={['/t/' + code]}>
        <App db={db} />
      </MemoryRouter>,
    );

    const toggle = screen.getByRole('button', { name: 'Switch to dark mode' });
    await user.click(toggle);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: 'Switch to light mode' })).toBeInTheDocument();
  });

  it.each(['/screen', '/board', '/winners', '/host/emoji?view=screen'])(
    'big screen %s stays light on a dark-mode device and switches when the host changes display/theme',
    async (route) => {
      mockMatchMedia(true);
      window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
      const db = createMemoryDb();
      await seedDemoEvent(db, { teams: 4, eventId: EVENT_ID });

      render(
        <MemoryRouter initialEntries={[route]}>
          <App db={db} />
        </MemoryRouter>,
      );

      expect(document.documentElement.dataset.theme).toBe('light');
      expect(screen.queryByRole('button', { name: /Switch to (dark|light) mode/i })).not.toBeInTheDocument();

      await act(async () => {
        await db.update('events/' + EVENT_ID + '/display', { theme: 'dark' });
      });
      await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'));
      expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#12151a');

      await act(async () => {
        await db.update('events/' + EVENT_ID + '/display', { theme: 'light' });
      });
      await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
    },
  );

  it('shows light for missing or unknown values at display/theme', async () => {
    expect(normalizeBigScreenTheme(undefined)).toBe('light');
    expect(normalizeBigScreenTheme(null)).toBe('light');
    expect(normalizeBigScreenTheme('')).toBe('light');
    expect(normalizeBigScreenTheme('auto')).toBe('light');
    expect(normalizeBigScreenTheme('DARK')).toBe('light');
    expect(normalizeBigScreenTheme(123)).toBe('light');
    expect(normalizeBigScreenTheme('dark')).toBe('dark');

    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 4, eventId: EVENT_ID });
    await db.update('events/' + EVENT_ID + '/display', { theme: 'purple' });

    render(
      <MemoryRouter initialEntries={['/screen']}>
        <ScreenPage db={db} eventId={EVENT_ID} />
      </MemoryRouter>,
    );

    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'));
  });

  it('host page saves Big screen look (Light / Dark) at display/theme without overwriting sideBoard', async () => {
    const user = userEvent.setup();
    mockMatchMedia(false);
    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 4, eventId: EVENT_ID });
    const hash = await hashPin('1234');
    await db.update('events/' + EVENT_ID + '/settings', { staffPinHash: hash });
    markUnlocked(hash);
    await db.set('events/' + EVENT_ID + '/display', { boardHidden: false, boardTopN: 10, screen: 'automatic', sideBoard: false });

    render(
      <MemoryRouter initialEntries={['/host']}>
        <HostPage db={db} eventId={EVENT_ID} />
      </MemoryRouter>,
    );

    const group = await screen.findByTestId('host-screen-theme');
    const lightRadio = group.querySelector<HTMLInputElement>('input[value="light"]')!;
    const darkRadio = group.querySelector<HTMLInputElement>('input[value="dark"]')!;
    expect(lightRadio.checked).toBe(true);
    expect(darkRadio.checked).toBe(false);

    await user.click(darkRadio);
    await waitFor(async () => {
      const display = await db.get<Record<string, unknown>>('events/' + EVENT_ID + '/display');
      expect(display?.theme).toBe('dark');
      expect(display?.sideBoard).toBe(false);
    });
  });

  it('identifies big-screen routes accurately and keeps index.html pre-paint script and @media print light', () => {
    expect(isBigScreenRoute('/screen')).toBe(true);
    expect(isBigScreenRoute('/board/')).toBe(true);
    expect(isBigScreenRoute('/winners')).toBe(true);
    expect(isBigScreenRoute('/host/emoji', '?view=screen')).toBe(true);
    expect(isBigScreenRoute('/', '')).toBe(false);
    expect(isBigScreenRoute('/t/ABC123', '')).toBe(false);

    const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain("localStorage.getItem('spot-theme')");
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).toContain("view') === 'screen'");
    expect(html).toContain('meta[name="theme-color"]');

    const tokens = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    expect(tokens).toContain('@media print');
    const printSection = tokens.slice(tokens.indexOf('@media print'));
    expect(printSection).toContain(":root[data-theme='dark']");
    expect(printSection).toContain('color-scheme: light;');

    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('search over src/ finds no old --color-* names and no fixed colors except team colors, QR code, and tokens.css', () => {
    const srcDir = join(process.cwd(), 'src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) walk(full);
        else if (/\.(css|ts|tsx)$/.test(entry) && !entry.includes('.test.')) files.push(full);
      }
    };
    walk(srcDir);

    // Allowed non-token files with fixed colors: team colors and black-on-white scannable QR code.
    const HEX_EXEMPT = new Set([
      'src/styles/tokens.css',
      'src/lib/domain/seed.ts',
      'src/features/settings/index.tsx',
      'src/features/team-page/teamPageData.ts',
      'src/features/screen/sideBoardData.ts',
      'src/features/settings/reducers.ts',
      'src/components/QrCode.tsx',
    ]);

    const violations: string[] = [];
    for (const full of files) {
      const rel = full.slice(process.cwd().length + 1).replace(/\\/g, '/');
      const raw = readFileSync(full, 'utf8');
      // Strip block and line comments so issue numbers (#189) in comments are not flagged.
      const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

      if (/--color-/.test(stripped)) {
        violations.push(rel + ': uses removed --color-* variable');
      }
      if (rel !== 'src/styles/tokens.css') {
        if (/\b(?:rgba?|hsla?)\(/i.test(stripped)) {
          violations.push(rel + ': contains fixed rgb/hsl color');
        }
        if (!HEX_EXEMPT.has(rel) && /#[0-9a-fA-F]{3,8}\b/.test(stripped)) {
          violations.push(rel + ': contains fixed hex color');
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
