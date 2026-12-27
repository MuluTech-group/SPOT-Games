import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import type { Team } from '../../lib/domain/types';
import { eventPath } from '../../lib/db/event';
import { bonusGamePath, bonusTeamAnswersPath, readBonusState } from '../bonus-host/bonusData';
import { finishBonusRound, startBonusRound, syncBonusOffer } from '../bonus-host/bonusGame';
import { seedTie } from '../bonus-host/bonusTestKit';
import BonusPanel from './index';

const EVENT = 'bonus-panel-test';
const T0 = 1_800_000_000_000;
let db: MemoryDb;

const state = async () => readBonusState(await db.get(bonusGamePath(EVENT)));
const answersOf = async (teamId: string) => db.get(bonusTeamAnswersPath(EVENT, (await state()).roundId!, teamId));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const question = () => screen.getByTestId('bonus-panel-question').textContent;

async function open(teamId: string) {
  const team = { ...(await db.get<Team>(eventPath('teams/' + teamId, EVENT)))!, id: teamId };
  const view = render(<BonusPanel team={team} eventId={EVENT} db={db} />);
  await wait(50);
  return view;
}
async function start() {
  await act(async () => void (await startBonusRound(db, EVENT)));
  await wait(5100);
}
/** Taps a choice at the time of the fake clock (the browser gives the time with the tap). */
function tap(letter: string) {
  const button = document.querySelector('[data-choice="' + letter + '"]')!;
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  Object.defineProperty(click, 'timeStamp', { value: Date.now() - T0 });
  fireEvent(button, click);
}

beforeEach(async () => {
  window.localStorage.clear();
  vi.useFakeTimers({ now: T0 });
  db = createMemoryDb();
  await seedTie(db, EVENT, [9, 9, 5]);
  await syncBonusOffer(db, EVENT);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('BonusPanel', () => {
  it('calls a tied team without naming the place, and saves "ready"', async () => {
    await open('team-1');
    expect(screen.getByText('Your team is tied for a top 3 place!')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/1st|2nd|3rd|(first|second|third) place/i);
    fireEvent.click(screen.getByRole('button', { name: "We're ready" }));
    await wait(50);
    expect(screen.getByText(/You are ready/)).toBeInTheDocument();
  });

  it('the rules use the saved timer and points (T91)', async () => {
    const steps = () => screen.getAllByRole('listitem').map((li) => li.textContent);
    await open('team-1');
    expect(steps()[0]).toBe('You have 60 seconds for as many questions as you can.');
    expect(steps()[2]).toBe('Right gives 3 points, wrong takes 1 away.');
    await act(async () => {
      await db.set(eventPath('settings/timers', EVENT), { timers: [{ id: 'bonus', label: 'Bonus round', seconds: 12 }] });
      await db.set(eventPath('settings/bonusPoints', EVENT), { right: 1, wrong: 0 });
    });
    await wait(50);
    expect(steps()[0]).toBe('You have 12 seconds for as many questions as you can.');
    expect(steps()[2]).toBe('Right gives 1 point, wrong takes nothing away.');
  });

  it('a team without a tie only sees "watch the big screen", before and during the round', async () => {
    await open('team-3');
    expect(screen.getByText('Bonus round: watch the big screen!')).toBeInTheDocument();
    await start();
    expect(screen.getByText('Bonus round: watch the big screen!')).toBeInTheDocument();
    expect(screen.queryByTestId('bonus-panel-question')).toBeNull();
  });

  it('one tap answers and brings the next question in under 300 ms; a double tap does not answer it', async () => {
    await open('team-1');
    await start();
    expect(question()).toBe('Made-up question 1?');
    tap('B');
    expect(document.querySelector('[data-choice="B"]')).toHaveClass('is-tapped');
    await wait(100);
    tap('B');
    await wait(150);
    expect(question()).toBe('Made-up question 2?');
    tap('B');
    await wait(50);
    expect(question()).toBe('Made-up question 2?');
    expect(Object.keys((await answersOf('team-1')) as object)).toHaveLength(1);
    await wait(200);
    tap('B');
    await wait(250);
    expect(question()).toBe('Made-up question 3?');
    // Never right or wrong, a score or a way back.
    expect(document.body.textContent).not.toMatch(/right|wrong|correct|score|back|submit/i);
  });

  it('goes on without a connection, and sends the answers when it returns', async () => {
    await open('team-1');
    await start();
    const { opensAt } = await state();
    act(() => db.setOnline(false));
    tap('A');
    await wait(250);
    expect(question()).toBe('Made-up question 2?');
    await wait(1000);
    tap('B');
    await wait(1000);
    act(() => db.setOnline(true));
    await wait(2500);
    const saved = Object.values((await answersOf('team-1')) as Record<string, { choice: string; at: number }>);
    expect(saved.map((a) => a.choice)).toEqual(['A', 'B']);
    // The time is the time of the tap, not of the connection.
    expect(saved[1].at - opensAt!).toBeLessThan(2000);
  });

  it('a reload and a second scan go on at the first question that is not answered', async () => {
    const first = await open('team-1');
    await start();
    tap('A');
    await wait(400);
    tap('B');
    await wait(400);
    first.unmount();
    const again = await open('team-1');
    expect(question()).toBe('Made-up question 3?');
    again.unmount();
    // Another phone has nothing saved on it.
    window.localStorage.clear();
    await open('team-1');
    expect(question()).toBe('Made-up question 3?');
  });

  it('says so when every question is answered', async () => {
    await open('team-1');
    await start();
    for (let n = 0; n < 20; n++) {
      tap('A');
      await wait(400);
    }
    expect(screen.getByText('You answered all of them! Watch the big screen.')).toBeInTheDocument();
  });

  it('stops at 0:00 and shows only its own result after the round', async () => {
    await open('team-1');
    await start();
    tap('A');
    await wait(400);
    tap('A');
    await wait(60_000);
    expect(screen.getByTestId('bonus-panel-time')).toHaveTextContent('Time!');
    expect(document.querySelector('[data-choice]')).toBeNull();
    await wait(5000);
    await act(async () => void (await finishBonusRound(db, EVENT)));
    await wait(100);
    expect(screen.getByTestId('bonus-panel-result')).toHaveTextContent('Your bonus score21 right, 1 wrong');
    expect(document.body.textContent).not.toMatch(/Yellow|place/);
  });
});
