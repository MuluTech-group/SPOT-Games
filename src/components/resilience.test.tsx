import { Suspense, useRef } from 'react';
import { HOW_TO_PLAY } from '../features/team-page/howToPlay';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MemoryDb } from '../lib/db/memoryDb';
import type { Db } from '../lib/db/types';
import type { Team } from '../lib/domain/types';
import TeamPage from '../features/team-page';
import GameArea, {
  GAME_PANEL_OFFLINE_MESSAGE,
  type GamePanelEntry,
} from '../features/team-page/GameArea';
import { ErrorBoundary, ERROR_BOUNDARY_MESSAGE } from './ErrorBoundary';
import {
  LoadingMessage,
  SLOW_CONNECTION_DELAY_MS,
  SLOW_CONNECTION_MESSAGE,
  SlowConnectionWatch,
} from './LoadingMessage';
import { CHUNK_RELOAD_KEY, lazyWithRetry } from './lazyWithRetry';

function Boom(): never {
  throw new Error('Synthetic test crash');
}

function makeFakeTeam(): Team & { id: string } {
  return {
    id: 'team-1',
    name: 'Test Lions',
    color: 'emerald',
    number: 1,
    code: 'TEST01',
    leaderGuestId: 'g-1',
    createdAt: 1,
  };
}

function createFakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe('T31: ErrorBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('catches a route error and shows "Something went wrong" with a Reload button', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();
    const user = userEvent.setup();

    render(
      <ErrorBoundary onReload={onReload}>
        <Boom />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(ERROR_BOUNDARY_MESSAGE);
    const btn = screen.getByRole('button', { name: 'Reload' });
    await user.click(btn);
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('a panel that throws does not take down the leader page or other open panels', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = new MemoryDb();
    const eventId = 'ev-test';
    const team = makeFakeTeam();

    await db.set('events/' + eventId + '/games/broken/status', 'open');
    await db.set('events/' + eventId + '/games/healthy/status', 'open');

    const panels: GamePanelEntry[] = [
      { id: 'broken', label: 'Broken game', Panel: Boom, howToPlay: HOW_TO_PLAY.demo },
      {
        id: 'healthy',
        label: 'Healthy game',
        howToPlay: HOW_TO_PLAY.demo,
        Panel: ({ team: t }) => <p data-testid="healthy-panel">Playing as {t.name}</p>,
      },
    ];

    render(
      <div>
        <h1>{team.name}</h1>
        <GameArea team={team} eventId={eventId} db={db} panels={panels} />
        <p data-testid="score-history">Score history stays visible</p>
      </div>,
    );

    // Broken panel shows fallback with Reload button
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(ERROR_BOUNDARY_MESSAGE);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();

    // Healthy panel and the rest of the leader page keep working
    expect(screen.getByTestId('healthy-panel')).toHaveTextContent('Playing as Test Lions');
    expect(screen.getByRole('heading', { level: 1, name: 'Test Lions' })).toBeInTheDocument();
    expect(screen.getByTestId('score-history')).toBeInTheDocument();
  });
});

describe('T31: lazyWithRetry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reloads once when a lazy page chunk fails to load', async () => {
    const storage = createFakeStorage();
    const reload = vi.fn();
    const FailingPage = lazyWithRetry(
      () => Promise.reject(new Error('Failed to fetch dynamically imported module')),
      { storage, reload },
    );

    render(
      <ErrorBoundary>
        <Suspense fallback={<p>Loading…</p>}>
          <FailingPage />
        </Suspense>
      </ErrorBoundary>,
    );

    await vi.waitFor(() => {
      expect(reload).toHaveBeenCalledTimes(1);
    });
    expect(storage.getItem(CHUNK_RELOAD_KEY)).toBe('1');
  });

  it('shows ErrorBoundary fallback if the chunk still fails after reloading once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const storage = createFakeStorage();
    storage.setItem(CHUNK_RELOAD_KEY, '1');
    const reload = vi.fn();

    const FailingPage = lazyWithRetry(
      () => Promise.reject(new Error('Chunk still missing')),
      { storage, reload },
    );

    render(
      <ErrorBoundary>
        <Suspense fallback={<p>Loading…</p>}>
          <FailingPage />
        </Suspense>
      </ErrorBoundary>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(ERROR_BOUNDARY_MESSAGE);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    expect(storage.getItem(CHUNK_RELOAD_KEY)).toBeNull();
  });
});

