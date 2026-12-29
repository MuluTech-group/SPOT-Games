import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';
import { FAKE_FEUD_QUESTIONS, PRACTICE_ID } from './feudData';
import {
  endTimeEarly,
  nextQuestion,
  openAfterCountdown,
  pressMainButton,
  revealAllRemaining,
  startAnswers,
  startGame,
  startPractice,
} from './feudGame';
import FamilyFeudHostPage from './index';

const EVENT = 'feud-247-test';
const base = 'events/' + EVENT;
let db: MemoryDb;

async function game(): Promise<Record<string, unknown>> {
  return (await db.get<Record<string, unknown>>(base + '/games/family-feud')) ?? {};
}

async function unlockHost() {
  sessionStorage.clear();
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

function renderHost() {
  return render(
    <MemoryRouter initialEntries={['/host/family-feud']}>
      <FamilyFeudHostPage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const noPublic = (g: Record<string, unknown>) => !g.questionText && !g.boxCount && !g.wordList;

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 4, eventId: EVENT });
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
  await db.set(base + '/scoreLog', null);
});

/** Plays question 1 up to its reveal, so the main button is "Next question". */
async function revealFirst(t0: number) {
  expect((await startGame(db, EVENT, t0)).ok).toBe(true);
  expect((await openAfterCountdown(db, EVENT, t0 + 5000)).ok).toBe(true);
  expect((await endTimeEarly(db, EVENT, t0 + 6000)).ok).toBe(true);
  expect((await revealAllRemaining(db, EVENT, t0 + 7000)).ok).toBe(true);
}

