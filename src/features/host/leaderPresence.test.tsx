import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import HostPage from './index';
import { countConnectedLeaders, isLeaderConnected } from './hostData';

const EVENT = 'test-event';
const base = 'events/' + EVENT;
type Db = ReturnType<typeof createMemoryDb>;

async function unlockedDb(): Promise<Db> {
  const db = createMemoryDb();
  await seedDemoEvent(db, { teams: 4, eventId: EVENT });
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
  return db;
}

function renderHost(db: Db) {
  return render(
    <MemoryRouter initialEntries={['/host']}>
      <Routes>
        <Route path="/host" element={<HostPage db={db} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

function leaderCell(teamId: string): HTMLElement {
  const row = document.querySelector('[data-testid="host-team-row"][data-team="' + teamId + '"]') as HTMLElement;
  return within(row).getByTestId('host-team-leader-page');
}

describe('leader connection helpers', () => {
  const now = 1_000_000;
  it('counts a leader as connected only when seen in the last 90 seconds', () => {
    expect(isLeaderConnected({ a: now - 10_000 }, 'a', now)).toBe(true);
    expect(isLeaderConnected({ a: now - 90_000 }, 'a', now)).toBe(true);
    expect(isLeaderConnected({ a: now - 90_001 }, 'a', now)).toBe(false);
    expect(isLeaderConnected({ a: now - 10_000 }, 'b', now)).toBe(false);
    expect(isLeaderConnected(null, 'a', now)).toBe(false);
    expect(isLeaderConnected({ a: 'bad' }, 'a', now)).toBe(false);
  });

  it('counts connected teams', () => {
    expect(countConnectedLeaders(['a', 'b', 'c'], { a: now, c: now - 200_000 }, now)).toBe(1);
  });
});

describe('host page leader connections', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows per team whether the leader page is connected and a total', async () => {
    const db = await unlockedDb();
    const now = db.now();
    await db.set(base + '/presence', { 'team-01': now, 'team-02': now - 30_000, 'team-03': now - 5 * 60_000 });
    renderHost(db);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(screen.getByTestId('host-leaders-connected')).toHaveTextContent('2 of 4 leaders connected');
    expect(leaderCell('team-01')).toHaveTextContent('Leader page connected');
    expect(leaderCell('team-02')).toHaveTextContent('Leader page connected');
    expect(leaderCell('team-03')).toHaveTextContent('Leader page not connected');
    expect(leaderCell('team-04')).toHaveTextContent('Leader page not connected');
  });

  it('drops a leader page that stopped writing within 2 minutes', async () => {
    const db = await unlockedDb();
    await db.set(base + '/presence', { 'team-01': db.now() });
    renderHost(db);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(leaderCell('team-01')).toHaveTextContent('Leader page connected');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(leaderCell('team-01')).toHaveTextContent('Leader page not connected');
    expect(screen.getByTestId('host-leaders-connected')).toHaveTextContent('0 of 4 leaders connected');
  });

  it('updates live when a leader page writes its presence', async () => {
    const db = await unlockedDb();
    renderHost(db);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(screen.getByTestId('host-leaders-connected')).toHaveTextContent('0 of 4 leaders connected');
    await act(async () => {
      await db.set(base + '/presence/team-02', db.now());
    });
    expect(screen.getByTestId('host-leaders-connected')).toHaveTextContent('1 of 4 leaders connected');
  });
});
