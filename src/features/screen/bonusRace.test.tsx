import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import type { BonusScore } from '../../lib/domain/bonusRound';
import { bonusGamePath, bonusTeamAnswersPath, readBonusState } from '../bonus-host/bonusData';
import { finishBonusRound, startBonusRound, syncBonusOffer, writeLiveScores } from '../bonus-host/bonusGame';
import { seedTie } from '../bonus-host/bonusTestKit';
import { BonusRace } from './BonusRace';
import { automaticView } from './screenData';

const EVENT = 'bonus-race-test';
const T0 = 1_800_000_000_000;
let db: MemoryDb;

const state = async () => readBonusState(await db.get(bonusGamePath(EVENT)));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const score = (right: number, wrong: number): BonusScore => ({ right, wrong, score: right * 3 - wrong, lastRightAt: right ? 1 : null });
async function live(scores: Record<string, BonusScore>) {
  const { roundId } = await state();
  await act(async () => writeLiveScores(db, EVENT, roundId!, scores));
  await wait(20);
}
/** Teams from the top row to the bottom row, with their scores. */
const rows = () =>
  screen
    .getAllByTestId('bonus-race-row')
    .sort((a, b) => Number(a.dataset.position) - Number(b.dataset.position))
    .map((r) => r.dataset.team!.slice(5) + ':' + r.querySelector('[data-testid="bonus-race-score"]')!.textContent);

beforeEach(async () => {
  vi.useFakeTimers({ now: T0 });
  db = createMemoryDb();
  await seedTie(db, EVENT, [77, 77, 55, 55, 55]);
  await syncBonusOffer(db, EVENT);
  render(<BonusRace db={db} eventId={EVENT} />);
  await startBonusRound(db, EVENT);
  await wait(5100);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('BonusRace', () => {
  it('names the saved length of the round while the teams are called (T91)', async () => {
    cleanup();
    db = createMemoryDb();
    await seedTie(db, EVENT, [9, 9, 5]);
    await db.set('events/' + EVENT + '/settings/timers', { timers: [{ id: 'bonus', label: 'Bonus round', seconds: 12 }] });
    await syncBonusOffer(db, EVENT);
    render(<BonusRace db={db} eventId={EVENT} />);
    await wait(50);
    expect(screen.getByText('12 seconds, one tap per question, all teams start at 0')).toBeInTheDocument();
  });

  it('starts at 0, then sorts by score; equal scores keep their order, and a score can go below 0', async () => {
    expect(rows()).toEqual(['1:0', '2:0', '3:0', '4:0', '5:0']);
    await live({ 'team-4': score(1, 0), 'team-1': score(0, 1) });
    expect(rows()).toEqual(['4:3', '2:0', '3:0', '5:0', '1:-1']);
    expect(screen.getAllByTestId('bonus-race-change').map((c) => c.textContent)).toEqual(['-1', '+3']);
    await live({ 'team-2': score(1, 0) });
    expect(rows()).toEqual(['4:3', '2:3', '3:0', '5:0', '1:-1']);
    await wait(1000);
    expect(screen.queryAllByTestId('bonus-race-change')).toHaveLength(0);
  });

  it('ends in the right order after many quick changes, and rows never move in the page', async () => {
    const inPage = () => screen.getAllByTestId('bonus-race-row').map((r) => r.dataset.team);
    const before = inPage();
    for (let n = 1; n <= 12; n++) {
      await live({ 'team-1': score(n, 0), 'team-2': score(n + (n % 2), 1), 'team-3': score(0, n), 'team-4': score(n - 1, 0) });
    }
    expect(rows()).toEqual(['1:36', '2:35', '4:33', '5:0', '3:-12']);
    expect(inPage()).toEqual(before);
  });

  it('shows nothing about questions, answers, the tied place or the totals', async () => {
    await live({ 'team-1': score(2, 1) });
    expect(document.body.innerHTML).not.toMatch(/Made-up|Pick |1st|3rd|place|77|55/);
  });

  it('says "Catching up" when nothing arrives for 5 seconds', async () => {
    await live({ 'team-1': score(1, 0) });
    await wait(4000);
    expect(screen.queryByText('Catching up…')).toBeNull();
    await wait(1500);
    expect(screen.getByText('Catching up…')).toBeInTheDocument();
    await live({ 'team-1': score(2, 0) });
    expect(screen.queryByText('Catching up…')).toBeNull();
  });

  it('freezes at 0:00 while late answers count, then shows the final order', async () => {
    const { roundId, opensAt, endsAt } = await state();
    await live({ 'team-1': score(1, 0) });
    await wait(endsAt! - Date.now() + 100);
    expect(screen.getByTestId('bonus-race-time-up')).toHaveTextContent('Time!');
    for (const [n, choice] of ['A', 'B', 'D'].entries()) {
      await db.set(bonusTeamAnswersPath(EVENT, roundId!, 'team-2') + '/' + n, { choice, at: opensAt! + 58_000 + n });
    }
    await live({ 'team-2': score(2, 1) });
    expect(rows()[0]).toBe('1:3');
    await wait(5000);
    await act(async () => void (await finishBonusRound(db, EVENT)));
    await wait(100);
    expect(rows()[0]).toBe('2:5');
    expect(screen.getByTestId('bonus-race')).toHaveTextContent('2 right, 1 wrong');
    expect(document.body.textContent).not.toMatch(/1st|place/);
  });
});

describe('automaticView', () => {
  const view = (bonus: object, rest: object = {}) =>
    automaticView({ emojiStatus: 'closed', feudStatus: 'closed', verseStatus: 'closed', winners: null, bonus, ...rest });

  it('shows the round while it runs, and the call or the result only when the host wants it', () => {
    expect(view({ status: 'running' })).toBe('bonus');
    expect(view({ status: 'offered' })).toBe('leaderboard');
    expect(view({ status: 'offered', onScreen: true })).toBe('bonus');
    expect(view({ status: 'done', onScreen: true })).toBe('bonus');
    expect(view({ status: 'done' })).toBe('leaderboard');
    expect(view({ status: 'skipped', onScreen: true })).toBe('leaderboard');
    expect(view({ status: 'done', onScreen: true }, { winners: { step: 'prepared' } })).toBe('winners');
  });
});
