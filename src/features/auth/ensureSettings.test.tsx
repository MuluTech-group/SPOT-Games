import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { DEFAULT_TEAM_COLORS, defaultSettings, seedDemoEvent } from '../../lib/domain/seed';
import type { Guest, Settings, Team } from '../../lib/domain/types';
import { checkNewTimers, checkSettings, loadReadySnapshot } from '../ready/readyChecks';
import { ensureEventSettings } from './settingsStore';

const staff = vi.hoisted(() => ({ signedIn: true }));

vi.mock('../../lib/db/staffAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/db/staffAuth')>();
  return {
    ...actual,
    isStaffMode: () => true,
    useStaffSignedIn: () => staff.signedIn,
    isStaffSignedIn: () => staff.signedIn,
    removeStoredPinHash: async () => undefined,
  };
});

const base = 'events/' + EVENT_ID;
const settings = () => db.get<Settings>(base + '/settings');

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  staff.signedIn = true;
  await db.set('events', null);
});

describe('a new event gets its settings from any staff page (#219)', () => {
  it.each([
    ['an empty event', null],
    ['an event with only a name', { name: 'Demo Night' }],
  ])('%s: check-in opened first shows six colors and checks a guest in', async (_, stored) => {
    if (stored) await db.set(base + '/settings', stored);
    const user = userEvent.setup();
    renderAt('/checkin');
    const colors = within(await screen.findByRole('group', { name: 'Team color' }));
    await waitFor(() => expect(colors.getAllByRole('radio')).toHaveLength(6));

    await user.type(screen.getByLabelText('Full name'), 'Demo Person');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(async () => {
      const guests = Object.values((await db.get<Record<string, Guest>>(base + '/guests')) ?? {});
      const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
      expect(guests).toHaveLength(1);
      expect(teams[guests[0].teamId ?? '']).toBeDefined();
    });

    if (stored) expect((await settings())?.name).toBe(stored.name);
    const snapshot = await loadReadySnapshot(db, EVENT_ID);
    expect(checkSettings(snapshot).level).toBe('green');
    expect(checkNewTimers(snapshot).level).toBe('green');
  });

  it('/host/ready opened first shows no red line for the settings or the timers', async () => {
    await db.set(base + '/settings', { name: 'Demo Night' });
    renderAt('/host/ready');
    expect(await screen.findByText(/6 team colors, team size 10, and 4 timers are set/)).toBeInTheDocument();
    expect(screen.getByText('Emoji runs 30 seconds, and extreme emoji 60 seconds.')).toBeInTheDocument();
    expect(screen.queryByText(/Settings not ready/)).not.toBeInTheDocument();
  });

  it('writes nothing before the sign-in, and nothing on a phone', async () => {
    staff.signedIn = false;
    const locked = renderAt('/checkin');
    expect(await screen.findByLabelText('PIN')).toBeInTheDocument();
    locked.unmount();
    renderAt('/board');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await settings()).toBeNull();
  });
});

describe('ensureEventSettings', () => {
  it('keeps every stored value, and adds only what is missing', async () => {
    const own = {
      name: 'Our event',
      teamColors: [{ id: 'x', name: 'X', hex: '#123456' }],
      scoring: { categories: [{ id: 'games', name: 'Games', activities: [{ id: 'emoji-easy', name: 'Easy', points: 9 }] }] },
      timers: { timers: [{ id: 'emoji', name: 'Emoji puzzle', seconds: 45 }] },
      speedBonus: [9, 8, 7],
    };
    await db.set(base + '/settings', own);
    await ensureEventSettings(db);
    expect(await settings()).toEqual({ ...own, teamSize: 10 });
  });

  it('adds colors, team size, points and timers to a record with only a name', async () => {
    await db.set(base + '/settings', { name: 'Our event' });
    await ensureEventSettings(db);
    const { scoring, timers } = defaultSettings();
    expect(await settings()).toEqual({ name: 'Our event', teamColors: DEFAULT_TEAM_COLORS, teamSize: 10, scoring, timers });
  });

  it('does not write to a complete event', async () => {
    await seedDemoEvent(db, { teams: 1 });
    const write = vi.spyOn(db, 'runTransaction');
    await ensureEventSettings(db);
    expect(write).not.toHaveBeenCalled();
    write.mockRestore();
  });
});
