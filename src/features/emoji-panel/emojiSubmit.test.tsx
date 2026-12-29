import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import EmojiPanel, { NOT_SENT_IN_TIME } from './index';
import { EmojiProjectorView } from '../emoji-host';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { ScoreEntry } from '../../lib/domain/types';
import { FAKE_EMOJI_QUESTIONS, type Choice, type EmojiAnswer } from '../emoji-host/emojiData';
import { lockQuestion, openQuestion, revealQuestion, sendAnswer, startPractice, startAnswers, endTimeEarly } from '../emoji-host/emojiGame';

const EVENT = 'emoji-submit-test';
const base = 'events/' + EVENT;
const Q = 'fake-1'; // easy: 2 points, answer A
const T0 = 1_800_000_000_000;

let db: Db;
let teamIds: string[];
let clock: number;
let connection: (online: boolean) => void;

const team = (i = 0) => ({ id: teamIds[i], color: 'red', number: 1, name: 'Team ' + (i + 1), code: 'AAAAAA', leaderGuestId: null, createdAt: 0 });
const stored = (i = 0) => db.get<EmojiAnswer>(base + '/submissions/emoji/' + Q + '/' + teamIds[i]);
const tap = (choice: Choice) => screen.getByRole('button', { name: new RegExp('^' + choice + ' ') });
const showPhone = () => render(<EmojiPanel team={team()} eventId={EVENT} db={db} />);
const answer = (i: number, choice: Choice, at: number, submit = true) => {
  clock = Math.max(clock, at);
  return sendAnswer(db, EVENT, Q, teamIds[i], { choice, at, submit });
};

/** Points and bonus by team number for the question. */
async function scores(): Promise<Record<number, [number, number]>> {
  const log = Object.values((await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {});
  const out: Record<number, [number, number]> = {};
  for (const e of log) {
    const place = (out[teamIds.indexOf(e.teamId) + 1] ??= [0, 0]);
    place[e.activityId === 'emoji-speed' ? 1 : 0] += e.points;
  }
  return out;
}

async function reveal() {
  await act(async () => {
    clock += 10;
    await lockQuestion(db, EVENT);
    await revealQuestion(db, EVENT);
  });
}

beforeEach(async () => {
  window.localStorage.clear();
  clock = T0;
  db = createMemoryDb();
  db.now = () => clock;
  const listeners = new Set<(online: boolean) => void>();
  db.subscribeConnection = (listener) => {
    listeners.add(listener);
    listener(true);
    return () => listeners.delete(listener);
  };
  connection = (online) => listeners.forEach((l) => l(online));
  teamIds = (await seedDemoEvent(db, { teams: 6, eventId: EVENT })).teamIds;
  await db.set(base + '/scoreLog', null);
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await openQuestion(db, EVENT, Q);
  clock = T0 + 1000;
});

describe('T57 choose, then submit', () => {
  it('switch A, C, B, then Submit: B counts, and later taps do nothing', async () => {
    const user = userEvent.setup();
    showPhone();
    expect(await screen.findByRole('button', { name: 'Choose an answer' })).toBeDisabled();
    for (const c of ['A', 'C', 'B'] as const) {
      await user.click(tap(c));
      await waitFor(async () => expect((await stored())?.choice).toBe(c));
    }
    expect((await stored())?.submittedAt).toBeUndefined();
    expect(await screen.findByText('Saved. You can change it until you submit.')).toBeInTheDocument();

    clock = T0 + 5000;
    await user.click(screen.getByRole('button', { name: 'Submit answer B' }));
    expect(await screen.findByText('Your answer is in.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submitted: B' })).toBeDisabled();
    expect(tap('A')).toBeDisabled();
    expect(await answer(0, 'A', T0 + 6000)).toBe('already-answered');
    expect(await stored()).toEqual({ choice: 'B', at: T0 + 5000, submittedAt: T0 + 5000 });
  });

  it('not submitted when time runs out: points, no bonus', async () => {
    await answer(0, 'A', T0 + 1000, false);
    await answer(1, 'A', T0 + 9000);
    showPhone();
    await reveal();
    expect(await scores()).toEqual({ 1: [2, 0], 2: [2, 3] });
    expect(await screen.findByText('Correct! +2 points')).toBeInTheDocument();
  });

  it('the phone shows points and bonus separately', async () => {
    await answer(0, 'A', T0 + 1000);
    showPhone();
    await reveal();
    expect(await screen.findByText('Correct! +2 points, +3 speed bonus')).toBeInTheDocument();
  });
});

