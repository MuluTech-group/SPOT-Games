import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings } from '../../lib/domain/seed';
import { addGuests, createTeam, retireTeam, setPacketNumber } from '../../lib/domain/teams';
import type { Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import CheckinPage from './index';

// The packet grid (#255). Fake data only.
const base = 'events/' + EVENT_ID;
const BLUE = { id: 'blue', name: 'Blue', hex: '#1d4ed8' };

let db: MemoryDb;
let blue1: string;
let blue2: string;
let anna: string;

beforeEach(async () => {
  sessionStorage.clear();
  db = createMemoryDb();
  const hash = await hashPin('2468');
  await db.set(base + '/settings', { ...defaultSettings(), staffPinHash: hash });
  markUnlocked(hash);
  blue1 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
  blue2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
  [anna] = (await addGuests(db, ['Test Anna', 'Test Ben'], blue1, EVENT_ID)).guestIds;
  await addGuests(db, ['Test Carl'], blue2, EVENT_ID);
});

const team = async (id: string) => db.get<Team>(base + '/teams/' + id);
const dialog = () => screen.getByRole('dialog');
const button = (name: string) => within(dialog()).getByRole('button', { name });
const box = (name: string) => screen.getByTestId('team-' + name);

function open() {
  render(
    <MemoryRouter>
      <CheckinPage db={db} eventId={EVENT_ID} />
    </MemoryRouter>,
  );
  return screen.findByTestId('team-list');
}

/** The overview of the page, not the grid inside a form. */
async function overview() {
  await open();
  return screen.getByText('Packets', { selector: 'summary' }).closest('details')!;
}
const give = (id: string, packet: number | null) => act(() => setPacketNumber(db, id, packet, EVENT_ID));

describe('packet grid', () => {
  it('follows every packet that is given, changed or freed, and a retired team', async () => {
    const empty = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const grid = await overview();
    expect(within(grid).getAllByRole('listitem')).toHaveLength(30);
    expect(grid).toHaveTextContent('0 taken, 30 free');
    await give(blue1, 4);
    await give(empty, 9);
    expect(grid).toHaveTextContent('2 taken, 28 free');
    expect(within(grid).getByRole('img', { name: 'Packet 5, free' })).toBeInTheDocument();
    await userEvent.click(within(grid).getByRole('button', { name: 'Packet 4, taken by Blue-1' }));
    expect(grid).toHaveTextContent('Packet 4: Blue-1');
    await give(blue1, 5);
    expect(grid).not.toHaveTextContent('Packet 4: Blue-1');
    expect(within(grid).getByRole('img', { name: 'Packet 4, free' })).toBeInTheDocument();
    await act(() => retireTeam(db, empty, EVENT_ID));
    expect(grid).toHaveTextContent('1 taken, 29 free');
  });

  it('uses the packet count of the settings', async () => {
    await db.set(base + '/settings/packetCount', 12);
    const grid = await overview();
    expect(within(grid).getAllByRole('listitem')).toHaveLength(12);
    expect(grid).toHaveTextContent('0 taken, 12 free');
  });

  it('fills in a free packet, and a taken one can not be chosen', async () => {
    await give(blue2, 3);
    const user = userEvent.setup();
    await open();
    await user.click(within(box('Blue-1')).getByRole('button', { name: 'Add packet for Blue-1' }));
    const form = within(box('Blue-1')).getByRole('form', { name: 'Packet for Blue-1' });
    const input = within(form).getByRole('textbox');
    await user.click(within(form).getByRole('button', { name: 'Packet 3, taken by Blue-2' }));
    expect(input).toHaveValue('');
    expect(form).toHaveTextContent('Packet 3: Blue-2');
    await user.click(within(form).getByRole('button', { name: 'Packet 7, free' }));
    expect(input).toHaveValue('7');
    await user.click(within(form).getByRole('button', { name: 'Save packet' }));
    expect(await within(box('Blue-1')).findByText('Packet 7')).toBeInTheDocument();
    expect((await team(blue1))?.packetNumber).toBe(7);
  });

  it('fills in the packet of a new leader in the add guests form and in the pop-up', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('checkbox', { name: 'Team leader' }));
    const input = screen.getByLabelText(/Packet number the leader drew/);
    await user.click(within(input.closest('div')!).getByRole('button', { name: 'Packet 8, free' }));
    expect(input).toHaveValue('8');

    await user.click(screen.getByRole('button', { name: 'Choose leader for Blue-1' }));
    await user.click(button('Test Anna'));
    await user.click(await within(dialog()).findByRole('button', { name: 'Packet 2, free' }));
    await user.click(button('Save packet'));
    expect((await team(blue1))?.packetNumber).toBe(2);
    expect((await team(blue1))?.leaderGuestId).toBe(anna);
  });
});
