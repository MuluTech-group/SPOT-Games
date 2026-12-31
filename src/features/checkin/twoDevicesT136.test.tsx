import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings } from '../../lib/domain/seed';
import { TeamFullError, addGuests, createTeam } from '../../lib/domain/teams';
import type { Guest, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';

const base = 'events/' + EVENT_ID;
const RED = { id: 'red', name: 'Red', hex: '#b91c1c' };

const teams = async () => (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
const guests = async () => Object.values((await db.get<Record<string, Guest>>(base + '/guests')) ?? {});
const sizeOf = async (teamId: string) => (await guests()).filter((g) => g.teamId === teamId).length;

function open() {
  const { container } = render(
    <MemoryRouter initialEntries={['/checkin']}>
      <AppRoutes />
    </MemoryRouter>,
  );
  return within(container);
}

beforeEach(async () => {
  sessionStorage.clear();
  await db.set('events', null);
  const hash = await hashPin('2468');
  await db.set(base + '/settings', { ...defaultSettings(), teamSize: 5, staffPinHash: hash });
  markUnlocked(hash);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('check-in on two devices at the same moment (#348)', () => {
  it('two groups of 5 saved together get two teams, each with its own leader', async () => {
    // A slow network: the guests are saved a moment after their new team.
    const run = db.runTransaction.bind(db);
    vi.spyOn(db, 'runTransaction').mockImplementation(async (path, update) => {
      if (path.endsWith('/guests')) await new Promise((done) => setTimeout(done, 100));
      return run(path, update);
    });
    const devices = [open(), open()];
    for (const [d, page] of devices.entries()) {
      await page.findByRole('button', { name: 'Check in' });
      for (let i = 1; i < 5; i++) fireEvent.click(page.getByRole('button', { name: 'Add another' }));
      for (let i = 1; i <= 5; i++) {
        fireEvent.change(page.getByLabelText(i === 1 ? 'Full name' : 'Full name ' + i), { target: { value: 'Group ' + d + ' Guest ' + i } });
      }
      fireEvent.click(page.getAllByRole('checkbox', { name: 'Team leader' })[0]);
      expect(page.getByTestId('suggestion')).toHaveTextContent('new team');
    }
    fireEvent.click(devices[0].getByRole('button', { name: 'Check in' }));
    // The second press comes when the first team exists and has nobody in it yet.
    await waitFor(async () => expect(Object.keys(await teams())).toHaveLength(1), { interval: 1 });
    await devices[1].findByRole('radio', { name: /^Red-1 0\/5/ });
    fireEvent.click(devices[1].getByRole('button', { name: 'Check in' }));

    await waitFor(async () => expect((await guests()).filter((g) => g.isLeader)).toHaveLength(2));
    const all = await guests();
    const saved = Object.entries(await teams());
    expect(saved).toHaveLength(2);
    for (const [id, team] of saved) {
      const members = all.filter((g) => g.teamId === id);
      expect(members).toHaveLength(5);
      expect(new Set(members.map((g) => g.fullName.slice(0, 7))).size).toBe(1);
      expect(team.leaderGuestId).toBeTruthy();
    }
  });

  it('never suggests a team without members, but staff can pick it', async () => {
    const user = userEvent.setup();
    const { teamId } = await createTeam(db, RED, EVENT_ID);
    open();
    const empty = await screen.findByRole('radio', { name: /^Red-1 0\/5/ });
    expect(screen.getByTestId('suggestion')).toHaveTextContent('Suggested: new team');
    await user.click(empty);
    await user.type(screen.getByLabelText('Full name'), 'Hand Picked');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(async () => expect(await sizeOf(teamId)).toBe(1));
  });

  it('keeps "New team" when staff click it while it is the suggestion', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('radio', { name: /^New team/ }));
    const { teamId } = await createTeam(db, RED, EVENT_ID);
    await addGuests(db, ['Other Device'], teamId, EVENT_ID);
    await waitFor(() => expect(screen.getByTestId('suggestion')).toHaveTextContent('Red-1'));
    expect(screen.getByRole('radio', { name: /^New team/ })).toBeChecked();
  });

  it('two groups that only fit a suggested team alone never fill it over the team size', async () => {
    const { teamId } = await createTeam(db, RED, EVENT_ID);
    await addGuests(db, ['First One', 'First Two'], teamId, EVENT_ID);
    const results = await Promise.allSettled([
      addGuests(db, ['Second One', 'Second Two'], teamId, EVENT_ID, 5),
      addGuests(db, ['Third One', 'Third Two'], teamId, EVENT_ID, 5),
    ]);
    const refused = results.filter((r) => r.status === 'rejected');
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toBeInstanceOf(TeamFullError);
    expect(await sizeOf(teamId)).toBe(4);
  });

  it('a team picked by hand may still go over the team size', async () => {
    const user = userEvent.setup();
    const { teamId } = await createTeam(db, RED, EVENT_ID);
    await addGuests(db, ['A One', 'A Two', 'A Three', 'A Four', 'A Five'], teamId, EVENT_ID);
    open();
    await user.click(await screen.findByRole('radio', { name: /^Red-1 5\/5/ }));
    await user.type(screen.getByLabelText('Full name'), 'Number Six');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(async () => expect(await sizeOf(teamId)).toBe(6));
  });
});
