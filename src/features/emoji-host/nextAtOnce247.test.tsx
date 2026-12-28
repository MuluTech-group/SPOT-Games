import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import { FAKE_EMOJI_QUESTIONS, PRACTICE_ID, isAnswerInTime, type EmojiGameState } from './emojiData';
import {
  endTimeEarly,
  nextQuestion,
  openAfterCountdown,
  pressMainButton,
  revealQuestion,
  startAnswers,
  startGame,
  startPractice,
} from './emojiGame';
import EmojiHostPage from './index';

const EVENT = 'emoji-247-test';
const base = 'events/' + EVENT;
let db: MemoryDb;

async function game(): Promise<Record<string, unknown> & Partial<EmojiGameState>> {
  return (await db.get<Record<string, unknown>>(base + '/games/emoji')) ?? {};
}

async function unlockHost() {
  sessionStorage.clear();
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

function renderHost() {
  return render(
    <MemoryRouter initialEntries={['/host/emoji']}>
      <EmojiHostPage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS.map((q) => ({ ...q, selected: true })));
  await db.set(base + '/scoreLog', null);
});

/** Plays question 1 up to its reveal, so the main button is "Next question". */
async function revealFirst(t0: number) {
  expect((await startGame(db, EVENT, t0)).ok).toBe(true);
  expect((await openAfterCountdown(db, EVENT, t0 + 5000)).ok).toBe(true);
  expect((await endTimeEarly(db, EVENT, t0 + 6000)).ok).toBe(true);
  expect((await revealQuestion(db, EVENT, t0 + 7000)).ok).toBe(true);
}

