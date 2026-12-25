import { StrictMode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { Settings, Team } from '../../lib/domain/types';
import { UNLOCK_STORAGE_KEY, hashPin, markUnlocked } from '../auth/pin';

const settingsPath = 'events/' + EVENT_ID + '/settings';
const PIN = '2468';

async function storedSettings(): Promise<Settings> {
  return (await db.get<Settings>(settingsPath)) as Settings;
}

async function openSettings() {
  render(
    <MemoryRouter initialEntries={['/settings']}>
      <AppRoutes />
    </MemoryRouter>,
  );
  return screen.findByRole('heading', { level: 2, name: 'Team colors' });
}

beforeEach(async () => {
  sessionStorage.clear();
  await db.set('events', null);
  await seedDemoEvent(db, { teams: 0 });
  await db.set('events/' + EVENT_ID + '/teams', null);
  const hash = await hashPin(PIN);
  await db.update(settingsPath, { staffPinHash: hash });
  markUnlocked(hash);
});

describe('settings page: team colors', () => {
  it('shows the six default colors', async () => {
    await openSettings();
    const list = screen.getByRole('list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(6);
    for (const name of ['Red', 'Yellow', 'Blue', 'Black', 'Green', 'White']) {
      expect(within(list).getByText(new RegExp('^' + name))).toBeInTheDocument();
    }
  });

  it('adds a seventh color, which shows up live for another open view without refresh', async () => {
    const user = userEvent.setup();
    await openSettings();
    // A second open "browser": another subscription to the same settings.
    const seenElsewhere: string[][] = [];
    const unsubscribe = db.subscribe<Settings>(settingsPath, (value) => {
      if (value) seenElsewhere.push(value.teamColors.map((c) => c.name));
    });

    await user.type(screen.getByLabelText('Name'), 'Purple');
    const hex = screen.getByLabelText('Hex');
    await user.clear(hex);
    await user.type(hex, '#7c3aed');
    await user.click(screen.getByRole('button', { name: 'Add color' }));

    expect(await screen.findByRole('button', { name: 'Delete Purple' })).toBeInTheDocument();
    await waitFor(() => expect(seenElsewhere.at(-1)).toContain('Purple'));
    expect((await storedSettings()).teamColors).toHaveLength(7);
    unsubscribe();
  });

  it('disables delete, with a reason, for a color that has teams', async () => {
    const team: Team = { color: 'blue', number: 1, name: 'Blue', code: 'ABC234', leaderGuestId: null, createdAt: 0 };
    await db.set('events/' + EVENT_ID + '/teams/t1', team);
    await openSettings();
    const deleteBlue = await screen.findByRole('button', { name: 'Delete Blue' });
    await waitFor(() => expect(deleteBlue).toBeDisabled());
    expect(screen.getByText('Cannot delete: 1 team uses this color.')).toBeInTheDocument();
    expect(deleteBlue).toHaveAccessibleDescription('Cannot delete: 1 team uses this color.');
    expect(screen.getByRole('button', { name: 'Delete Red' })).toBeEnabled();
  });

  it('deletes a color that has no teams', async () => {
    const user = userEvent.setup();
    await openSettings();
    await user.click(await screen.findByRole('button', { name: 'Delete Black' }));
    await waitFor(async () => expect((await storedSettings()).teamColors.map((c) => c.name)).not.toContain('Black'));
  });

  it('renames and reorders colors', async () => {
    const user = userEvent.setup();
    await openSettings();
    await user.click(await screen.findByRole('button', { name: 'Move Blue up' }));
    await waitFor(async () =>
      expect((await storedSettings()).teamColors.map((c) => c.name)).toEqual([
        'Red',
        'Blue',
        'Yellow',
        'Black',
        'Green',
        'White',
      ]),
    );
    await user.click(screen.getByRole('button', { name: 'Rename Blue' }));
    const input = screen.getByLabelText('New name for Blue');
    await user.clear(input);
    await user.type(input, 'Sky Blue');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () =>
      expect((await storedSettings()).teamColors.find((c) => c.id === 'blue')?.name).toBe('Sky Blue'),
    );
  });
});

describe('settings page: team size and PIN', () => {
  it('shows the default team size 10 and saves a new one', async () => {
    const user = userEvent.setup();
    await openSettings();
    const input = screen.getByLabelText('Team size', { selector: 'input' });
    expect(input).toHaveValue(10);
    await user.clear(input);
    await user.type(input, '8');
    await user.click(screen.getByRole('button', { name: 'Save team size' }));
    await waitFor(async () => expect((await storedSettings()).teamSize).toBe(8));
  });

  it('saves the number of packets and refuses less than 1', async () => {
    const user = userEvent.setup();
    await openSettings();
    const input = screen.getByLabelText('Number of packets', { selector: 'input' });
    expect(input).toHaveValue(30);
    await user.clear(input);
    await user.type(input, '0');
    await user.click(screen.getByRole('button', { name: 'Save number of packets' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('must be a whole number of at least 1');
    await user.clear(input);
    await user.type(input, '40');
    await user.click(screen.getByRole('button', { name: 'Save number of packets' }));
    await waitFor(async () => expect((await storedSettings()).packetCount).toBe(40));
  });

  it('changes the PIN and stores only the new hash', async () => {
    const user = userEvent.setup();
    await openSettings();
    await user.type(screen.getByLabelText('Current PIN'), PIN);
    await user.type(screen.getByLabelText('New PIN'), '9876');
    await user.type(screen.getByLabelText('Confirm new PIN'), '9876');
    await user.click(screen.getByRole('button', { name: 'Change PIN' }));
    expect(await screen.findByText('PIN changed.')).toBeInTheDocument();
    const settings = await storedSettings();
    expect(settings.staffPinHash).toBe(await hashPin('9876'));
    expect(JSON.stringify(settings)).not.toContain('9876');
    // Still unlocked on this device after the change.
    expect(screen.getByRole('heading', { level: 2, name: 'Team colors' })).toBeInTheDocument();
  });

  it('keeps the Settings page unlocked after changing the PIN when rendered under StrictMode', async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/settings']}>
          <AppRoutes />
        </MemoryRouter>
      </StrictMode>,
    );
    await screen.findByRole('heading', { level: 2, name: 'Team colors' });
    await user.type(screen.getByLabelText('Current PIN'), PIN);
    await user.type(screen.getByLabelText('New PIN'), '9876');
    await user.type(screen.getByLabelText('Confirm new PIN'), '9876');
    await user.click(screen.getByRole('button', { name: 'Change PIN' }));
    expect(await screen.findByText('PIN changed.')).toBeInTheDocument();
    await waitFor(async () => expect((await storedSettings()).staffPinHash).toBe(await hashPin('9876')));
    // The page stays unlocked instead of switching to the PIN gate.
    expect(screen.queryByRole('heading', { name: 'Staff PIN' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Team colors' })).toBeInTheDocument();
    expect(screen.getByText('PIN changed.')).toBeInTheDocument();
  });

  it('marks the session unlocked with the new hash before the new hash is written', async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/settings']}>
          <AppRoutes />
        </MemoryRouter>
      </StrictMode>,
    );
    await screen.findByRole('heading', { level: 2, name: 'Team colors' });
    const newHash = await hashPin('9876');
    // Record what the session holds at the moment the settings subscribers are
    // told about the new PIN hash. In the browser the gate re-renders right
    // then, so the session must already be unlocked with the new hash.
    const sessionAtNotify: (string | null)[] = [];
    const unsubscribe = db.subscribe<Settings>(settingsPath, (value) => {
      if (value?.staffPinHash === newHash) sessionAtNotify.push(sessionStorage.getItem(UNLOCK_STORAGE_KEY));
    });

    await user.type(screen.getByLabelText('Current PIN'), PIN);
    await user.type(screen.getByLabelText('New PIN'), '9876');
    await user.type(screen.getByLabelText('Confirm new PIN'), '9876');
    await user.click(screen.getByRole('button', { name: 'Change PIN' }));
    expect(await screen.findByText('PIN changed.')).toBeInTheDocument();
    unsubscribe();

    expect(sessionAtNotify.length).toBeGreaterThan(0);
    for (const stored of sessionAtNotify) expect(stored).toBe(newHash);
    expect(screen.queryByRole('heading', { name: 'Staff PIN' })).not.toBeInTheDocument();
  });

  it('refuses to change the PIN when the current PIN is wrong', async () => {
    const user = userEvent.setup();
    await openSettings();
    await user.type(screen.getByLabelText('Current PIN'), '0000');
    await user.type(screen.getByLabelText('New PIN'), '9876');
    await user.type(screen.getByLabelText('Confirm new PIN'), '9876');
    await user.click(screen.getByRole('button', { name: 'Change PIN' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('current PIN is wrong');
    expect((await storedSettings()).staffPinHash).toBe(await hashPin(PIN));
  });
});
