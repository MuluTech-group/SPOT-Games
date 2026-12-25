import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings, seedDemoEvent } from '../../lib/domain/seed';
import type { Settings } from '../../lib/domain/types';
import { hashPin, markUnlocked } from './pin';

const settingsPath = 'events/' + EVENT_ID + '/settings';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

async function storedSettings(): Promise<Settings | null> {
  return db.get<Settings>(settingsPath);
}

beforeEach(async () => {
  sessionStorage.clear();
  await db.set('events', null);
});

describe('PIN gate on staff routes', () => {
  it.each(['/checkin', '/score', '/score/settings', '/host', '/settings'])(
    '%s shows the PIN gate when a PIN is set and the session is locked',
    async (path) => {
      await seedDemoEvent(db, { teams: 3 });
      await db.update(settingsPath, { staffPinHash: await hashPin('2468') });
      renderAt(path);
      expect(await screen.findByRole('button', { name: 'Unlock' })).toBeInTheDocument();
      expect(screen.getByLabelText('PIN')).toBeInTheDocument();
    },
  );

  it('does not gate the public pages', async () => {
    await seedDemoEvent(db, { teams: 3 });
    await db.update(settingsPath, { staffPinHash: await hashPin('2468') });
    renderAt('/board');
    expect(await screen.findByRole('heading', { level: 1, name: 'Leaderboard' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unlock' })).not.toBeInTheDocument();
  });

  it('unlocks with the right PIN and keeps the unlock for the session', async () => {
    const user = userEvent.setup();
    await seedDemoEvent(db, { teams: 3 });
    await db.update(settingsPath, { staffPinHash: await hashPin('2468') });
    const view = renderAt('/checkin');
    await user.type(await screen.findByLabelText('PIN'), '2468');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    // The PIN page shows the same "Check-in" heading, so wait for content that exists only behind the PIN.
    expect(await screen.findByRole('button', { name: 'Check in' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Check-in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unlock' })).not.toBeInTheDocument();

    // Another staff page in the same session is unlocked too.
    view.unmount();
    renderAt('/host');
    expect(await screen.findByRole('heading', { level: 1, name: 'Host' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unlock' })).not.toBeInTheDocument();
  });

  it('does not unlock with a wrong PIN, shows an error and waits one second', async () => {
    const user = userEvent.setup();
    await seedDemoEvent(db, { teams: 3 });
    await db.update(settingsPath, { staffPinHash: await hashPin('2468') });
    renderAt('/score');
    await user.type(await screen.findByLabelText('PIN'), '1111');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong PIN');
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument();
    expect(screen.getByLabelText('PIN')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeDisabled();
    await waitFor(() => expect(screen.getByLabelText('PIN')).toBeEnabled(), { timeout: 2500 });
    expect(screen.getByRole('button', { name: 'Unlock' })).toBeInTheDocument();
  });

  it('locks again when the PIN was changed', async () => {
    await seedDemoEvent(db, { teams: 3 });
    markUnlocked(await hashPin('1111'));
    await db.update(settingsPath, { staffPinHash: await hashPin('2468') });
    renderAt('/host');
    expect(await screen.findByRole('button', { name: 'Unlock' })).toBeInTheDocument();
  });
});

describe('first run', () => {
  it('asks staff to set a PIN when none is set, and stores only its hash', async () => {
    const user = userEvent.setup();
    await seedDemoEvent(db, { teams: 3 });
    expect((await storedSettings())?.staffPinHash).toBe('');
    renderAt('/settings');
    expect(await screen.findByRole('heading', { level: 2, name: 'Set the staff PIN' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('New PIN'), '1357');
    await user.type(screen.getByLabelText('Confirm PIN'), '1357');
    await user.click(screen.getByRole('button', { name: 'Save PIN' }));

    expect(await screen.findByRole('heading', { level: 2, name: 'Team colors' })).toBeInTheDocument();
    const settings = await storedSettings();
    expect(settings?.staffPinHash).toBe(await hashPin('1357'));
    expect(JSON.stringify(settings)).not.toContain('1357');
  });

  it('rejects a PIN shorter than 4 digits or a mismatched confirmation', async () => {
    const user = userEvent.setup();
    await seedDemoEvent(db, { teams: 3 });
    renderAt('/host');
    await screen.findByRole('heading', { level: 2, name: 'Set the staff PIN' });
    await user.type(screen.getByLabelText('New PIN'), '12');
    await user.type(screen.getByLabelText('Confirm PIN'), '12');
    await user.click(screen.getByRole('button', { name: 'Save PIN' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('at least 4 digits');

    await user.clear(screen.getByLabelText('New PIN'));
    await user.clear(screen.getByLabelText('Confirm PIN'));
    await user.type(screen.getByLabelText('New PIN'), '1234');
    await user.type(screen.getByLabelText('Confirm PIN'), '4321');
    await user.click(screen.getByRole('button', { name: 'Save PIN' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('do not match');
    expect((await storedSettings())?.staffPinHash).toBe('');
  });

  it('creates the settings with the six default colors when the event has none', async () => {
    expect(await storedSettings()).toBeNull();
    renderAt('/checkin');
    expect(await screen.findByRole('heading', { level: 2, name: 'Set the staff PIN' })).toBeInTheDocument();
    await waitFor(async () => expect(await storedSettings()).not.toBeNull());
    const settings = await storedSettings();
    expect(settings?.teamColors.map((c) => c.name)).toEqual(['Red', 'Yellow', 'Blue', 'Black', 'Green', 'White']);
    expect(settings?.teamSize).toBe(defaultSettings().teamSize);
    expect(settings?.staffPinHash).toBe('');
  });
});