describe('T57 speed bonus at the reveal', () => {
  it('five correct teams and a faster wrong one', async () => {
    await answer(5, 'B', T0 + 1000); // the fastest, but wrong
    for (const [i, at] of [[4, 2000], [2, 3000], [0, 4000], [1, 5000], [3, 6000]] as const) await answer(i, 'A', T0 + at);
    await reveal();
    expect(await scores()).toEqual({ 5: [2, 3], 3: [2, 2], 1: [2, 1], 2: [2, 0], 4: [2, 0] });
  });

  it('two teams at the same time share the higher bonus', async () => {
    await answer(0, 'A', T0 + 2000);
    await answer(1, 'A', T0 + 2000);
    await answer(2, 'A', T0 + 3000);
    await reveal();
    expect(await scores()).toEqual({ 1: [2, 3], 2: [2, 3], 3: [2, 1] });
  });

  it('two reveals never give it twice, and the saved setting is used', async () => {
    await db.update(base + '/settings', { speedBonus: [5, 0, 0] });
    await answer(0, 'A', T0 + 2000);
    await answer(1, 'A', T0 + 3000);
    await reveal();
    await act(async () => void (await Promise.all([revealQuestion(db, EVENT), revealQuestion(db, EVENT)])));
    expect(await scores()).toEqual({ 1: [2, 5], 2: [2, 0] });
  });

  it('is right after closing the question early and revealing it later', async () => {
    await answer(0, 'A', T0 + 2000);
    await answer(1, 'A', T0 + 3000, false);
    await db.update(base + '/games/emoji', { status: 'closed' });
    clock = T0 + 600_000;
    expect((await revealQuestion(db, EVENT)).ok).toBe(true);
    expect(await scores()).toEqual({ 1: [2, 3], 2: [2, 0] });
  });

  it('practice names the fastest teams but gives nothing', async () => {
    await reveal();
    await startPractice(db, EVENT);
    clock += 5000;
    await startAnswers(db, EVENT);
    await sendAnswer(db, EVENT, 'practice', teamIds[0], { choice: 'B', at: clock, submit: true });
    clock += 1000;
    await endTimeEarly(db, EVENT);
    await revealQuestion(db, EVENT);
    expect(await scores()).toEqual({});
    render(<MemoryRouter><EmojiProjectorView db={db} eventId={EVENT} /></MemoryRouter>);
    expect(await screen.findByTestId('emoji-screen-fastest')).toHaveTextContent(/^Fastest teams1 Red-1$/);
  });
});

