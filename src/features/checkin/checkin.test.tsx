/// <reference types="node" />
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import type { MemoryDb } from '../../lib/db/memoryDb';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings } from '../../lib/domain/seed';
import { newestTeamsFirst } from './checkinData';
import type { TeamWithId } from '../../lib/domain/teams';
import { addGuest, createTeam, earlyArrivalEntryId, setPacketNumber } from '../../lib/domain/teams';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';

const base = 'events/' + EVENT_ID;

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

async function teams(): Promise<Record<string, Team>> {
  return (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
}

async function guests(): Promise<Record<string, Guest>> {
  return (await db.get<Record<string, Guest>>(base + '/guests')) ?? {};
}

function membersOf(gs: Record<string, Guest>, teamId: string) {
  return Object.values(gs).filter((g) => g.teamId === teamId);
}

async function ready() {
  await screen.findByRole('heading', { level: 1, name: 'Check-in' });
  await screen.findByRole('button', { name: 'Check in' });
}

async function addOne(user: ReturnType<typeof userEvent.setup>, name: string) {
  const before = Object.keys(await guests()).length;
  const input = screen.getByLabelText('Full name');
  await user.clear(input);
  await user.type(input, name);
  await user.click(screen.getByRole('button', { name: 'Check in' }));
  await waitFor(async () => expect(Object.keys(await guests()).length).toBe(before + 1));
}

beforeEach(async () => {
  sessionStorage.clear();
  await db.set('events', null);
  await db.set(base + '/settings', { ...defaultSettings(), teamSize: 10 });
  await unlock();
});

describe('check-in page', () => {
  it('is behind the staff PIN', async () => {
    sessionStorage.clear();
    open();
    expect(await screen.findByRole('button', { name: 'Unlock' })).toBeInTheDocument();
  });

  it('adding 12 people one at a time fills teams of 10 in arrival order, then opens the next team', async () => {
    const user = userEvent.setup();
    open();
    await ready();
    for (let i = 1; i <= 12; i++) await addOne(user, 'Guest Number ' + i);

    const ts = await teams();
    const gs = await guests();
    const ordered = Object.entries(ts).sort(([, a], [, b]) => a.createdAt - b.createdAt);
    expect(ordered).toHaveLength(2);
    expect(membersOf(gs, ordered[0][0])).toHaveLength(10);
    expect(membersOf(gs, ordered[1][0])).toHaveLength(2);
    const firstTen = Object.values(gs)
      .sort((a, b) => a.checkedInAt - b.checkedInAt)
      .slice(0, 10);
    expect(firstTen.every((g) => g.teamId === ordered[0][0])).toBe(true);
    await waitFor(() => expect(screen.getByTestId('count-guests')).toHaveTextContent('12'));
    expect(screen.getByTestId('count-teams')).toHaveTextContent('2');
  });

  it('a group of 5 arriving when the open team has 6 goes to a new team, both teams then open (6 and 5)', async () => {
    const user = userEvent.setup();
    open();
    await ready();
    for (let i = 1; i <= 6; i++) await addOne(user, 'Early Guest ' + i);
    expect(Object.keys(await teams())).toHaveLength(1);

    for (let i = 2; i <= 5; i++) await user.click(screen.getByRole('button', { name: 'Add another' }));
    await user.type(screen.getByLabelText('Full name'), 'Group Member 1');
    for (let i = 2; i <= 5; i++) await user.type(screen.getByLabelText('Full name ' + i), 'Group Member ' + i);
    expect(screen.getByTestId('suggestion')).toHaveTextContent('Suggested: new team');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(async () => expect(Object.keys(await guests()).length).toBe(11));

    const ts = await teams();
    const gs = await guests();
    const sizes = Object.keys(ts)
      .map((id) => membersOf(gs, id).length)
      .sort((a, b) => a - b);
    expect(sizes).toEqual([5, 6]);
    const groupTeams = new Set(Object.values(gs).filter((g) => g.fullName.startsWith('Group Member')).map((g) => g.teamId));
    expect(groupTeams.size).toBe(1);
    await waitFor(() => expect(screen.getByTestId('count-open')).toHaveTextContent('2'));
  });

  it('creating Blue twice gives Blue-1 then Blue-2', async () => {
    const user = userEvent.setup();
    open();
    await ready();
    await user.click(screen.getByRole('radio', { name: 'Blue' }));
    await user.click(screen.getByRole('button', { name: 'Create new team in this color' }));
    await waitFor(async () => expect(Object.keys(await teams()).length).toBe(1));
    await user.click(screen.getByRole('button', { name: 'Create new team in this color' }));
    await waitFor(async () => expect(Object.keys(await teams()).length).toBe(2));
    const names = Object.values(await teams()).map((t) => t.name).sort();
    expect(names).toEqual(['Blue-1', 'Blue-2']);
  });

  it('moving a guest and swapping the leader update the team list immediately on a second device', async () => {
    const user = userEvent.setup();
    const first = open();
    await ready();
    await addOne(user, 'Alice Leader');
    await addOne(user, 'Bob Member');
    await user.click(screen.getByRole('radio', { name: 'Blue' }));
    await user.click(screen.getByRole('button', { name: 'Create new team in this color' }));
    await waitFor(async () => expect(Object.keys(await teams()).length).toBe(2));
    first.unmount();

    const a = open();
    await ready();
    open();
    const lists = () => screen.getAllByTestId('team-list');
    await waitFor(() => expect(lists()).toHaveLength(2));

    const gs = await guests();
    const bobId = Object.entries(gs).find(([, g]) => g.fullName === 'Bob Member')![0];
    const aliceId = Object.entries(gs).find(([, g]) => g.fullName === 'Alice Leader')![0];
    const aliceTeam = gs[aliceId].teamId;
    const blueId = Object.entries(await teams()).find(([, t]) => t.name === 'Blue-2')![0];

    const rowA = (id: string) => within(a.container).getByTestId('guest-' + id);
    await user.click(within(rowA(aliceId)).getByRole('button', { name: 'Make leader' }));
    await waitFor(async () => expect((await teams())[aliceTeam].leaderGuestId).toBe(aliceId));
    await user.click(within(rowA(bobId)).getByRole('button', { name: 'Make leader' }));
    await waitFor(async () => expect((await teams())[aliceTeam].leaderGuestId).toBe(bobId));
    await waitFor(() => {
      for (const list of lists()) expect(within(list).getByText(/Leader: Bob Member/)).toBeInTheDocument();
    });

    await user.selectOptions(within(rowA(bobId)).getByLabelText('Move Bob Member to team'), blueId);
    await user.click(within(rowA(bobId)).getByRole('button', { name: 'Move' }));
    await waitFor(async () => expect((await guests())[bobId].teamId).toBe(blueId));
    await waitFor(() => {
      const second = lists()[1];
      expect(within(second).getByTestId('team-Blue-2')).toHaveTextContent('Bob Member');
    });
  });

  it('shows the team QR once the team has a leader; the QR encodes {origin}/t/{code}; Print card prints one card', async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    open();
    await ready();
    await user.click(screen.getByLabelText('Team leader'));
    await addOne(user, 'Carol Leader');

    const panel = await screen.findByTestId('qr-panel');
    const ts = Object.values(await teams());
    expect(ts).toHaveLength(1);
    const link = window.location.origin + '/t/' + ts[0].code;
    const svg = within(panel).getByRole('img');
    expect(svg).toHaveAttribute('data-qr-value', link);
    expect(within(panel).getByRole('link', { name: link })).toHaveAttribute('href', link);
    expect(within(panel).getByTestId('team-code')).toHaveTextContent(ts[0].code);

    await user.click(within(panel).getByRole('button', { name: 'Print card' }));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(document.querySelectorAll('.print-card')).toHaveLength(1);
    printSpy.mockRestore();
  });

  it('print styles take the rest of the page out of the print layout so only the one card prints', () => {
    // vitest runs with css: false, so read the stylesheet from disk (path relative to the project root).
    const checkinCss = readFileSync('src/features/checkin/checkin.css', 'utf8');
    const start = checkinCss.indexOf('@media print');
    expect(start).toBeGreaterThanOrEqual(0);
    const printCss = checkinCss.slice(start);
    // visibility: hidden keeps layout space (many pages) and position: fixed repeats the card on every page.
    expect(printCss).not.toMatch(/visibility:\s*hidden/);
    expect(printCss).not.toMatch(/position:\s*(fixed|absolute)/);
    // Content that is not the card and does not contain the card is removed with display: none.
    expect(printCss).toMatch(/:not\(:has\(\.print-card\)\)[^{]*\{[^}]*display:\s*none/);
  });

  it('does not check in a name that is taken, and keeps what was typed', async () => {
    const user = userEvent.setup();
    open();
    await ready();
    await addOne(user, 'Dana Same');
    await user.type(screen.getByLabelText('Full name'), 'dana  same');
    const field = screen.getByLabelText('Full name');
    expect(await screen.findByText(/"dana same" is already checked in \(\w+-1\)\. Make the name different/)).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    expect(field).toHaveFocus();
    expect(field).toHaveValue('dana  same');
    expect(Object.keys((await db.get<object>('events/' + EVENT_ID + '/guests')) ?? {})).toHaveLength(1);
    await user.clear(field);
    await user.type(field, 'Dana A. Same');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => expect(screen.getByTestId('count-guests')).toHaveTextContent('2'));
  });

  it('saves nobody of a group while two names in the form are the same', async () => {
    const user = userEvent.setup();
    open();
    await ready();
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Add another' }));
    const field = (n: number) => screen.getByLabelText(n === 1 ? 'Full name' : 'Full name ' + n);
    await user.type(field(1), 'Test Guest');
    await user.type(field(2), 'Other Guest');
    await user.type(field(3), 'TEST  guest.');
    // Field 4 stays empty, and an empty field is never a repeat.
    const guestCount = async () => Object.keys((await db.get<object>('events/' + EVENT_ID + '/guests')) ?? {}).length;
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(field(3)).toHaveAccessibleDescription(/"TEST guest\." is the same as name 1\. Make the name different/);
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    expect(field(3)).toHaveFocus();
    expect(await guestCount()).toBe(0);
    expect(await db.get('events/' + EVENT_ID + '/teams')).toBeNull();

    await user.type(field(3), ' Jr');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(async () => expect(await guestCount()).toBe(3));

    // A name that is saved already is still reported with its team.
    await user.type(field(1), 'other guest');
    expect(field(1)).toHaveAccessibleDescription(/is already checked in/);
  });

  it('lists the newest team first, and a team without a creation time last', () => {
    const team = (id: string, teamNumber: number, createdAt?: number) =>
      ({ id, teamNumber, name: 'Red-' + teamNumber, color: 'red', code: id, leaderGuestId: null, number: 1, createdAt }) as unknown as TeamWithId;
    const list = [team('a', 1), team('b', 2, 50), team('c', 3, 90), team('d', 4, 90), team('e', 5)];
    expect(newestTeamsFirst(list).map((t) => t.id)).toEqual(['d', 'c', 'b', 'e', 'a']);
  });

  it('has no score controls', async () => {
    open();
    await ready();
    expect(screen.queryByText(/score|points|undo/i)).not.toBeInTheDocument();
    for (const b of screen.getAllByRole('button')) {
      expect(b.textContent ?? '').not.toMatch(/score|point|undo/i);
    }
  });
});

