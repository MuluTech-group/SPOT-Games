import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings } from '../../lib/domain/seed';
import { readFileSync } from 'node:fs';
import { addGuest, createTeam, moveGuest, removeGuest, renameGuest, restoreGuest, retireTeam, setLeader } from '../../lib/domain/teams';
import type { Db } from '../../lib/db/types';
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
  it('renames a guest, and refuses the name of another guest', async () => {
    await expect(renameGuest(db, ids['Demo Member'], '  demo   Other ', EVENT_ID)).rejects.toThrow('"demo Other" is already checked in (Blue-2).');
    expect((await guests())[ids['Demo Member']].fullName).toBe('Demo Member');
    // Their own name in other capitals is fine.
    await renameGuest(db, ids['Demo Member'], ' DEMO  Member', EVENT_ID);
    expect((await guests())[ids['Demo Member']].fullName).toBe('DEMO Member');
  });

  it('a removed guest whose name was given away comes back only with a new name', async () => {
    const id = ids['Demo Other'];
    await removeGuest(db, id, EVENT_ID);
    await addGuest(db, 'demo other', teamA);
    await expect(restoreGuest(db, id, EVENT_ID)).rejects.toThrow('is already checked in');
    expect((await guests())[id]).toBeUndefined();
    expect(await db.get(base + '/removedGuests/' + id)).not.toBeNull();
    expect((await restoreGuest(db, id, EVENT_ID, 'Demo B. Other')).restored).toBe(true);
    expect((await guests())[id].fullName).toBe('Demo B. Other');
    expect(await db.get(base + '/removedGuests/' + id)).toBeNull();
  });

  it('removes a guest to removedGuests and undo puts them back', async () => {
    const r = await removeGuest(db, ids['Demo Other'], EVENT_ID, 123);
    expect(r.wasLeader).toBe(false);
    expect((await guests())[ids['Demo Other']]).toBeUndefined();
    const removed = await db.get<Guest & { removedAt: number }>(base + '/removedGuests/' + ids['Demo Other']);
    expect(removed?.fullName).toBe('Demo Other');
    expect(removed?.removedAt).toBe(123);
    expect(await restoreGuest(db, ids['Demo Other'], EVENT_ID)).toEqual({ restored: true, wasLeader: false, teamId: teamB });
    expect((await guests())[ids['Demo Other']].teamId).toBe(teamB);
    expect(await db.get(base + '/removedGuests/' + ids['Demo Other'])).toBeNull();
  });

  it('removing a leader clears the team leader, and undo puts them back as a normal member, never as leader', async () => {
    const r = await removeGuest(db, ids['Demo Leader'], EVENT_ID);
    expect(r.wasLeader).toBe(true);
    expect((await teams())[teamA].leaderGuestId ?? null).toBeNull();
    const back = await restoreGuest(db, ids['Demo Leader'], EVENT_ID);
    expect(back).toEqual({ restored: true, wasLeader: true, teamId: teamA });
    expect((await guests())[ids['Demo Leader']].teamId).toBe(teamA);
    expect((await guests())[ids['Demo Leader']].isLeader).toBe(false);
    expect((await teams())[teamA].leaderGuestId ?? null).toBeNull();
    // Staff can choose the leader again with the leader button.
    await setLeader(db, teamA, ids['Demo Leader']);
    expect((await teams())[teamA].leaderGuestId).toBe(ids['Demo Leader']);
  });

  it('undo of a former leader does not take the leader role from a new leader', async () => {
    await removeGuest(db, ids['Demo Leader'], EVENT_ID);
    await setLeader(db, teamA, ids['Demo Member']);
    await restoreGuest(db, ids['Demo Leader'], EVENT_ID);
    expect((await teams())[teamA].leaderGuestId).toBe(ids['Demo Member']);
    expect((await guests())[ids['Demo Leader']].isLeader).toBe(false);
  });

  it('undo never writes under teams/', async () => {
    await removeGuest(db, ids['Demo Leader'], EVENT_ID);
    const written: string[] = [];
    const spy: Db = {
      ...recordingDb([]),
      update: (path, values) => {
        for (const k of Object.keys(values)) written.push((path + '/' + k).replace(/^\/+/, ''));
        return db.update(path, values);
      },
      set: (path, value) => {
        written.push(path.replace(/^\/+/, ''));
        return db.set(path, value);
      },
    };
    await restoreGuest(spy, ids['Demo Leader'], EVENT_ID);
    expect(written.length).toBeGreaterThan(0);
    for (const p of written) {
      expect(p === base || p.startsWith(base + '/teams'), 'wrote ' + p).toBe(false);
      expect(p === 'events' || p.startsWith('events/'), 'wrote outside the event? ' + p).toBe(true);
    }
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
    await user.type(input, 'Demo Renamed');
    await user.click(within(row).getByRole('button', { name: 'Save name' }));
    await waitFor(async () => expect((await guests())[ids['Demo Member']].fullName).toBe('Demo Renamed'));
    expect(await screen.findByText('Renamed to Demo Renamed.')).toBeInTheDocument();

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
    // A former leader comes back as a normal member, and staff are told so.
    expect(await screen.findByText('Demo Leader was put back. Choose the leader again if needed.')).toBeInTheDocument();
    expect((await guests())[ids['Demo Leader']].isLeader).toBe(false);
    expect((await teams())[teamA].leaderGuestId ?? null).toBeNull();
    const backRow = screen.getByTestId('guest-' + ids['Demo Leader']);
    expect(within(backRow).queryByText('Leader')).toBeNull();
    expect(within(backRow).getByRole('button', { name: 'Make leader' })).toBeInTheDocument();
  });

  it('undo of a non-leader says "{name} was put back."', async () => {
    const user = userEvent.setup();
    open();
    const row = await screen.findByTestId('guest-' + ids['Demo Other']);
    await user.click(within(row).getByRole('button', { name: 'Remove' }));
    await user.click(within(row).getByRole('button', { name: 'Yes, remove' }));
    await user.click(await screen.findByRole('button', { name: 'Undo removal of Demo Other' }));
    expect(await screen.findByText('Demo Other was put back.')).toBeInTheDocument();
    expect((await guests())[ids['Demo Other']].teamId).toBe(teamB);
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

async function assertEveryGuestOnExistingTeam() {
  const [g, t] = await Promise.all([guests(), teams()]);
  for (const guest of Object.values(g)) {
    if (guest.teamId) expect(t[guest.teamId], guest.fullName + ' points at missing team ' + guest.teamId).toBeDefined();
  }
}

describe('check-in corrections: review fixes', () => {
  it('never leaves a guest on a retired team when retireTeam and addGuest run at the same moment', async () => {
    for (let i = 0; i < 10; i++) {
      const green = (await createTeam(db, { id: 'green', name: 'Green', hex: '#15803d' }, EVENT_ID)).teamId;
      const results = await Promise.allSettled([retireTeam(db, green, EVENT_ID), addGuest(db, 'Test Guest A ' + i, green)]);
      // Both write first and check after: at least one sees the other. The worst case is both refused, never both succeeding.
      expect(results.filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(1);
      await assertEveryGuestOnExistingTeam();
      const added = Object.values(await guests()).find((g) => g.fullName === 'Test Guest A ' + i);
      if (added) {
        // The add succeeded, so the team must still exist and hold the guest.
        expect(results[1].status).toBe('fulfilled');
        expect((await teams())[green]).toBeDefined();
        expect(added.teamId).toBe(green);
      }
    }
  });

  it('never leaves a guest on a retired team when retireTeam and moveGuest run at the same moment', async () => {
    for (let i = 0; i < 10; i++) {
      const yellow = (await createTeam(db, { id: 'yellow', name: 'Yellow', hex: '#eab308' }, EVENT_ID)).teamId;
      const mover = (await addGuest(db, 'Test Guest 2 ' + i, teamB)).guestId;
      const results = await Promise.allSettled([retireTeam(db, yellow, EVENT_ID), moveGuest(db, mover, yellow)]);
      // See the addGuest race above: at most one of the two succeeds.
      expect(results.filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(1);
      await assertEveryGuestOnExistingTeam();
      const after = (await guests())[mover].teamId;
      if (results[1].status === 'fulfilled') expect(after).toBe(yellow);
      else expect(after).toBe(teamB);
      if (after === yellow) expect((await teams())[yellow]).toBeDefined();
    }
  });

  it('refuses to add or move a guest onto a team that was already retired', async () => {
    await removeGuest(db, ids['Demo Other'], EVENT_ID);
    await retireTeam(db, teamB, EVENT_ID);
    await expect(addGuest(db, 'Late Guest', teamB)).rejects.toThrow(/retired/);
    await expect(moveGuest(db, ids['Demo Member'], teamB)).rejects.toThrow(/retired/);
    expect((await guests())[ids['Demo Member']].teamId).toBe(teamA);
    await assertEveryGuestOnExistingTeam();
  });

  it('does not reuse a retired team number or code when creating a new team of the same color', async () => {
    const b6 = await createTeam(db, blue, EVENT_ID);
    expect(b6.team.name).toBe('Blue-3');
    await retireTeam(db, b6.teamId, EVENT_ID);
    const next = await createTeam(db, blue, EVENT_ID);
    expect(next.team.name).toBe('Blue-4');
    expect(next.team.number).toBe(4);
    expect(next.team.code).not.toBe(b6.team.code);
  });

  it('does not save a rename to a taken name, ignoring case and spaces, excluding the guest itself', async () => {
    const user = userEvent.setup();
    open();
    const row = await screen.findByTestId('guest-' + ids['Demo Member']);
    await user.click(within(row).getByRole('button', { name: 'Rename' }));
    const input = within(row).getByLabelText('New name for Demo Member');
    await user.clear(input);
    await user.type(input, 'DEMO   other');
    expect(await within(row).findByText(/"DEMO other" is already checked in \(Blue-2\)/)).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Save name' })).toBeDisabled();
    await user.clear(input);
    await user.type(input, 'demo member');
    expect(within(row).queryByText(/already checked in/)).toBeNull();
    expect((await guests())[ids['Demo Member']].fullName).toBe('Demo Member');
  });

  it('asks for a new name when an undo finds the name taken', async () => {
    const user = userEvent.setup();
    open();
    const row = await screen.findByTestId('guest-' + ids['Demo Other']);
    await user.click(within(row).getByRole('button', { name: 'Remove' }));
    await user.click(within(row).getByRole('button', { name: 'Yes, remove' }));
    await screen.findByRole('button', { name: 'Undo removal of Demo Other' });
    await act(async () => void (await addGuest(db, 'Demo Other', teamA)));
    const input = await screen.findByLabelText('To undo the removal of Demo Other, enter a different name');
    expect(screen.getByRole('button', { name: 'Put back' })).toBeDisabled();
    await user.clear(input);
    await user.type(input, 'Demo B. Other');
    await user.click(screen.getByRole('button', { name: 'Put back' }));
    expect(await screen.findByText('Demo B. Other was put back.')).toBeInTheDocument();
    expect((await guests())[ids['Demo Other']].fullName).toBe('Demo B. Other');
  });

  it('marks guests who already share a name until one is changed', async () => {
    await db.set(base + '/guests/old-1', { fullName: 'demo  member', teamId: teamB, isLeader: false, checkedInAt: 1 });
    open();
    expect(await screen.findByTestId('same-names')).toHaveTextContent('Same name, please edit: demo member (2 guests)');
    for (const id of ['old-1', ids['Demo Member']]) expect(screen.getByTestId('guest-' + id)).toHaveTextContent('Same name, please edit');
    await act(async () => renameGuest(db, 'old-1', 'Demo C. Member', EVENT_ID));
    await waitFor(() => expect(screen.queryByTestId('same-names')).toBeNull());
    expect(screen.queryByText('Same name, please edit')).toBeNull();
  });

  it('keeps "Undo removal of ..." after leaving /checkin and coming back', async () => {
    const user = userEvent.setup();
    const view = render(
      <MemoryRouter initialEntries={['/checkin']}>
        <Link to="/host">Go host</Link>
        <Link to="/checkin">Go checkin</Link>
        <AppRoutes />
      </MemoryRouter>,
    );
    const row = await screen.findByTestId('guest-' + ids['Demo Other']);
    await user.click(within(row).getByRole('button', { name: 'Remove' }));
    await user.click(within(row).getByRole('button', { name: 'Yes, remove' }));
    expect(await screen.findByRole('button', { name: 'Undo removal of Demo Other' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Go host' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Check-in' })).toBeNull());
    await user.click(screen.getByRole('link', { name: 'Go checkin' }));
    const undo = await screen.findByRole('button', { name: 'Undo removal of Demo Other' });
    await user.click(undo);
    await waitFor(async () => expect((await guests())[ids['Demo Other']]).toBeDefined());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Undo removal of Demo Other' })).toBeNull());

    // Unmount and remount: a guest already put back is not offered again.
    view.unmount();
    open();
    await screen.findByTestId('guest-' + ids['Demo Other']);
    expect(screen.queryByRole('button', { name: /Undo removal of/ })).toBeNull();
  });

  it('does not offer undo after remount when the removed record no longer exists', async () => {
    await removeGuest(db, ids['Demo Other'], EVENT_ID);
    sessionStorage.setItem('spot-checkin-last-removed:' + EVENT_ID, JSON.stringify({ id: ids['Demo Other'], name: 'Demo Other' }));
    await restoreGuest(db, ids['Demo Other'], EVENT_ID);
    open();
    await screen.findByTestId('guest-' + ids['Demo Other']);
    expect(screen.queryByRole('button', { name: /Undo removal of/ })).toBeNull();
  });
});

/** Records every path a transaction is started on. */
function recordingDb(paths: string[]): Db {
  return {
    get: (path) => db.get(path),
    set: (path, value) => db.set(path, value),
    update: (path, values) => db.update(path, values),
    push: (path, value) => db.push(path, value),
    subscribe: (path, listener) => db.subscribe(path, listener),
    runTransaction: (path, updater) => {
      paths.push(path.replace(/\/+$/, ''));
      return db.runTransaction(path, updater);
    },
    subscribeConnection: (listener) => db.subscribeConnection(listener),
    now: () => db.now(),
  };
}

describe('check-in corrections: no transactions on the whole event', () => {
  it('no function in teams.ts starts a transaction on events/{eventId} itself', async () => {
    const paths: string[] = [];
    const rec = recordingDb(paths);
    const t = (await createTeam(rec, blue, EVENT_ID)).teamId;
    const g = (await addGuest(rec, 'Demo Extra', t)).guestId;
    await moveGuest(rec, g, teamB);
    await moveGuest(rec, g, t);
    await setLeader(rec, t, g);
    await renameGuest(rec, g, 'Demo Extra Renamed', EVENT_ID);
    await removeGuest(rec, g, EVENT_ID);
    await restoreGuest(rec, g, EVENT_ID);
    await removeGuest(rec, g, EVENT_ID);
    await retireTeam(rec, t, EVENT_ID);
    expect(paths.length).toBeGreaterThan(0);
    for (const p of paths) {
      expect(p, 'transaction on ' + p).not.toBe(base);
      expect(p, 'transaction on ' + p).not.toBe('events');
    }
    // Static check too, so a function not exercised above cannot hide one.
    const source = readFileSync('src/lib/domain/teams.ts', 'utf8');
    const calls = [...source.matchAll(/runTransaction[^(]*\(\s*([^,]+),/g)].map((m) => m[1].trim());
    expect(calls.length).toBeGreaterThan(0);
    for (const arg of calls) {
      expect(arg).not.toMatch(/^`events\/\$\{[^}]+\}`$/);
      expect(arg).not.toMatch(/^(base|eventBase\([^)]*\))$/);
      expect(arg).not.toBe("'events'");
    }
  });

  it('never leaves a guest on a retired team when retireTeam and restoreGuest (undo) run at the same moment', async () => {
    for (let i = 0; i < 10; i++) {
      const white = (await createTeam(db, { id: 'white', name: 'White', hex: '#f8fafc' }, EVENT_ID)).teamId;
      const g = (await addGuest(db, 'Test Guest C ' + i, white)).guestId;
      await removeGuest(db, g, EVENT_ID);
      await Promise.allSettled([retireTeam(db, white, EVENT_ID), restoreGuest(db, g, EVENT_ID)]);
      expect((await guests())[g]).toBeDefined();
      await assertEveryGuestOnExistingTeam();
      const after = (await guests())[g].teamId;
      // Undo may bring the guest back on the team, or without a team if the team was retired meanwhile.
      expect([white, '']).toContain(after);
      if (after === white) expect((await teams())[white]).toBeDefined();
    }
  });

  it('never recreates a ghost team or leaves a former leader on a retired team when retireTeam and undo of a former leader race', async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 10; i++) {
      const white = (await createTeam(db, { id: 'white', name: 'White', hex: '#f8fafc' }, EVENT_ID)).teamId;
      const g = (await addGuest(db, 'Test Leader C ' + i, white)).guestId;
      await setLeader(db, white, g);
      await removeGuest(db, g, EVENT_ID);
      // Delay undo's write so the retire can finish in between.
      const delayed: Db = {
        ...recordingDb([]),
        update: async (path, values) => {
          await tick();
          await tick();
          return db.update(path, values);
        },
      };
      const results = await Promise.allSettled([restoreGuest(delayed, g, EVENT_ID), retireTeam(db, white, EVENT_ID)]);
      expect(results[0].status).toBe('fulfilled');
      const guest = (await guests())[g];
      expect(guest).toBeDefined();
      expect(guest.isLeader).toBe(false);
      await assertEveryGuestOnExistingTeam();
      const team = (await teams())[white];
      if (team) {
        // If the team is still there, it is a whole team, not a { leaderGuestId } ghost.
        expect(team.name).toBeTruthy();
        expect(team.code).toBeTruthy();
        expect(team.leaderGuestId ?? null).not.toBe(g);
      } else {
        expect(guest.teamId).toBe('');
        expect(await db.get(base + '/removedTeams/' + white)).not.toBeNull();
      }
      if (guest.teamId === white) expect(team).toBeDefined();
    }
  });

  it('undo of a former leader whose team was already retired puts them back without a team and writes nothing under teams/', async () => {
    const white = (await createTeam(db, { id: 'white', name: 'White', hex: '#f8fafc' }, EVENT_ID)).teamId;
    const g = (await addGuest(db, 'Test Leader D', white)).guestId;
    await setLeader(db, white, g);
    await removeGuest(db, g, EVENT_ID);
    await retireTeam(db, white, EVENT_ID);
    const back = await restoreGuest(db, g, EVENT_ID);
    expect(back).toEqual({ restored: true, wasLeader: true, teamId: '' });
    expect((await guests())[g].teamId).toBe('');
    expect((await guests())[g].isLeader).toBe(false);
    expect((await teams())[white]).toBeUndefined();
    await assertEveryGuestOnExistingTeam();
  });
});