describe('T57 lost connection and reload', () => {
  it('a tap while offline is kept through a reload, says it is not sent, and is sent later with its own time', async () => {
    const user = userEvent.setup();
    const phone = showPhone();
    await screen.findByRole('group', { name: 'Answers' });
    await act(async () => connection(false));
    await user.click(tap('C'));
    await user.click(tap('A'));
    clock = T0 + 4000;
    await user.click(screen.getByRole('button', { name: 'Submit answer A' }));
    expect(screen.getByText('Not sent yet. Keep this page open.')).toBeInTheDocument();
    expect(await stored()).toBeNull();
    phone.unmount();

    clock = T0 + 8000;
    showPhone();
    expect(await screen.findByText('Your answer is in.')).toBeInTheDocument();
    expect(await stored()).toEqual({ choice: 'A', at: T0 + 4000, submittedAt: T0 + 4000 });
  });

  it('a reload before Submit keeps the choice, and it can still be changed', async () => {
    const user = userEvent.setup();
    const phone = showPhone();
    await screen.findByRole('group', { name: 'Answers' });
    await user.click(tap('C'));
    await waitFor(async () => expect((await stored())?.choice).toBe('C'));
    phone.unmount();
    showPhone();
    expect(await screen.findByRole('button', { name: 'Submit answer C' })).toBeEnabled();
    await user.click(tap('D'));
    await waitFor(async () => expect((await stored())?.choice).toBe('D'));
  });

  it('tries again when sending fails', async () => {
    const user = userEvent.setup();
    const run = db.runTransaction.bind(db);
    let fail = 1;
    db.runTransaction = ((path: string, updater: never) =>
      path.includes('/submissions/') && fail-- > 0 ? Promise.reject(new Error('offline')) : run(path, updater)) as typeof db.runTransaction;
    showPhone();
    await screen.findByRole('group', { name: 'Answers' });
    await user.click(tap('A'));
    expect(await screen.findByText('Not sent yet. Keep this page open.')).toBeInTheDocument();
    expect(await screen.findByText('Saved. You can change it until you submit.', {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('a tap that was never sent in time says so and gives no points', async () => {
    const user = userEvent.setup();
    showPhone();
    await screen.findByRole('group', { name: 'Answers' });
    await act(async () => connection(false));
    await user.click(tap('A'));
    await reveal();
    await act(async () => connection(true));
    expect(await screen.findByText(NOT_SENT_IN_TIME)).toBeInTheDocument();
    expect(await scores()).toEqual({});
  });

  it('an old tap is never sent to the same question when it is opened again', async () => {
    const user = userEvent.setup();
    const phone = showPhone();
    await screen.findByRole('group', { name: 'Answers' });
    await act(async () => connection(false));
    await user.click(tap('A'));
    phone.unmount();
    clock += 60_000;
    await db.update(base + '/games/emoji', { opensAt: clock, endsAt: clock + 30_000 });
    showPhone();
    expect(await screen.findByRole('button', { name: 'Choose an answer' })).toBeDisabled();
    expect(await stored()).toBeNull();
  });
});

describe('T57 big screen', () => {
  it('counts submitted teams, shows no choice before the reveal, then names the three fastest', async () => {
    render(<MemoryRouter><EmojiProjectorView db={db} eventId={EVENT} /></MemoryRouter>);
    for (const [i, at] of [[3, 1000], [1, 2000], [0, 3000], [2, 4000]] as const) {
      await act(async () => void (await answer(i, 'A', T0 + at)));
    }
    await act(async () => void (await answer(4, 'C', T0 + 4500, false)));
    const view = await screen.findByTestId('emoji-screen');
    expect(await screen.findByTestId('big-timer-answered')).toHaveTextContent('4 of 6 teams submitted');
    expect(view).not.toHaveTextContent(/Team \d|Fastest/);
    await reveal();
    expect(await screen.findByTestId('emoji-screen-fastest')).toHaveTextContent(/^Fastest teams1 Black-4 \+32 Yellow-2 \+23 Red-1 \+1$/);
  });

  it('shows one row with the nickname for one right team, and nothing when no team was right', async () => {
    await db.set('events/' + EVENT + '/nicknames/' + teamIds[1], { text: 'Fake Lions', at: 1 });
    render(<MemoryRouter><EmojiProjectorView db={db} eventId={EVENT} /></MemoryRouter>);
    await act(async () => void (await answer(1, 'A', T0 + 1000)));
    await reveal();
    const card = await screen.findByTestId('emoji-screen-fastest');
    expect(card).toHaveTextContent(/^Fastest teams1 Fake Lions \+3$/);
    expect(card.querySelectorAll('li')).toHaveLength(1);
    expect(card.querySelector('.team-color-square')).toHaveAttribute('data-color');
  });

  it('shows no card when no team was right', async () => {
    render(<MemoryRouter><EmojiProjectorView db={db} eventId={EVENT} /></MemoryRouter>);
    await act(async () => void (await answer(1, 'C', T0 + 1000)));
    await reveal();
    expect(await screen.findByTestId('emoji-screen-answer')).toBeInTheDocument();
    expect(screen.queryByTestId('emoji-screen-fastest')).toBeNull();
  });
});
