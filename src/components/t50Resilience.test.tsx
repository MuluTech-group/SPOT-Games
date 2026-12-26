import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { Db, DbListener, Unsubscribe } from '../lib/db/types';
import { MemoryDb } from '../lib/db/memoryDb';
import { defaultSettings } from '../lib/domain/seed';
import { hashPin, markUnlocked } from '../features/auth/pin';
import { ConnectionBadge } from './ConnectionBadge';
import { DATA_UNREACHABLE_MESSAGE, DataErrorBanner } from './LoadingMessage';
import App from '../App';
import BoardPage from '../features/board';
import CheckinPage from '../features/checkin';
import ScorePage from '../features/scoring';
import HostPage from '../features/host';

/**
 * Controlled Db wrapper for testing T50 scenarios:
 * - holding subscriptions before data arrives (simulating failed sign-in / retry)
 * - refusing a subscription after data has already loaded
 * - toggling dataError on and off without reloading
 */
class ControllableDb implements Db {
  readonly inner: MemoryDb;
  private blocked = false;
  private dataError = false;
  private pending = new Map<number, { path: string; listener: DbListener<unknown>; unsub?: Unsubscribe }>();
  private nextId = 1;
  private errorListeners = new Set<(unreachable: boolean) => void>();
  private connListeners = new Set<(online: boolean) => void>();

  constructor(initial?: unknown, opts?: { blocked?: boolean; dataError?: boolean }) {
    this.inner = new MemoryDb(initial);
    this.blocked = opts?.blocked ?? false;
    this.dataError = opts?.dataError ?? false;
  }

  get<T>(path: string) {
    return this.inner.get<T>(path);
  }
  set<T>(path: string, value: T) {
    return this.inner.set<T>(path, value);
  }
  update(path: string, values: Record<string, unknown>) {
    return this.inner.update(path, values);
  }
  push<T>(path: string, value: T) {
    return this.inner.push<T>(path, value);
  }
  runTransaction<T>(path: string, updater: (current: T | null) => T | undefined) {
    return this.inner.runTransaction<T>(path, updater);
  }
  now() {
    return this.inner.now();
  }

  subscribe<T>(path: string, listener: DbListener<T>): Unsubscribe {
    const id = this.nextId++;
    const rec: { path: string; listener: DbListener<unknown>; unsub?: Unsubscribe } = {
      path,
      listener: listener as DbListener<unknown>,
    };
    this.pending.set(id, rec);
    if (!this.blocked) {
      rec.unsub = this.inner.subscribe(path, rec.listener);
    }
    return () => {
      rec.unsub?.();
      this.pending.delete(id);
    };
  }

  subscribeConnection(listener: (online: boolean) => void): Unsubscribe {
    this.connListeners.add(listener);
    listener(!this.dataError);
    return () => this.connListeners.delete(listener);
  }

  subscribeError(listener: (unreachable: boolean) => void): Unsubscribe {
    this.errorListeners.add(listener);
    listener(this.dataError);
    return () => this.errorListeners.delete(listener);
  }

  /** Simulates sign-in recovering: clears error and starts all held subscriptions. */
  recover(): void {
    this.blocked = false;
    this.dataError = false;
    for (const l of this.errorListeners) l(false);
    for (const l of this.connListeners) l(true);
    for (const rec of this.pending.values()) {
      if (!rec.unsub) {
        rec.unsub = this.inner.subscribe(rec.path, rec.listener);
      }
    }
  }

  /** Simulates a refused subscription AFTER data was loaded (detaches without calling listener(null)). */
  refuseActiveSubscriptions(): void {
    this.blocked = true;
    this.dataError = true;
    for (const rec of this.pending.values()) {
      rec.unsub?.();
      rec.unsub = undefined;
    }
    for (const l of this.errorListeners) l(true);
    for (const l of this.connListeners) l(false);
  }
}

