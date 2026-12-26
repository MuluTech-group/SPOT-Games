import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { eventPath } from '../../lib/db/event';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import { buildBoardRows } from '../board/boardData';
import { bonusGamePath } from '../bonus-host/bonusData';
import { syncBonusOffer } from '../bonus-host/bonusGame';
import { entry, seedTie } from '../bonus-host/bonusTestKit';
import { teamStanding } from '../team-page/teamPageData';
import WinnersHostPage, { WinnersScreen } from './index';
import { prepare, showNext } from './winnersGame';
import { winnersFrozenPath, type FrozenResults } from './winnersData';

const EVENT = 'bonus-winners-test';
let db: MemoryDb;

const frozen = async () => (await db.get<FrozenResults>(winnersFrozenPath(EVENT)))!.teams;
const order = { 'team-1': { total: 9, pos: 2 }, 'team-2': { total: 9, pos: 1 }, 'team-3': { total: 5, pos: 3 }, 'team-4': { total: 5, pos: 1 }, 'team-5': { total: 5, pos: 1 } };
const played = { status: 'done', roundId: 'r1', order };

beforeEach(async () => {
  db = createMemoryDb();
  await seedTie(db, EVENT, [9, 9, 5, 5, 5]);
  const hash = await hashPin('2468');
  await db.update(eventPath('settings', EVENT), { staffPinHash: hash });
  sessionStorage.clear();
  markUnlocked(hash);
});

const openHost = () =>
  render(
    <MemoryRouter initialEntries={['/host/winners']}>
      <Routes>
        <Route path="/host/winners" element={<WinnersHostPage db={db} eventId={EVENT} />} />
        <Route path="/host/bonus" element={<p>Bonus page</p>} />
      </Routes>
    </MemoryRouter>,
  );

describe('winners after the bonus round', () => {
  it('breaks two ties at once: own places, same points, a mark beside each team', async () => {
    await db.set(bonusGamePath(EVENT), played);
    await prepare(db, EVENT);
    expect((await frozen()).map((t) => [t.teamId, t.rank, t.points, t.tieBreak])).toEqual([
      ['team-2', 1, 9, true],
      ['team-1', 2, 9, true],
      ['team-4', 3, 5, true],
      ['team-5', 3, 5, true],
      ['team-3', 5, 5, true],
    ]);
  });

  it('gives the same winners as before without a round', async () => {
    await prepare(db, EVENT);
    expect((await frozen()).map((t) => [t.teamId, t.rank, 'tieBreak' in t])).toEqual([
      ['team-1', 1, false],
      ['team-2', 1, false],
      ['team-3', 3, false],
      ['team-4', 3, false],
      ['team-5', 3, false],
    ]);
  });

  it('shows "tie breaker" in the table and in the reveal, and each place has its own step', async () => {
    await db.set(bonusGamePath(EVENT), played);
    openHost();
    // The table shows places 1 to 3, and place 3 is shared here.
    await waitFor(() => expect(screen.getAllByText('tie breaker')).toHaveLength(4));
    await prepare(db, EVENT);
    await showNext(db, EVENT);
    const show = render(<WinnersScreen db={db} eventId={EVENT} />);
    const third = await within(show.container).findByTestId('winners-place-3');
    expect(third).toHaveTextContent('5 points · tie breaker');
    await showNext(db, EVENT);
    expect(await within(show.container).findByTestId('winners-place-2')).toHaveTextContent('Red-1');
  });

  it('asks before sharing a place that is still tied', async () => {
    await syncBonusOffer(db, EVENT);
    const user = userEvent.setup();
    openHost();
    const button = await screen.findByRole('button', { name: 'Prepare' });
    await waitFor(() => expect(screen.getAllByText(/Red-1/).length).toBeGreaterThan(0));
    await user.click(button);
    const question = await screen.findByTestId('winners-tie-question');
    expect(question).toHaveTextContent('Teams are tied. Play the bonus round?');
    expect(await db.get(winnersFrozenPath(EVENT))).toBeNull();
    await user.click(within(question).getByRole('button', { name: 'Share the place' }));
    await waitFor(async () => expect(await db.get(winnersFrozenPath(EVENT))).not.toBeNull());
    expect((await frozen()).slice(0, 2).map((t) => t.rank)).toEqual([1, 1]);
  });

  it('goes to the bonus round from the question', async () => {
    await syncBonusOffer(db, EVENT);
    const user = userEvent.setup();
    openHost();
    await user.click(await screen.findByRole('button', { name: 'Prepare' }));
    await user.click(await screen.findByRole('button', { name: 'Go to the bonus round' }));
    expect(await screen.findByText('Bonus page')).toBeInTheDocument();
    expect(await db.get(bonusGamePath(EVENT) + '/onScreen')).toBe(true);
  });

  it('does not ask after a skip', async () => {
    await db.set(bonusGamePath(EVENT), { status: 'skipped', roundId: 'r1' });
    const user = userEvent.setup();
    openHost();
    await user.click(await screen.findByRole('button', { name: 'Prepare' }));
    await waitFor(async () => expect(await db.get(winnersFrozenPath(EVENT))).not.toBeNull());
  });

  it('a score that changes after the round: the page says so, and the places follow the totals', async () => {
    await db.set(bonusGamePath(EVENT), played);
    await db.set(eventPath('scoreLog/s1', EVENT), entry('team-1', 10));
    openHost();
    expect(await screen.findByTestId('winners-bonus-stale')).toHaveTextContent('A score changed after the bonus round');
    await prepare(db, EVENT);
    expect((await frozen()).slice(0, 3).map((t) => [t.teamId, t.rank])).toEqual([
      ['team-1', 1],
      ['team-2', 2],
      ['team-4', 3],
    ]);
  });
});

describe('every page agrees', () => {
  it('the leaderboard and the team page use the order of the round', async () => {
    const teams = await db.get<Record<string, Team>>(eventPath('teams', EVENT));
    const log = await db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', EVENT));
    expect(buildBoardRows(teams, log, null, null, order).map((r) => [r.teamId, r.rank])).toEqual([
      ['team-2', 1],
      ['team-1', 2],
      ['team-4', 3],
      ['team-5', 3],
      ['team-3', 5],
    ]);
    expect(teamStanding(teams, log, 'team-1', order).rank).toBe(2);
    expect(teamStanding(teams, log, 'team-1').rank).toBe(1);
  });
});
