import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import BoardPage from './index';
import { DEFAULT_TOP, HIDDEN_MESSAGE, buildBoardRows, parseBoardOptions, takeTop } from './boardData';

const EVENT = 'test-event';
const base = 'events/' + EVENT;

function team(name: string, color = 'blue'): Team {
  return { color, number: 1, name, code: name.toUpperCase(), leaderGuestId: null, createdAt: 0 };
}

function entry(teamId: string, points: number, at: number, extra: Partial<ScoreEntry> = {}): ScoreEntry {
  return {
    teamId,
    points,
    categoryId: 'games',
    activityId: 'emoji-easy',
    reason: 'test',
    at,
    byRole: 'staff',
    undone: false,
    undoOf: null,
    ...extra,
  };
}

async function seededDb() {
  const db = createMemoryDb();
  await db.set(base + '/teams', {
    a: team('Blue', 'blue'),
    b: team('Red', 'red'),
    c: team('Green', 'green'),
    d: team('Yellow', 'yellow'),
    e: team('Black', 'black'),
    f: team('White', 'white'),
  });
  await db.set(base + '/scoreLog', {
    s1: entry('a', 3, 1000),
    s2: entry('b', 9, 2000),
    s3: entry('c', 5, 3000),
    s4: entry('d', 5, 4000),
  });
  await db.set(base + '/settings/name', 'Test Event Night');
  await db.set(base + '/settings/teamColors', [
    { id: 'blue', name: 'Blue', hex: '#1d4ed8' },
    { id: 'red', name: 'Red', hex: '#b91c1c' },
    { id: 'green', name: 'Green', hex: '#15803d' },
    { id: 'yellow', name: 'Yellow', hex: '#eab308' },
    { id: 'black', name: 'Black', hex: '#111111' },
    { id: 'white', name: 'White', hex: '#f8fafc' },
  ]);
  return db;
}

