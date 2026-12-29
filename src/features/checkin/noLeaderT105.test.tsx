import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings } from '../../lib/domain/seed';
import { addGuests, createTeam, moveGuest, removeGuest, setLeader } from '../../lib/domain/teams';
import type { Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import CheckinPage from './index';

// A team without a leader (#253). Fake data only.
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

describe('team without a leader', () => {
  it('stands out with text and an icon, chooses a leader, asks for the packet and opens the QR code', async () => {
    const user = userEvent.setup();
    await open();
    expect(box('Blue-1')).toHaveClass('has-no-leader');
    expect(box('Blue-1')).toHaveTextContent('No leader yet');
    expect(box('Blue-1').querySelector('[data-icon="alert"]')).not.toBeNull();

    await user.click(within(box('Blue-1')).getByRole('button', { name: 'Choose leader for Blue-1' }));
    expect(within(dialog()).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Test Anna', 'Test Ben']);
    await user.click(button('Test Anna'));
    await user.type(await within(dialog()).findByLabelText(/Packet number/), '3');
    await user.click(button('Save packet'));
    expect(await screen.findByRole('region', { name: 'Team QR for Blue-1' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Test Anna is now the leader of Blue-1.')).toBeInTheDocument();
    expect(await team(blue1)).toMatchObject({ leaderGuestId: anna, packetNumber: 3 });
    expect(box('Blue-1')).not.toHaveClass('has-no-leader');
    expect(box('Blue-1')).toHaveTextContent('Leader: Test Anna');
  });

  it('opens the QR code also when the packet step is closed', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: 'Choose leader for Blue-1' }));
    await user.click(button('Test Anna'));
    await within(dialog()).findByLabelText(/Packet number/);
    await user.click(button('Close'));
    expect(await screen.findByRole('region', { name: 'Team QR for Blue-1' })).toBeInTheDocument();
  });

  it('counts the teams, goes to the first one, and follows other devices', async () => {
    const user = userEvent.setup();
    const empty = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    await open();
    await user.click(screen.getByRole('button', { name: '2 teams have no leader' }));
    expect(document.activeElement).toHaveAccessibleName(/^Choose leader for Blue-/);
    expect(box('Blue-3')).toHaveTextContent('No members yet');
    expect(box('Blue-3')).not.toHaveClass('has-no-leader');

    await act(() => setLeader(db, blue1, anna));
    expect(screen.getByRole('button', { name: '1 team has no leader' })).toBeInTheDocument();
    // The mark comes back when the leader leaves the team.
    await act(async () => void (await moveGuest(db, anna, empty, EVENT_ID)));
    await waitFor(() => expect(box('Blue-1')).toHaveClass('has-no-leader'));
    await act(() => setLeader(db, empty, anna));
    await act(async () => void (await removeGuest(db, anna, EVENT_ID)));
    expect(box('Blue-3')).toHaveTextContent('No members yet');
  });

  it('shows no count when every team has a leader', async () => {
    const list = await db.get<Record<string, { teamId: string }>>(base + '/guests');
    await setLeader(db, blue1, anna);
    await setLeader(db, blue2, Object.entries(list!).find(([, g]) => g.teamId === blue2)![0]);
    await open();
    expect(screen.queryByText(/no leader/i)).toBeNull();
  });
});
