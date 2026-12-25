import type { Page } from '@playwright/test';
import { AUTH_PORT, DB_PORT, PROJECT_ID, dbPut, ev } from './helpers';

/** A made-up emoji question. The answer is B. */
export const EMOJI = [
  {
    id: 'e2e-emoji-1',
    level: 'easy',
    emojis: '1 2 3',
    options: { A: 'Fake option A1', B: 'Fake option B1', C: 'Fake option C1', D: 'Fake option D1' },
    answer: 'B',
    reference: 'Fake 1:1',
    selected: true,
  },
];

export const FEUD = [
  {
    id: 'e2e-feud-1',
    text: 'Fake feud question 1',
    order: 1,
    ready: true,
    multiplier: 1,
    wordList: null,
    answers: [1, 2, 3, 4].map((i) => ({ text: 'fakeanswer1x' + i, aliases: [] })),
    offBoard: [],
  },
];

/** Sets longer game timers so a question stays open while the test works. */
export async function longTimers(eventId: string) {
  await dbPut(ev(eventId, 'settings/timers'), {
    timers: [
      { id: 'emoji', name: 'Emoji puzzle', seconds: 120 },
      { id: 'verse', name: 'Scrambled verse', seconds: 120 },
      { id: 'family-feud', name: 'Family Feud', seconds: 120 },
    ],
  });
}

/** Presses a host button that ignores a press within its cooldown, until the status matches. */
export async function pressUntil(page: Page, buttonTestId: string, statusTestId: string, want: string) {
  const status = page.getByTestId(statusTestId);
  for (let attempt = 0; attempt < 6; attempt++) {
    if ((await status.innerText()).trim() === want) return;
    await page.getByTestId(buttonTestId).click();
    try {
      await status.filter({ hasText: new RegExp('^' + want + '$') }).waitFor({ timeout: 2500 });
      return;
    } catch {
      /* cooldown or countdown: try again */
    }
  }
  await status.filter({ hasText: new RegExp('^' + want + '$') }).waitFor({ timeout: 20_000 });
}

/** Signs up a fresh anonymous user on the Auth emulator, like a leader phone does. */
export async function anonymousToken(): Promise<string> {
  const r = await fetch(
    'http://127.0.0.1:' + AUTH_PORT + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) },
  );
  const body = (await r.json()) as { idToken?: string };
  if (!body.idToken) throw new Error('anonymous sign-up failed ' + r.status);
  return body.idToken;
}

/** Reads a database path as an anonymous phone would, through the security rules. */
export async function anonRead(path: string, token: string): Promise<{ status: number; body: unknown }> {
  const r = await fetch(
    'http://127.0.0.1:' + DB_PORT + '/' + path + '.json?ns=' + PROJECT_ID + '-default-rtdb&auth=' + token,
  );
  const text = await r.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { status: r.status, body };
}

/** True when a rules read was refused. */
export const denied = (res: { status: number; body: unknown }) =>
  res.status === 401 || res.status === 403 || (typeof res.body === 'object' && res.body !== null && 'error' in res.body);
