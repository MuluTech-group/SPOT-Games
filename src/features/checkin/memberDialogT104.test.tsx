import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings } from '../../lib/domain/seed';
import { addGuests, createTeam, moveGuest, removeGuest, setLeader, setPacketNumber } from '../../lib/domain/teams';
import type { Guest, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import CheckinPage from './index';

// Pop-up of one team member (#252). Fake data only.
const base = 'events/' + EVENT_ID;
const BLUE = { id: 'blue', name: 'Blue', hex: '#1d4ed8' };

let db: MemoryDb;
let blue1: string;
let blue2: string;
let anna: string;
let ben: string;

beforeEach(async () => {
  sessionStorage.clear();
  db = createMemoryDb();
  const hash = await hashPin('2468');
  await db.set(base + '/settings', { ...defaultSettings(), staffPinHash: hash });
  markUnlocked(hash);
  blue1 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
  blue2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
  [anna, ben] = (await addGuests(db, ['Test Anna', 'Test Ben'], blue1, EVENT_ID)).guestIds;
  await addGuests(db, ['Test Carl'], blue2, EVENT_ID);
});

const guest = async (id: string) => db.get<Guest>(base + '/guests/' + id);
const team = async (id: string) => db.get<Team>(base + '/teams/' + id);
const dialog = () => screen.getByRole('dialog');
const button = (name: string) => within(dialog()).getByRole('button', { name });
const memberButton = (name: string) =>
  within(screen.getByTestId('team-list')).getByRole('button', { name: new RegExp('^' + name) });

async function openMember(name: string) {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <CheckinPage db={db} eventId={EVENT_ID} />
    </MemoryRouter>,
  );
  await screen.findByTestId('team-list');
  await user.click(memberButton(name));
  return user;
}

describe('pop-up of a team member', () => {
  it('shows the name and team, and gives the focus back after each way of closing', async () => {
    const user = await openMember('Test Anna');
    expect(within(dialog()).getByRole('heading')).toHaveTextContent('Test Anna');
    expect(dialog()).toHaveTextContent('Blue-1');
    expect(button('Make leader')).toHaveFocus();

    await user.click(button('Close'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(memberButton('Test Anna')).toHaveFocus();

    await user.keyboard('{Enter}');
    act(() => void dialog().dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(memberButton('Test Anna')).toHaveFocus();

    await user.click(memberButton('Test Anna'));
    await user.click(within(dialog()).getByRole('heading'));
    await user.click(dialog());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('makes a leader, asks for the packet, and opens the QR code', async () => {
    const user = await openMember('Test Anna');
    await user.click(button('Make leader'));
    const packet = await within(dialog()).findByLabelText(/Packet number/);
    expect((await team(blue1))?.leaderGuestId).toBe(anna);
    await user.type(packet, '4');
    await user.click(button('Save packet'));
    expect(await screen.findByRole('region', { name: 'Team QR for Blue-1' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await team(blue1))?.packetNumber).toBe(4);
    expect(memberButton('Test Anna')).toHaveTextContent('Leader');

    // A swap: the team has a packet, so the QR code opens at once.
    await user.click(memberButton('Test Ben'));
    await user.click(button('Make leader'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await team(blue1))?.leaderGuestId).toBe(ben);
    expect((await guest(anna))?.isLeader).toBe(false);
  });

  it('edits the name, and stays open while the name is taken', async () => {
    const user = await openMember('Test Anna');
    await user.click(button('Edit name'));
    const field = within(dialog()).getByLabelText('New name');
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, 'test carl');
    expect(field).toHaveAccessibleDescription(/already checked in \(Blue-2\)/);
    expect(button('Save name')).toBeDisabled();
    await user.type(field, ' Jr');
    await user.click(button('Save name'));
    expect(await screen.findByText('Renamed to test carl Jr.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await guest(anna))?.fullName).toBe('test carl Jr');
  });

  it('moves a member', async () => {
    const user = await openMember('Test Anna');
    await user.click(button('Move to another team'));
    await user.selectOptions(within(dialog()).getByLabelText('Move to team'), blue2);
    await user.click(button('Move'));
    expect(await screen.findByText('Test Anna was moved to Blue-2.')).toBeInTheDocument();
    expect((await guest(anna))?.teamId).toBe(blue2);
  });

  it('removes a member after a question, and the undo of the guest list works', async () => {
    await setLeader(db, blue1, anna);
    const user = await openMember('Test Anna');
    await user.click(button('Remove'));
    expect(dialog()).toHaveTextContent('The team then needs a new leader.');
    await user.click(button('Back'));
    expect(await guest(anna)).not.toBeNull();
    await user.click(button('Remove'));
    await user.click(button('Yes, remove'));
    expect(await screen.findByText(/Test Anna was removed\..*leader of Blue-1: a new leader is needed/)).toBeInTheDocument();
    expect(await guest(anna)).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Undo removal of Test Anna' }));
    await waitFor(async () => expect(await guest(anna)).not.toBeNull());
  });

  it('keeps an error in the open pop-up', async () => {
    const user = await openMember('Test Anna');
    await user.click(button('Move to another team'));
    await user.selectOptions(within(dialog()).getByLabelText('Move to team'), blue2);
    vi.spyOn(db, 'update').mockRejectedValueOnce(new Error('Could not reach the database.'));
    await user.click(button('Move'));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Could not reach the database.');
    await user.click(button('Move'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says so when another device moves or removes the guest', async () => {
    const user = await openMember('Test Anna');
    await act(async () => void (await moveGuest(db, anna, blue2, EVENT_ID)));
    expect(dialog()).toHaveTextContent('Another device moved this guest from Blue-1.');
    expect(dialog()).toHaveTextContent('Blue-2');
    await act(async () => void (await removeGuest(db, anna, EVENT_ID)));
    expect(dialog()).toHaveTextContent('Test Anna was removed on another device.');
    expect(within(dialog()).queryByRole('button', { name: 'Make leader' })).toBeNull();
    await user.click(within(dialog()).getAllByRole('button', { name: 'Close' })[1]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('skips the packet step when packets are locked or the team has one', async () => {
    await setPacketNumber(db, blue1, 7, EVENT_ID);
    const user = await openMember('Test Anna');
    await user.click(button('Make leader'));
    expect(await screen.findByRole('region', { name: 'Team QR for Blue-1' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