async function seedEvent(db: MemoryDb, eventId: string) {
  const pinHash = await hashPin('1234');
  const settings = { ...defaultSettings(), staffPinHash: pinHash };
  await db.set(`events/${eventId}/settings`, settings);
  await db.set(`events/${eventId}/teams/t1`, {
    name: 'Blue 1',
    color: 'blue',
    code: 'BLUE1',
    leaderGuestId: null,
    createdAt: 1,
  });
  await db.set(`events/${eventId}/scoreLog/s1`, {
    teamId: 't1',
    points: 10,
    categoryId: 'cat',
    activityId: 'act',
    reason: 'Win',
    byRole: 'staff',
    at: 10,
  });
  markUnlocked(pinHash);
}

describe('T50: never show empty event on error and retry sign-in', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
  });

  it('sign-in fails twice, then works: page shows error message and non-Online badge, then data without reload', async () => {
    vi.useFakeTimers();
    const db = new ControllableDb(undefined, { blocked: true, dataError: true });
    await seedEvent(db.inner, 'ev-t50');

    // Simulate 2 failed sign-in attempts (at 2s and 5s) before succeeding on 3rd attempt
    let attempts = 0;
    const trySignIn = () => {
      attempts += 1;
      if (attempts < 3) return false;
      db.recover();
      return true;
    };

    render(
      <MemoryRouter initialEntries={['/']}>
        <div>
          <ConnectionBadge db={db} />
          <DataErrorBanner db={db} />
          <BoardPage db={db} eventId="ev-t50" />
        </div>
      </MemoryRouter>,
    );

    // Initially failed: shows clear message, badge does NOT say "Online", board stays loading (not "No teams yet.")
    expect(screen.getByTestId('data-error-banner')).toHaveTextContent(DATA_UNREACHABLE_MESSAGE);
    const badges = screen.getAllByRole('status');
    for (const badge of badges) {
      expect(badge).not.toHaveTextContent(/^Online$/);
    }
    expect(screen.queryByText('No teams yet.')).not.toBeInTheDocument();
    expect(screen.getByText('Loading…')).toBeInTheDocument();

    // Attempt 1 fails -> still showing message and loading
    act(() => {
      trySignIn();
    });
    expect(screen.getByTestId('data-error-banner')).toHaveTextContent(DATA_UNREACHABLE_MESSAGE);

    // Attempt 2 fails -> still showing message and loading
    act(() => {
      trySignIn();
    });
    expect(screen.getByTestId('data-error-banner')).toHaveTextContent(DATA_UNREACHABLE_MESSAGE);

    // Attempt 3 succeeds -> banner disappears, badge says Online, team data renders without reload
    act(() => {
      trySignIn();
    });
    expect(screen.queryByTestId('data-error-banner')).not.toBeInTheDocument();
    expect(screen.getAllByText('Blue 1').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Online').length).toBeGreaterThan(0);
  });

  it('on /board and /screen, App shell shows only the small badge and not the big error banner', async () => {
    const db = new ControllableDb(undefined, { blocked: true, dataError: true });

    const { unmount } = render(
      <MemoryRouter initialEntries={['/board']}>
        <App db={db} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('data-error-banner')).not.toBeInTheDocument();
    unmount();

    render(
      <MemoryRouter initialEntries={['/screen']}>
        <App db={db} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('data-error-banner')).not.toBeInTheDocument();
  });

  it('on normal pages, App shell shows the error banner and non-Online badge when db is unreachable', async () => {
    const db = new ControllableDb(undefined, { blocked: true, dataError: true });

    render(
      <MemoryRouter initialEntries={['/']}>
        <App db={db} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('data-error-banner')).toHaveTextContent(DATA_UNREACHABLE_MESSAGE);
    const badge = document.querySelector('.connection-badge');
    expect(badge).not.toBeNull();
    expect(badge).toHaveAttribute('data-online', 'false');
    expect(badge).not.toHaveTextContent('Online');
  });

  it('a refused subscription after data was loaded keeps the old data on screen', async () => {
    const db = new ControllableDb(undefined, { blocked: false, dataError: false });
    await seedEvent(db.inner, 'ev-keep');

    render(
      <MemoryRouter initialEntries={['/board']}>
        <BoardPage db={db} eventId="ev-keep" />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText('Blue 1')).length).toBeGreaterThan(0);

    // Subscription is refused after data was loaded
    act(() => {
      db.refuseActiveSubscriptions();
    });

    // Old data remains on screen; never replaced with "No teams yet."
    expect(screen.getAllByText('Blue 1').length).toBeGreaterThan(0);
    expect(screen.queryByText('No teams yet.')).not.toBeInTheDocument();
    const badge = screen.getByRole('status');
    expect(badge).toHaveAttribute('data-online', 'false');
    expect(badge).not.toHaveTextContent('Online');
  });

  it('check-in cannot create a team before the event data has loaded', async () => {
    const user = userEvent.setup();
    const eventId = 'ev-checkin-disabled';
    const pinHash = await hashPin('1234');
    const settings = { ...defaultSettings(), staffPinHash: pinHash };

    // Allow PinGate settings read via get(), but hold subscribe() so CheckinContent data has not loaded yet.
    const inner = new MemoryDb();
    await inner.set(`events/${eventId}/settings`, settings);
    markUnlocked(pinHash);

    const db: Db = {
      get: (p) => inner.get(p),
      set: (p, v) => inner.set(p, v),
      update: (p, v) => inner.update(p, v),
      push: (p, v) => inner.push(p, v),
      runTransaction: (p, u) => inner.runTransaction(p, u),
      subscribeConnection: (l) => inner.subscribeConnection(l),
      now: () => inner.now(),
      subscribe: <T,>(path: string, listener: DbListener<T>) => {
        // Let PinGate's settings subscription resolve so we render CheckinContent,
        // while keeping teams/guests/scoreLog unloaded.
        if (path === `events/${eventId}/settings`) {
          return inner.subscribe(path, listener);
        }
        return () => undefined;
      },
    };

    render(
      <MemoryRouter initialEntries={['/checkin']}>
        <CheckinPage db={db} eventId={eventId} />
      </MemoryRouter>,
    );

    const createBtn = await screen.findByRole('button', { name: 'Create new team in this color' });
    const checkinBtn = screen.getByRole('button', { name: 'Check in' });
    expect(createBtn).toBeDisabled();
    expect(checkinBtn).toBeDisabled();

    await user.click(createBtn);
    await user.type(screen.getByLabelText('Full name'), 'Alex Example');
    await user.click(checkinBtn);

    expect(await inner.get(`events/${eventId}/teams`)).toBeNull();
    expect(await inner.get(`events/${eventId}/guests`)).toBeNull();
  });

  it('scoring and host actions are disabled while event data has not loaded', async () => {
    const eventId = 'ev-score-host-disabled';
    const pinHash = await hashPin('1234');
    const settings = { ...defaultSettings(), staffPinHash: pinHash };
    const inner = new MemoryDb();
    await inner.set(`events/${eventId}/settings`, settings);
    markUnlocked(pinHash);

    const holdDataDb: Db = {
      get: (p) => inner.get(p),
      set: (p, v) => inner.set(p, v),
      update: (p, v) => inner.update(p, v),
      push: (p, v) => inner.push(p, v),
      runTransaction: (p, u) => inner.runTransaction(p, u),
      subscribeConnection: (l) => inner.subscribeConnection(l),
      now: () => inner.now(),
      subscribe: <T,>(path: string, listener: DbListener<T>) => {
        if (path === `events/${eventId}/settings`) {
          return inner.subscribe(path, listener);
        }
        return () => undefined;
      },
    };

    const { unmount } = render(
      <MemoryRouter initialEntries={['/score']}>
        <ScorePage db={holdDataDb} eventId={eventId} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('button', { name: 'Add points' })).toBeDisabled();
    unmount();

    render(
      <MemoryRouter initialEntries={['/host']}>
        <HostPage db={holdDataDb} eventId={eventId} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('host-hide-toggle')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save top N' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
  });
});