describe('#247 emoji: Next question starts the answers and the timer at once', () => {
  it('Next question opens the next question in one write, with opensAt now and the timer of its level', async () => {
    const t0 = 1_000_000;
    await revealFirst(t0);
    const writes: unknown[] = [];
    const unsub = db.subscribe(base + '/games/emoji', (v) => writes.push(v));
    writes.length = 0;
    const t1 = t0 + 10_000;
    expect((await nextQuestion(db, EVENT, t1)).ok).toBe(true);
    unsub();
    const g = await game();
    expect(g.currentQuestionId).toBe('fake-2');
    expect(g.status).toBe('open');
    expect(g.opensAt).toBe(t1);
    expect(g.endsAt).toBe(t1 + 30_000);
    expect((g.question as { id: string }).id).toBe('fake-2');
    // No write in between left the question only on the big screen ("shown").
    for (const w of writes) expect(JSON.stringify(w)).not.toContain('"shown"');
  });

  it('an extreme next question gets the extreme timer (60 s)', async () => {
    const t0 = 2_000_000;
    await revealFirst(t0);
    // Move to question 3 (hard) revealed, so Next opens fake-4 (extreme).
    await db.update(base + '/games/emoji', {
      status: { status: 'revealed', state: 'open' },
      currentQuestionId: 'fake-3',
      stepChangedAt: null,
    });
    const t1 = t0 + 20_000;
    expect((await nextQuestion(db, EVENT, t1)).ok).toBe(true);
    const g = await game();
    expect(g.currentQuestionId).toBe('fake-4');
    expect(g.status).toBe('open');
    expect((g.endsAt as number) - (g.opensAt as number)).toBe(60_000);
  });

  it('speed bonus and late answers count from the new opensAt', async () => {
    const t0 = 3_000_000;
    await revealFirst(t0);
    const t1 = t0 + 10_000;
    await nextQuestion(db, EVENT, t1);
    const g = (await game()) as EmojiGameState;
    expect(isAnswerInTime({ choice: 'A', at: t1 + 1000 }, g)).toBe(true);
    expect(isAnswerInTime({ choice: 'A', at: t1 - 5000 }, g)).toBe(false);
    expect(isAnswerInTime({ choice: 'A', at: t1 + 32_000 }, g)).toBe(false);
  });

  it('two host devices pressing Next question together open one question, once, and the second tap cannot end the time early', async () => {
    const t0 = 4_000_000;
    await revealFirst(t0);
    const t1 = t0 + 10_000;
    const expected = { status: 'revealed' as const, questionId: 'fake-1' };
    const results = await Promise.all([
      pressMainButton(db, EVENT, t1, expected),
      pressMainButton(db, EVENT, t1 + 50, expected),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    let g = await game();
    expect(g.currentQuestionId).toBe('fake-2');
    expect(g.status).toBe('open');
    expect(g.opensAt).toBe(t1);
    // A double tap 200 ms later that already sees "open" is refused by the 2 second step cooldown.
    const again = await pressMainButton(db, EVENT, t1 + 200, { status: 'open', questionId: 'fake-2' });
    expect(again.ok).toBe(false);
    g = await game();
    expect(g.status).toBe('open');
    expect(g.currentQuestionId).toBe('fake-2');
  });

  it('openAfterCountdown opens the first question once with two host devices, with its full time', async () => {
    const t0 = 5_000_000;
    await startGame(db, EVENT, t0);
    // During the countdown the public game data has no question.
    expect((await game()).question ?? null).toBeNull();
    expect((await openAfterCountdown(db, EVENT, t0 + 4000)).ok).toBe(false);
    expect((await game()).question ?? null).toBeNull();
    const both = await Promise.all([openAfterCountdown(db, EVENT, t0 + 5000), openAfterCountdown(db, EVENT, t0 + 5300)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    const g = await game();
    expect(g.status).toBe('open');
    expect([t0 + 5000, t0 + 5300]).toContain(g.opensAt);
    expect((g.endsAt as number) - (g.opensAt as number)).toBe(30_000);
    expect((g.question as { id: string }).id).toBe('fake-1');
  });

  it('the practice question opens by itself after its countdown, and the fallback still works for practice', async () => {
    const t0 = 6_000_000;
    await startPractice(db, EVENT, t0);
    expect((await game()).question ?? null).toBeNull();
    expect((await openAfterCountdown(db, EVENT, t0 + 5000)).ok).toBe(true);
    let g = await game();
    expect(g.status).toBe('open');
    expect(g.currentQuestionId).toBe(PRACTICE_ID);
    expect(g.opensAt).toBe(t0 + 5000);

    await db.update(base + '/games/emoji', { status: 'closed' });
    await startPractice(db, EVENT, t0 + 20_000);
    await db.update(base + '/games/emoji', { status: { status: 'shown', state: 'open' }, countdownEndsAt: null });
    expect((await startAnswers(db, EVENT, t0 + 26_000)).ok).toBe(true);
    g = await game();
    expect(g.status).toBe('open');
  });

  it('a game in the old "shown" step can go on with Start answers, and openAfterCountdown leaves it alone', async () => {
    await db.update(base + '/games/emoji', {
      status: { status: 'shown', state: 'open' },
      currentQuestionId: 'fake-2',
      countdownEndsAt: null,
      opensAt: null,
    });
    expect((await openAfterCountdown(db, EVENT, 7_000_000)).ok).toBe(false);
    expect((await startAnswers(db, EVENT, 7_000_000)).ok).toBe(true);
    const g = await game();
    expect(g.status).toBe('open');
    expect(g.opensAt).toBe(7_000_000);
  });
});

describe('#247 emoji host page', () => {
  it('after the countdown of Start game the first question opens by itself, and the host never sees Start answers', async () => {
    await unlockHost();
    renderHost();
    const button = (await screen.findByTestId('emoji-main-button')) as HTMLButtonElement;
    await waitFor(() => expect(button).toHaveTextContent('Start game'));
    await act(async () => button.click());
    await waitFor(async () => expect((await game()).status).toEqual({ status: 'countdown', state: 'open' }));
    expect((await game()).question ?? null).toBeNull();
    await waitFor(async () => expect((await game()).status).toBe('open'), { timeout: 8000 });
    const g = await game();
    expect((g.endsAt as number) - (g.opensAt as number)).toBe(30_000);
    expect((g.opensAt as number) - ((await db.get<number>(base + '/games/emoji/gameOneStartedAt')) ?? 0)).toBeGreaterThanOrEqual(4900);
    await waitFor(() => expect(button).toHaveTextContent('End time early'));
    expect(button).not.toHaveTextContent('Start answers');
  }, 15000);

  it('practice: after the countdown the practice question opens by itself', async () => {
    await unlockHost();
    renderHost();
    const practice = await screen.findByTestId('emoji-start-practice');
    await act(async () => practice.click());
    await waitFor(async () => expect((await game()).currentQuestionId).toBe(PRACTICE_ID));
    await waitFor(async () => expect((await game()).status).toBe('open'), { timeout: 8000 });
    expect((await game()).question).toBeTruthy();
  }, 15000);

  it('if the host page was closed when the countdown ended, Start answers shows as a fallback and works', async () => {
    await unlockHost();
    await startGame(db, EVENT, db.now() - 6000);
    renderHost();
    const button = (await screen.findByTestId('emoji-main-button')) as HTMLButtonElement;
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
    const button = (await screen.findByTestId('emoji-main-button')) as HTMLButtonElement;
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

  it('a game in the old "shown" step shows Start answers on the host page', async () => {
    await unlockHost();
    await db.update(base + '/games/emoji', { status: { status: 'shown', state: 'open' }, currentQuestionId: 'fake-1', countdownEndsAt: null });
    renderHost();
    const button = (await screen.findByTestId('emoji-main-button')) as HTMLButtonElement;
    await waitFor(() => expect(button).toHaveTextContent('Start answers'));
  });
});