describe('packet number at check-in', () => {
  it('is asked when the leader is chosen, saved with the team, and shown', async () => {
    const user = userEvent.setup();
    open();
    await ready();
    expect(screen.queryByLabelText(/Packet number the leader drew/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Full name'), 'Test Leader');
    await user.click(screen.getByRole('checkbox', { name: 'Team leader' }));
    await user.type(screen.getByLabelText(/Packet number the leader drew/), '7');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(async () => expect(Object.values(await teams())[0]?.packetNumber).toBe(7));
    expect(await within(screen.getByTestId('team-list')).findByText('Packet 7')).toBeInTheDocument();
  });

  it('refuses a packet another team has, before anyone is checked in', async () => {
    const user = userEvent.setup();
    const { teamId } = await createTeam(db, { id: 'blue', name: 'Blue', hex: '#1d4ed8' }, EVENT_ID);
    await setPacketNumber(db, teamId, 7);
    open();
    await ready();
    await user.click(await screen.findByRole('radio', { name: /^New team/ }));
    await user.type(screen.getByLabelText('Full name'), 'Test Leader');
    await user.click(screen.getByRole('checkbox', { name: 'Team leader' }));
    await user.type(screen.getByLabelText(/Packet number the leader drew/), '7');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText('Packet 7 is already with Blue-1.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Packet number the leader drew/)).toHaveFocus();
    expect(Object.keys(await guests())).toHaveLength(0);
    expect(Object.keys(await teams())).toHaveLength(1);
  });

  it('can be skipped, then added and corrected in the teams list', async () => {
    const user = userEvent.setup();
    open();
    await ready();
    await addOne(user, 'Test Leader');
    const list = screen.getByTestId('team-list');
    expect(await within(list).findByText('No packet')).toBeInTheDocument();

    // Making someone the leader asks for the packet right there.
    await user.click(screen.getByRole('button', { name: 'Make leader' }));
    const form = await within(screen.getByTestId('guest-list')).findByRole('form', { name: /^Packet for Red-1/ });
    await user.click(within(form).getByRole('button', { name: 'Skip' }));
    expect(within(screen.getByTestId('guest-list')).queryByRole('form')).not.toBeInTheDocument();

    await user.click(within(list).getByRole('button', { name: /^Add packet for Red-1/ }));
    await user.type(within(list).getByLabelText(/^Packet number for Red-1/), '99');
    await user.click(within(list).getByRole('button', { name: 'Save packet' }));
    expect(await within(list).findByRole('alert')).toHaveTextContent('Enter a packet number from 1 to 30.');
    await user.clear(within(list).getByLabelText(/^Packet number for Red-1/));
    await user.type(within(list).getByLabelText(/^Packet number for Red-1/), '12');
    await user.click(within(list).getByRole('button', { name: 'Save packet' }));
    expect(await within(list).findByText('Packet 12')).toBeInTheDocument();
  });
});

describe('early arrival notice and reconnect on check-in', () => {
  it('keeps the early arrival notice after single check-in settles', async () => {
    const user = userEvent.setup();
    await db.update(base + '/settings', { teamSize: 2 });
    await createTeam(db, { id: 'blue', name: 'Blue', hex: '#1d4ed8' }, EVENT_ID);

    open();
    await ready();
    await user.click(await screen.findByRole('radio', { name: /^Blue-1 0\/2/ }));
    await addOne(user, 'Early Two');

    await waitFor(() => {
      const status = screen.getByRole('status');
      expect(status).toHaveTextContent('Checked in 1 guest on Blue-1.');
      expect(status).toHaveTextContent('Early arrival for Blue-1: place 1, +5 points.');
    });
  });

  it('keeps the early arrival notice when checking in a 2-guest group', async () => {
    const user = userEvent.setup();
    await db.update(base + '/settings', { teamSize: 2 });
    await createTeam(db, { id: 'red', name: 'Red', hex: '#b91c1c' }, EVENT_ID);

    open();
    await ready();
    await user.click(await screen.findByRole('radio', { name: /^Red-1 0\/2/ }));
    await user.type(screen.getByLabelText('Full name'), 'Group One');
    await user.click(screen.getByRole('button', { name: 'Add another' }));
    await user.type(screen.getByLabelText('Full name 2'), 'Group Two');
    await user.click(screen.getByRole('button', { name: 'Check in' }));

    await waitFor(() => {
      const status = screen.getByRole('status');
      expect(status).toHaveTextContent('Checked in 2 guests on Red-1.');
      expect(status).toHaveTextContent('Early arrival for Red-1: place 1, +5 points.');
    });
  });

  it('shows the notice in GuestList when a moved guest is the first member of a team', async () => {
    const user = userEvent.setup();
    await db.update(base + '/settings', { teamSize: 2 });
    const { teamId: t1 } = await createTeam(db, { id: 'red', name: 'Red', hex: '#b91c1c' }, EVENT_ID);
    const { teamId: t2 } = await createTeam(db, { id: 'blue', name: 'Blue', hex: '#1d4ed8' }, EVENT_ID);
    await addGuest(db, 'Mover Guest', t1, EVENT_ID);

    open();
    await ready();
    const select = await screen.findByLabelText('Move Mover Guest to team');
    const row = select.closest('li')!;
    await user.selectOptions(select, t2);
    await user.click(within(row).getByRole('button', { name: 'Move' }));

    await waitFor(() => {
      const statuses = screen.getAllByRole('status');
      expect(statuses.some((s) => s.textContent?.includes('Early arrival for Blue-2: place 2, +5 points.'))).toBe(true);
    });
  });

  it('awards early arrival points when a device comes back online after a team got its first member', async () => {
    await db.update(base + '/settings', { teamSize: 2 });
    const { teamId } = await createTeam(db, { id: 'red', name: 'Red', hex: '#b91c1c' }, EVENT_ID);

    // Put 2 guests directly into the database while offline (simulating queued offline writes)
    (db as MemoryDb).setOnline(false);
    await db.set(base + '/guests/g-off-1', { fullName: 'Off One', teamId, isLeader: false, checkedInAt: 100 });
    await db.set(base + '/guests/g-off-2', { fullName: 'Off Two', teamId, isLeader: false, checkedInAt: 200 });

    open();
    await ready();
    expect(await db.get<ScoreEntry>(base + '/scoreLog/' + earlyArrivalEntryId(teamId))).toBeNull();

    act(() => (db as MemoryDb).setOnline(true));
    await waitFor(async () => {
      const entry = await db.get<ScoreEntry>(base + '/scoreLog/' + earlyArrivalEntryId(teamId));
      expect(entry?.points).toBe(5);
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Early arrival for Red-1: place 1, +5 points');
  });

  it('awards early arrival points to all pending teams in one pass without reopening check-in', async () => {
    await db.update(base + '/settings', { teamSize: 2 });
    const { teamId: t1 } = await createTeam(db, { id: 'red', name: 'Red', hex: '#b91c1c' }, EVENT_ID);
    const { teamId: t2 } = await createTeam(db, { id: 'blue', name: 'Blue', hex: '#1d4ed8' }, EVENT_ID);
    const { teamId: t3 } = await createTeam(db, { id: 'gold', name: 'Gold', hex: '#b45309' }, EVENT_ID);

    // Three teams already have members without early-{teamId} entries (e.g. offline writes or preloaded data)
    (db as MemoryDb).setOnline(false);
    await db.set(base + '/guests/g-a1', { fullName: 'Alpha One', teamId: t1, isLeader: false, checkedInAt: 100 });
    await db.set(base + '/guests/g-a2', { fullName: 'Alpha Two', teamId: t1, isLeader: false, checkedInAt: 101 });
    await db.set(base + '/guests/g-b1', { fullName: 'Beta One', teamId: t2, isLeader: false, checkedInAt: 102 });
    await db.set(base + '/guests/g-b2', { fullName: 'Beta Two', teamId: t2, isLeader: false, checkedInAt: 103 });
    await db.set(base + '/guests/g-c1', { fullName: 'Gamma One', teamId: t3, isLeader: false, checkedInAt: 104 });
    await db.set(base + '/guests/g-c2', { fullName: 'Gamma Two', teamId: t3, isLeader: false, checkedInAt: 105 });

    open();
    await ready();
    act(() => (db as MemoryDb).setOnline(true));

    await waitFor(async () => {
      const e1 = await db.get<ScoreEntry>(base + '/scoreLog/' + earlyArrivalEntryId(t1));
      const e2 = await db.get<ScoreEntry>(base + '/scoreLog/' + earlyArrivalEntryId(t2));
      const e3 = await db.get<ScoreEntry>(base + '/scoreLog/' + earlyArrivalEntryId(t3));
      expect(e1?.points).toBe(5);
      expect(e2?.points).toBe(5);
      expect(e3?.points).toBe(5);
      const reasons = [e1?.reason, e2?.reason, e3?.reason];
      expect(reasons.some((r) => r?.includes('place 1'))).toBe(true);
      expect(reasons.some((r) => r?.includes('place 2'))).toBe(true);
      expect(reasons.some((r) => r?.includes('place 3'))).toBe(true);
    });
  });
});