describe('T31: slow-connection message', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows "Still connecting. Check the Wi-Fi" after 10 seconds and goes away when data arrives', () => {
    vi.useFakeTimers();

    // A Db whose subscribe() holds callbacks until we deliver data manually.
    const listeners = new Map<string, ((value: unknown) => void)[]>();
    const delivered = new Map<string, unknown>();
    const pendingDb: Db = {
      get: async () => null,
      set: async () => {},
      update: async () => {},
      push: async () => 'id-1',
      subscribe: (path, cb) => {
        const list = listeners.get(path) ?? [];
        list.push(cb as (value: unknown) => void);
        listeners.set(path, list);
        // A page that subscribes after the team page decided who leads gets the data already sent.
        if (delivered.has(path)) (cb as (value: unknown) => void)(delivered.get(path));
        return () => {
          listeners.set(
            path,
            (listeners.get(path) ?? []).filter((fn) => fn !== cb),
          );
        };
      },
      subscribeConnection: (cb) => {
        cb(true);
        return () => {};
      },
      runTransaction: async () => ({ committed: false, value: null }),
      now: () => Date.now(),
    };

    render(
      <MemoryRouter initialEntries={['/t/TEST01']}>
        <Routes>
          <Route path="/t/:code" element={<TeamPage db={pendingDb} eventId="ev-slow" />} />
        </Routes>
      </MemoryRouter>,
    );

    // Immediately shows Loading…
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText(SLOW_CONNECTION_MESSAGE)).not.toBeInTheDocument();

    // After 10 seconds without data, shows the slow-connection message
    act(() => {
      vi.advanceTimersByTime(SLOW_CONNECTION_DELAY_MS);
    });
    expect(screen.getByText(SLOW_CONNECTION_MESSAGE)).toBeInTheDocument();

    // When data arrives, the slow-connection message disappears and the team page renders
    const team = makeFakeTeam();
    act(() => {
      for (const [path, value] of Object.entries({
        teams: { [team.id]: team }, guests: {}, scoreLog: {}, settings: {}, display: {}, leadership: null,
      })) delivered.set('events/ev-slow/' + path, value);
      for (const cb of listeners.get('events/ev-slow/teams') ?? []) {
        cb({ [team.id]: team });
      }
      for (const cb of listeners.get('events/ev-slow/guests') ?? []) cb({});
      for (const cb of listeners.get('events/ev-slow/scoreLog') ?? []) cb({});
      for (const cb of listeners.get('events/ev-slow/settings') ?? []) cb({});
      for (const cb of listeners.get('events/ev-slow/display') ?? []) cb({});
      for (const cb of listeners.get('events/ev-slow/leadership') ?? []) cb(null);
    });
    act(() => {
      const phone = window.localStorage.getItem('spot-games:phone-id');
      for (const cb of listeners.get('events/ev-slow/leaderPhones/team-1') ?? []) {
        cb({ phone, guestId: 'g-1', at: Date.now() });
      }
    });

    expect(screen.queryByText(SLOW_CONNECTION_MESSAGE)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Test Lions' })).toBeInTheDocument();
  });

  it('SlowConnectionWatch shows the message for plain "Loading…" pages and hides it when data arrives', async () => {
    vi.useFakeTimers();

    function Wrapper({ loading }: { loading: boolean }) {
      const ref = useRef<HTMLDivElement | null>(null);
      return (
        <div ref={ref}>
          <SlowConnectionWatch containerRef={ref} />
          {loading ? <p className="muted">Loading…</p> : <p>Data loaded</p>}
        </div>
      );
    }

    const { rerender } = render(<Wrapper loading={true} />);
    expect(screen.queryByText(SLOW_CONNECTION_MESSAGE)).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(SLOW_CONNECTION_DELAY_MS);
    });
    expect(screen.getByText(SLOW_CONNECTION_MESSAGE)).toBeInTheDocument();

    await act(async () => {
      rerender(<Wrapper loading={false} />);
    });
    expect(screen.queryByText(SLOW_CONNECTION_MESSAGE)).not.toBeInTheDocument();
    expect(screen.getByText('Data loaded')).toBeInTheDocument();
  });

  it('LoadingMessage switches after 10 seconds', () => {
    vi.useFakeTimers();
    render(<LoadingMessage />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(SLOW_CONNECTION_DELAY_MS);
    });
    expect(screen.getByText(SLOW_CONNECTION_MESSAGE)).toBeInTheDocument();
  });
});

describe('T31: offline message on game panels', () => {
  afterEach(() => {
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
  });

  it('shows the exact offline message on open game panels and hides it when back online', async () => {
    const db = new MemoryDb();
    const eventId = 'ev-offline';
    const team = makeFakeTeam();
    await db.set('events/' + eventId + '/games/demo/status', 'open');

    const panels: GamePanelEntry[] = [
      { id: 'demo', label: 'Demo game', Panel: () => <p>Panel body</p>, howToPlay: HOW_TO_PLAY.demo },
    ];

    render(<GameArea team={team} eventId={eventId} db={db} panels={panels} />);

    expect(await screen.findByText('Panel body')).toBeInTheDocument();
    expect(screen.queryByTestId('game-panel-offline')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByTestId('game-panel-offline')).toHaveTextContent(GAME_PANEL_OFFLINE_MESSAGE);

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByTestId('game-panel-offline')).not.toBeInTheDocument();
  });
});
