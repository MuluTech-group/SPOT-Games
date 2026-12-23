import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings } from '../../lib/domain/seed';
import { addGuest, createTeam, removeGuest, renameGuest, restoreGuest, retireTeam, setLeader } from '../../lib/domain/teams';
import type { Guest, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';

const base = 'events/' + EVENT_ID;
const blue = { id: 'blue', name: 'Blue', hex: '#1d4ed8' };

async function unlock() {
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

function open() {
  return render(
    <MemoryRouter initialEntries={['/checkin']}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

const guests = async () => (await db.get<Record<string, Guest>>(base + '/guests')) ?? {};
const teams = async () => (await db.get<Record<string, Team>>(base + '/teams')) ?? {};

let teamA: string;
let teamB: string;
let ids: Record<string, string>;

beforeEach(async () => {
  sessionStorage.clear();
  await db.set('events', null);
  await db.set(base + '/settings', { ...defaultSettings(), teamSize: 10 });
  await unlock();
  teamA = (await createTeam(db, blue, EVENT_ID)).teamId;
  teamB = (await createTeam(db, blue, EVENT_ID)).teamId;
  ids = {};
  for (const [name, team] of [
    ['Demo Leader', teamA],
    ['Demo Member', teamA],
    ['Demo Other', teamB],
  ] as const) {
    ids[name] = (await addGuest(db, name, team)).guestId;
  }
  await setLeader(db, teamA, ids['Demo Leader']);
});

describe('check-in corrections: domain', () => {
  it('renames a guest and warns about a duplicate name', async () => {
    const r = await renameGuest(db, ids['Demo Member'], '  Demo   Other ', EVENT_ID);
    expect(r.possibleDuplicate).toBe(true);
    expect((await guests())[ids['Demo Member']].fullName).toBe('Demo Other');
    const same = await renameGuest(db, ids['Demo Member'], 'Demo Member', EVENT_ID);
    expect(same.possibleDuplicate).toBe(false);
  });

  it('removes a guest to removedGuests and undo puts them back', async () => {
    const r = await removeGuest(db, ids['Demo Other'], EVENT_ID, 123);
    expect(r.wasLeader).toBe(false);
    expect((await guests())[ids['Demo Other']]).toBeUndefined();
    const removed = await db.get<Guest & { removedAt: number }>(base + '/removedGuests/' + ids['Demo Other']);
    expect(removed?.fullName).toBe('Demo Other');
    expect(removed?.removedAt).toBe(123);
    expect(await restoreGuest(db, ids['Demo Other'], EVENT_ID)).toBe(true);
    expect((await guests())[ids['Demo Other']].teamId).toBe(teamB);
    expect(await db.get(base + '/removedGuests/' + ids['Demo Other'])).toBeNull();
  });

  it('removing a leader clears the team leader, and undo makes them leader again', async () => {
    const r = await removeGuest(db, ids['Demo Leader'], EVENT_ID);
    expect(r.wasLeader).toBe(true);
    expect((await teams())[teamA].leaderGuestId ?? null).toBeNull();
    await restoreGuest(db, ids['Demo Leader'], EVENT_ID);
    expect((await teams())[teamA].leaderGuestId).toBe(ids['Demo Leader']);
    expect((await guests())[ids['Demo Leader']].isLeader).toBe(true);
  });

  it('retires an empty team, and refuses a team with members or scores', async () => {
    await expect(retireTeam(db, teamA, EVENT_ID)).rejects.toThrow(/members/);
    await removeGuest(db, ids['Demo Other'], EVENT_ID);
    await db.set(base + '/scoreLog/x1', {
      teamId: teamB,
      points: 1,
      categoryId: 'bonus',
      activityId: 'manual',
      reason: 'Demo',
      at: 1,
      byRole: 'staff',
      undone: false,
      undoOf: null,
    });
    await expect(retireTeam(db, teamB, EVENT_ID)).rejects.toThrow(/score/);
    await db.set(base + '/scoreLog', null);
    await retireTeam(db, teamB, EVENT_ID, 55);
    expect((await teams())[teamB]).toBeUndefined();
    expect((await db.get<Team & { removedAt: number }>(base + '/removedTeams/' + teamB))?.removedAt).toBe(55);
  });
});

describe('check-in corrections: page', () => {
  it('renames, removes with confirm, and undoes from the guest list', async () => {
    const user = userEvent.setup();
    open();
    const row = await screen.findByTestId('guest-' + ids['Demo Member']);
    await user.click(within(row).getByRole('button', { name: 'Rename' }));
    const input = within(row).getByLabelText('New name for Demo Member');
    await user.clear(input);
    await user.type(input, 'Demo Other');
    await user.click(within(row).getByRole('button', { name: 'Save name' }));
    await waitFor(async () => expect((await guests())[ids['Demo Member']].fullName).toBe('Demo Other'));
    expect(await screen.findByText(/another guest has the same name/)).toBeInTheDocument();

    const leaderRow = screen.getByTestId('guest-' + ids['Demo Leader']);
    await user.click(within(leaderRow).getByRole('button', { name: 'Remove' }));
    expect((await guests())[ids['Demo Leader']]).toBeDefined();
    await user.click(within(leaderRow).getByRole('button', { name: 'Yes, remove' }));
    await waitFor(async () => expect((await guests())[ids['Demo Leader']]).toBeUndefined());
    expect(await screen.findByText(/a new leader is needed/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('guest-' + ids['Demo Leader'])).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Undo removal of Demo Leader' }));
    await waitFor(async () => expect((await guests())[ids['Demo Leader']]).toBeDefined());
    expect(await screen.findByTestId('guest-' + ids['Demo Leader'])).toBeInTheDocument();
  });

  it('retires an empty team with a confirm', async () => {
    const user = userEvent.setup();
    await removeGuest(db, ids['Demo Other'], EVENT_ID);
    open();
    const teamName = (await teams())[teamB].name;
    expect(screen.queryByRole('button', { name: 'Retire empty team ' + (await teams())[teamA].name })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Retire empty team ' + teamName }));
    await user.click(screen.getByRole('button', { name: 'Yes, retire' }));
    await waitFor(async () => expect((await teams())[teamB]).toBeUndefined());
  });

  it('shows at most 50 guests until Show all or a search', async () => {
    const user = userEvent.setup();
    for (let i = 0; i < 60; i++) await addGuest(db, 'Demo Guest ' + String(i).padStart(2, '0'), teamB);
    open();
    const list = await screen.findByTestId('guest-list');
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(50));
    await user.click(screen.getByRole('button', { name: 'Show all' }));
    await waitFor(() => expect(within(screen.getByTestId('guest-list')).getAllByRole('listitem')).toHaveLength(63));
  });
});