function renderBoard(db: ReturnType<typeof createMemoryDb>, search = '') {
  return render(
    <MemoryRouter initialEntries={['/board' + search]}>
      <Routes>
        <Route path="/board" element={<BoardPage db={db} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

function rowInfo() {
  return screen.getAllByTestId('board-row').map((row) => ({
    team: row.dataset.team,
    rank: Number(row.dataset.rank),
    name: row.querySelector('.board-team')?.textContent,
    points: Number(within(row).getByTestId('board-points').textContent),
  }));
}

describe('parseBoardOptions', () => {
  it('defaults to top 10 and not hidden', () => {
    expect(parseBoardOptions('')).toEqual({ top: DEFAULT_TOP, hidden: false });
    expect(DEFAULT_TOP).toBe(10);
  });

  it('reads ?top=N', () => {
    expect(parseBoardOptions('?top=5').top).toBe(5);
    expect(parseBoardOptions('?top=12').top).toBe(12);
  });

  it('falls back to the default for invalid top values', () => {
    for (const s of ['?top=0', '?top=-3', '?top=abc', '?top=2.5', '?top=']) {
      expect(parseBoardOptions(s).top).toBe(DEFAULT_TOP);
    }
  });

  it('reads ?hide=1', () => {
    expect(parseBoardOptions('?hide=1').hidden).toBe(true);
    expect(parseBoardOptions('?hide=true').hidden).toBe(true);
    expect(parseBoardOptions('?hide=0').hidden).toBe(false);
    expect(parseBoardOptions('?top=5&hide=1')).toEqual({ top: 5, hidden: true });
  });
});

describe('buildBoardRows', () => {
  const teams = {
    a: team('Blue'),
    b: team('Red', 'red'),
    c: team('Green', 'green'),
    d: team('Yellow', 'yellow'),
  };

  it('orders teams by score, highest first, including teams with no entries (0)', () => {
    const rows = buildBoardRows(teams, { s1: entry('a', 3, 1), s2: entry('b', 7, 2), s3: entry('c', 5, 3) }, []);
    expect(rows.map((r) => [r.name, r.total, r.rank])).toEqual([
      ['Red', 7, 1],
      ['Green', 5, 2],
      ['Blue', 3, 3],
      ['Yellow', 0, 4],
    ]);
  });

  it('ties share a rank and tied teams are ordered by team name', () => {
    const rows = buildBoardRows(
      teams,
      { s1: entry('d', 5, 1), s2: entry('a', 5, 2), s3: entry('b', 9, 3), s4: entry('c', 5, 4) },
      [],
    );
    expect(rows.map((r) => [r.name, r.rank])).toEqual([
      ['Red', 1],
      ['Blue', 2],
      ['Green', 2],
      ['Yellow', 2],
    ]);
  });

  it('ignores undone entries and counts negative points', () => {
    const rows = buildBoardRows(
      teams,
      {
        s1: entry('a', 4, 1),
        s2: entry('a', 10, 2, { undone: true }),
        s3: entry('b', -2, 3),
      },
      [],
    );
    const byId = Object.fromEntries(rows.map((r) => [r.teamId, r]));
    expect(byId.a.total).toBe(4);
    expect(byId.b.total).toBe(-2);
    expect(byId.a.rank).toBe(1);
    expect(byId.b.rank).toBe(4);
  });

  it('adds the color chip from settings', () => {
    const rows = buildBoardRows(teams, null, [{ id: 'red', name: 'Red', hex: '#b91c1c' }]);
    const red = rows.find((r) => r.teamId === 'b')!;
    expect(red.colorHex).toBe('#b91c1c');
    expect(red.colorName).toBe('Red');
    expect(rows.find((r) => r.teamId === 'a')!.colorHex).toBeNull();
  });

  it('handles missing teams', () => {
    expect(buildBoardRows(null, null, null)).toEqual([]);
  });

  it('takeTop keeps the first N rows', () => {
    expect(takeTop([1, 2, 3, 4], 2)).toEqual([1, 2]);
    expect(takeTop([1, 2], 10)).toEqual([1, 2]);
  });
});

describe('BoardPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows teams ordered by score with rank, color chip and points', async () => {
    const db = await seededDb();
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    expect(screen.getByRole('heading', { level: 1, name: 'Leaderboard' })).toBeInTheDocument();
    expect(rowInfo()).toEqual([
      { team: 'b', rank: 1, name: 'Red', points: 9 },
      { team: 'c', rank: 2, name: 'Green', points: 5 },
      { team: 'd', rank: 2, name: 'Yellow', points: 5 },
      { team: 'a', rank: 4, name: 'Blue', points: 3 },
      { team: 'e', rank: 5, name: 'Black', points: 0 },
      { team: 'f', rank: 5, name: 'White', points: 0 },
    ]);
    const redRow = screen.getAllByTestId('board-row')[0];
    expect(within(redRow).getByTestId('board-chip')).toHaveStyle({ backgroundColor: '#b91c1c' });
  });

  it('shows the event name and the connection badge in the footer', async () => {
    const db = await seededDb();
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    expect(screen.getByTestId('board-event-name')).toHaveTextContent('Test Event Night');
    expect(screen.getByRole('status')).toHaveTextContent('Online');
  });

  it('re-orders live when scores change', async () => {
    const db = await seededDb();
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    expect(rowInfo()[0].team).toBe('b');
    await act(async () => {
      await db.set(base + '/scoreLog/s5', entry('e', 20, 5000));
    });
    expect(rowInfo()[0]).toEqual({ team: 'e', rank: 1, name: 'Black', points: 20 });
    expect(rowInfo()[1].team).toBe('b');
  });

  it('shows the top 10 by default', async () => {
    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 30, eventId: EVENT });
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    expect(screen.getAllByTestId('board-row')).toHaveLength(10);
    expect(screen.getByTestId('board-list')).toHaveAttribute('data-columns', '2');
  });

  it('?top=5 shows 5 teams', async () => {
    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 30, eventId: EVENT });
    renderBoard(db, '?top=5');
    await screen.findAllByTestId('board-row');
    expect(screen.getAllByTestId('board-row')).toHaveLength(5);
  });

  it('?hide=1 hides all scores and shows the SPOT title and hidden message', async () => {
    const db = await seededDb();
    renderBoard(db, '?hide=1');
    expect(await screen.findByTestId('board-hidden')).toBeInTheDocument();
    expect(HIDDEN_MESSAGE).toBe('Scores are hidden until the winners are announced');
    expect(screen.getByText('Scores are hidden until the winners are announced')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'SPOT Games' })).toBeInTheDocument();
    expect(screen.queryAllByTestId('board-row')).toHaveLength(0);
    expect(screen.queryByText('Red')).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('board-points')).toHaveLength(0);
  });

  it('keeps showing the last known data while offline', async () => {
    const db = await seededDb();
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    const before = rowInfo();
    await act(async () => {
      db.setOnline(false);
    });
    expect(screen.getByRole('status')).toHaveTextContent('Offline');
    expect(rowInfo()).toEqual(before);
  });

  it('marks reduced motion so the reorder animation is skipped', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((q: string) => ({
        matches: q.includes('prefers-reduced-motion'),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    const db = await seededDb();
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    expect(screen.getByTestId('board-page')).toHaveAttribute('data-reduced-motion', 'true');
  });

  it('shows an empty message when there are no teams', async () => {
    const db = createMemoryDb();
    renderBoard(db);
    expect(await screen.findByText('No teams yet.')).toBeInTheDocument();
  });
});
