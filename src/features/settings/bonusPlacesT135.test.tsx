import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eventPath } from '../../lib/db/event';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { markUnlocked } from '../auth/pin';
import { bonusGamePath, bonusPlacesPath, readBonusState } from '../bonus-host/bonusData';
import { startBonusRound, syncBonusOffer } from '../bonus-host/bonusGame';
import { startBonusRunner } from '../bonus-host/bonusRunner';
import { seedTie } from '../bonus-host/bonusTestKit';
import { prepare } from '../winners/winnersGame';
import { publicStateFor, winnersFrozenPath, type FrozenResults } from '../winners/winnersData';
import SettingsPage from './index';

// T135. Fake data only.
const EVENT = 'bonus-places-test';
let db: MemoryDb;

const state = async () => readBonusState(await db.get(bonusGamePath(EVENT)));

beforeEach(async () => {
  sessionStorage.clear();
  db = createMemoryDb();
  // team-4 and team-5 share place 4.
  await seedTie(db, EVENT, [9, 8, 7, 6, 6, 1]);
  await db.set(eventPath('settings/staffPinHash', EVENT), 'fake-hash');
  markUnlocked('fake-hash');
});
afterEach(cleanup);

describe('Bonus round places setting', () => {
  it('is Top 5 by default, and saves Top 3 and Top 5', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <SettingsPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('radio', { name: 'Top 5' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Top 3' }));
    await waitFor(async () => expect(await db.get(bonusPlacesPath(EVENT))).toBe(3));
    expect(screen.getByRole('radio', { name: 'Top 3' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Top 5' }));
    await waitFor(async () => expect(await db.get(bonusPlacesPath(EVENT))).toBe(5));
  });

  it('calls a tie for place 4 with Top 5, and starts the round', async () => {
    await syncBonusOffer(db, EVENT);
    expect((await state()).teamIds.sort()).toEqual(['team-4', 'team-5']);
    expect((await startBonusRound(db, EVENT)).ok).toBe(true);
  });

  it('does not call it with Top 3', async () => {
    await db.set(bonusPlacesPath(EVENT), 3);
    await syncBonusOffer(db, EVENT);
    expect((await state()).status).toBe('closed');
  });

  it('follows the setting by itself while no round runs', async () => {
    const stop = startBonusRunner(db, EVENT);
    await waitFor(async () => expect((await state()).status).toBe('offered'));
    await db.set(bonusPlacesPath(EVENT), 3);
    await waitFor(async () => expect((await state()).status).toBe('closed'));
    await db.set(bonusPlacesPath(EVENT), 5);
    await waitFor(async () => expect((await state()).status).toBe('offered'));
    stop();
  });

  it('gives the tied teams their own places 4 and 5 in the winners top 10', async () => {
    await db.set(bonusGamePath(EVENT), {
      status: 'done',
      roundId: 'r1',
      order: { 'team-4': { total: 6, pos: 2 }, 'team-5': { total: 6, pos: 1 } },
    });
    await prepare(db, EVENT);
    const frozen = (await db.get<FrozenResults>(winnersFrozenPath(EVENT)))!;
    expect(publicStateFor('top10', frozen).top10!.slice(3, 5).map((t) => t.rank)).toEqual([4, 5]);
    expect(frozen.teams.slice(3, 5).map((t) => t.teamId)).toEqual(['team-5', 'team-4']);
  });
});
