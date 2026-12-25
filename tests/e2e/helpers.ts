import { test as base, expect, type Browser, type Page } from '@playwright/test';
import { AUTH_PORT, DB_PORT, PROJECT_ID, STAFF_PASSWORD } from './global-setup';

export const COLORS = [
  { id: 'red', name: 'Red', hex: '#b91c1c' },
  { id: 'yellow', name: 'Yellow', hex: '#eab308' },
  { id: 'blue', name: 'Blue', hex: '#1d4ed8' },
  { id: 'black', name: 'Black', hex: '#111111' },
  { id: 'green', name: 'Green', hex: '#15803d' },
  { id: 'white', name: 'White', hex: '#f8fafc' },
];

const dbUrl = (path: string) =>
  'http://127.0.0.1:' + DB_PORT + '/' + path + '.json?ns=' + PROJECT_ID + '-default-rtdb' + '&access_token=owner';

export async function dbPut(path: string, value: unknown) {
  const r = await fetch(dbUrl(path), { method: 'PUT', body: JSON.stringify(value) });
  if (!r.ok) throw new Error('seed failed ' + path + ' ' + r.status);
}

export async function dbGet<T = unknown>(path: string): Promise<T> {
  const r = await fetch(dbUrl(path));
  return (await r.json()) as T;
}

/** Fake settings with short game timers. */
export function fakeSettings(timers = { emoji: 6, feud: 8, verse: 60 }) {
  return {
    name: 'E2E test event',
    staffPinHash: '',
    teamColors: COLORS,
    teamSize: 10,
    scoring: {
      categories: [
        {
          id: 'games',
          name: 'Games',
          activities: [
            { id: 'emoji-easy', name: 'Emoji puzzle easy', points: 1 },
            { id: 'emoji-medium', name: 'Emoji puzzle medium', points: 2 },
            { id: 'emoji-hard', name: 'Emoji puzzle hard', points: 3 },
            { id: 'emoji-extreme', name: 'Emoji puzzle extreme', points: 5 },
            { id: 'verse-first', name: 'Scrambled verse first', points: 10 },
            { id: 'verse-second', name: 'Scrambled verse second', points: 5 },
            { id: 'verse-wrong-order', name: 'Scrambled verse wrong order', points: -2 },
          ],
        },
      ],
    },
    timers: {
      timers: [
        { id: 'emoji', name: 'Emoji puzzle', seconds: timers.emoji },
        { id: 'verse', name: 'Scrambled verse', seconds: timers.verse },
        { id: 'family-feud', name: 'Family Feud', seconds: timers.feud },
      ],
    },
  };
}

export interface SeedTeam {
  id: string;
  name: string;
  code: string;
  color: string;
}

/** Seeds fake teams, each with one leader guest. Returns the teams. */
export async function seedTeams(eventId: string, count = 2): Promise<SeedTeam[]> {
  const teams: SeedTeam[] = [];
  const teamMap: Record<string, unknown> = {};
  const guestMap: Record<string, unknown> = {};
  for (let i = 0; i < count; i++) {
    const c = COLORS[i % COLORS.length];
    const id = 'team-' + (i + 1);
    const code = 'E2E' + String.fromCharCode(65 + i) + 'XY';
    teamMap[id] = { name: c.name + '-1', color: c.id, code, leaderGuestId: 'guest-' + (i + 1), createdAt: 1000 + i };
    guestMap['guest-' + (i + 1)] = { fullName: 'Fake Leader ' + (i + 1), teamId: id, isLeader: true, createdAt: 1000 + i };
    teams.push({ id, name: c.name + '-1', code, color: c.id });
  }
  await dbPut('events/' + eventId + '/teams', teamMap);
  await dbPut('events/' + eventId + '/guests', guestMap);
  return teams;
}

export const ev = (eventId: string, sub = '') => 'events/' + eventId + (sub ? '/' + sub : '');

type Fixtures = { eventId: string };

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the destructuring pattern here.
  eventId: async ({}, provide, info) => {
    const id = 'e2e-' + info.parallelIndex + '-' + info.testId.replace(/[^a-z0-9]/gi, '').slice(-10) + '-' + info.retry;
    await dbPut(ev(id), null);
    await dbPut(ev(id, 'settings'), fakeSettings());
    await provide(id);
  },
});

export { expect };

/** Opens a page for one device and records browser errors. */
export async function openDevice(
  browser: Browser,
  eventId: string,
  path: string,
  opts: { width?: number; height?: number; errors?: string[] } = {},
): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: opts.width ?? 1280, height: opts.height ?? 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => opts.errors?.push(e.message));
  const sep = path.includes('?') ? '&' : '?';
  await page.goto(path + sep + 'event=' + eventId);
  return page;
}

/** Signs a staff device in through the PIN gate. */
export async function staffSignIn(page: Page) {
  const pin = page.getByLabel('PIN', { exact: true });
  await pin.waitFor({ state: 'visible' });
  await pin.fill(STAFF_PASSWORD);
  await page.getByRole('button', { name: /sign in|unlock|enter/i }).first().click();
  await expect(pin).toBeHidden();
}

export { AUTH_PORT, DB_PORT, PROJECT_ID };