describe('#247 Family Feud: Next question starts the answers and the timer at once', () => {
  it('Next question opens the next question in one write, with opensAt now and the Family Feud timer', async () => {
    const t0 = 1_000_000;
    await revealFirst(t0);
    const writes: unknown[] = [];
    const unsub = db.subscribe(base + '/games/family-feud', (v) => writes.push(v));
    writes.length = 0;
    const t1 = t0 + 10_000;
    expect((await nextQuestion(db, EVENT, t1)).ok).toBe(true);
    unsub();
    const g = await game();
    expect(g.questionId).toBe('fake-feud-2');
    expect(g.status).toBe('open');
    expect(g.opensAt).toBe(t1);
    expect((g.endsAt as number) - t1).toBe(200_000);
    expect(g.questionText).toBe(FAKE_FEUD_QUESTIONS['fake-feud-2'].text);
    expect(typeof g.boxCount).toBe('number');
    for (const w of writes) expect(JSON.stringify(w)).not.toContain('"shown"');
  });

  it('two host devices pressing Next question together open one question, once, and the second tap cannot end the time early', async () => {
    const t0 = 2_000_000;
    await revealFirst(t0);
    const t1 = t0 + 10_000;
    const expected = { status: 'revealed' as const, questionId: 'fake-feud-1' };
    const results = await Promise.all([
      pressMainButton(db, EVENT, t1, expected),
      pressMainButton(db, EVENT, t1 + 50, expected),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    let g = await game();
    expect(g.questionId).toBe('fake-feud-2');
    expect(g.status).toBe('open');
    expect(g.opensAt).toBe(t1);
    const again = await pressMainButton(db, EVENT, t1 + 200, { status: 'open', questionId: 'fake-feud-2' });
    expect(again.ok).toBe(false);
    g = await game();
    expect(g.status).toBe('open');
  });

  it('Comeback: Next question fixes the doubled teams when it opens the question, as Start answers did', async () => {
    await db.set(base + '/settings/comebackQuestions', true);
    const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
    const ids = Object.keys(teams).sort();
    const guests: Record<string, Guest> = {};
    ids.forEach((id, i) => (guests['g' + i] = { fullName: 'Fake Guest ' + i, teamId: id, isLeader: false, checkedInAt: 1 }));
    await db.set(base + '/guests', guests);
    const t0 = 3_000_000;
    await revealFirst(t0);
    // Different totals so there is a clear bottom half.
    const log: Record<string, ScoreEntry> = (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
    ids.forEach((id, i) => {
      log['seed-' + i] = { teamId: id, points: 10 * (i + 1), categoryId: 'games', activityId: 'seed', reason: 'seed', at: 1, byRole: 'staff', undone: false, undoOf: null };
    });
    await db.set(base + '/scoreLog', log);
    expect((await nextQuestion(db, EVENT, t0 + 10_000)).ok).toBe(true);
    const snap = await db.get<{ active: boolean; teamIds: string[] }>(base + '/games/family-feud/comeback/fake-feud-2');
    expect(snap?.active).toBe(true);
    expect([...(snap?.teamIds ?? [])].sort()).toEqual(ids.slice(0, 2));
  });

  it('openAfterCountdown opens the first question once with two host devices, and nothing public is readable during the countdown', async () => {
    const t0 = 4_000_000;
    await startGame(db, EVENT, t0);
    expect(noPublic(await game())).toBe(true);
    expect((await openAfterCountdown(db, EVENT, t0 + 4000)).ok).toBe(false);
    expect(noPublic(await game())).toBe(true);
    const both = await Promise.all([openAfterCountdown(db, EVENT, t0 + 5000), openAfterCountdown(db, EVENT, t0 + 5300)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    const g = await game();
    expect(g.status).toBe('open');
    expect([t0 + 5000, t0 + 5300]).toContain(g.opensAt);
    expect((g.endsAt as number) - (g.opensAt as number)).toBe(200_000);
    expect(g.questionText).toBe(FAKE_FEUD_QUESTIONS['fake-feud-1'].text);
  });

  it('the practice question opens by itself after its countdown, and the fallback still works for practice', async () => {
    const t0 = 5_000_000;
    await startPractice(db, EVENT, t0);
    expect(noPublic(await game())).toBe(true);
    expect((await openAfterCountdown(db, EVENT, t0 + 5000)).ok).toBe(true);
    let g = await game();
    expect(g.status).toBe('open');
    expect(g.questionId).toBe(PRACTICE_ID);
    expect(g.opensAt).toBe(t0 + 5000);
    expect(g.questionText).toBeTruthy();

    await db.update(base + '/games/family-feud', { status: 'closed' });
    await startPractice(db, EVENT, t0 + 20_000);
    await db.update(base + '/games/family-feud', { status: { status: 'shown', state: 'open' }, countdownEndsAt: null });
    expect((await startAnswers(db, EVENT, t0 + 26_000)).ok).toBe(true);
    g = await game();
    expect(g.status).toBe('open');
  });

  it('a game in the old "shown" step can go on with Start answers, and openAfterCountdown leaves it alone', async () => {
    await db.update(base + '/games/family-feud', {
      status: { status: 'shown', state: 'open' },
      questionId: 'fake-feud-2',
      countdownEndsAt: null,
      opensAt: null,
    });
    expect((await openAfterCountdown(db, EVENT, 6_000_000)).ok).toBe(false);
    expect((await startAnswers(db, EVENT, 6_000_000)).ok).toBe(true);
    const g = await game();
    expect(g.status).toBe('open');
    expect(g.opensAt).toBe(6_000_000);
    expect(g.questionText).toBe(FAKE_FEUD_QUESTIONS['fake-feud-2'].text);
  });
});

describe('#247 Family Feud host page', () => {
  it('after the countdown of Start game the first question opens by itself, and the host never sees Start answers', async () => {
    await unlockHost();
    renderHost();
    const button = (await screen.findByTestId('feud-main-button')) as HTMLButtonElement;
    await waitFor(() => expect(button).toHaveTextContent('Start game'));
    await act(async () => button.click());
    await waitFor(async () => expect((await game()).status).toEqual({ status: 'countdown', state: 'open' }));
    expect(noPublic(await game())).toBe(true);
    await waitFor(async () => expect((await game()).status).toBe('open'), { timeout: 8000 });
    const g = await game();
    expect((g.endsAt as number) - (g.opensAt as number)).toBe(200_000);
    await waitFor(() => expect(button).toHaveTextContent('End time early'));
  }, 15000);

  it('practice: after the countdown the practice question opens by itself', async () => {
    await unlockHost();
    renderHost();
    const practice = await screen.findByTestId('feud-start-practice');
    await act(async () => practice.click());
    await waitFor(async () => expect((await game()).questionId).toBe(PRACTICE_ID));
    await waitFor(async () => expect((await game()).status).toBe('open'), { timeout: 8000 });
  }, 15000);

  it('if the host page was closed when the countdown ended, Start answers shows as a fallback and works', async () => {
    await unlockHost();
    await startGame(db, EVENT, db.now() - 6000);
    renderHost();
    const button = (await screen.findByTestId('feud-main-button')) as HTMLButtonElement;
    await waitFor(() => expect(button).toHaveTextContent('Start answers'));
    await sleep(600);
    expect((await game()).status).toEqual({ status: 'countdown', state: 'open' });
    await waitFor(() => expect(button).toBeEnabled());
    await act(async () => button.click());
    await waitFor(async () => expect((await game()).status).toBe('open'));
  });

  it('if the host page was offline when the countdown ended, Start answers shows as a fallback and works', async () => {
    await unlockHost();
    renderHost();
    const button = (await screen.findByTestId('feud-main-button')) as HTMLButtonElement;
    await waitFor(() => expect(button).toHaveTextContent('Start game'));
    await act(async () => button.click());
    await waitFor(async () => expect((await game()).status).toEqual({ status: 'countdown', state: 'open' }));
    await act(async () => db.setOnline(false));
    await sleep(5600);
    expect((await game()).status).toEqual({ status: 'countdown', state: 'open' });
    await act(async () => db.setOnline(true));
    await waitFor(() => expect(button).toHaveTextContent('Start answers'));
    await sleep(600);
    expect((await game()).status).toEqual({ status: 'countdown', state: 'open' });
    await waitFor(() => expect(button).toBeEnabled());
    await act(async () => button.click());
    await waitFor(async () => expect((await game()).status).toBe('open'));
  }, 15000);
});
