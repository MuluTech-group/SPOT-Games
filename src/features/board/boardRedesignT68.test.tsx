import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { DEFAULT_TEAM_COLORS } from '../../lib/domain/seed';
import { SideLeaderboard } from '../screen/SideLeaderboard';
import BoardPage from './index';
import { podiumRows, showPodiumCards } from './boardData';

const EVENT = 'test-event';
const base = 'events/' + EVENT;

function team(n: number, color: string): Team {
  return {
    color,
    number: 1,
    teamNumber: n,
    name: 'Team ' + n + ' ' + color[0].toUpperCase() + color.slice(1),
    code: 'C' + n,
    leaderGuestId: null,
    createdAt: n,
  };
}

function entry(teamId: string, points: number, at: number): ScoreEntry {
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
  };
}

/** Teams t1..tN with the given totals (index 0 is t1). */
async function dbWithTotals(totals: number[], nicknames: Record<string, string> = {}) {
  const db = createMemoryDb();
  const colors = DEFAULT_TEAM_COLORS.map((c) => c.id);
  const teams: Record<string, Team> = {};
  const log: Record<string, ScoreEntry> = {};
  totals.forEach((points, i) => {
    const id = 't' + (i + 1);
    teams[id] = team(i + 1, colors[i % colors.length]);
    if (points !== 0) log['s' + id] = entry(id, points, 1000 + i);
  });
  await db.set(base + '/teams', teams);
  await db.set(base + '/scoreLog', log);
  await db.set(base + '/settings/teamColors', DEFAULT_TEAM_COLORS);
  await db.set(base + '/settings/name', 'Fake Test Night');
  if (Object.keys(nicknames).length) {
    await db.set(
      base + '/nicknames',
      Object.fromEntries(Object.entries(nicknames).map(([id, text]) => [id, { text, at: 1 }])),
    );
  }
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

function cards() {
  return screen.queryAllByTestId('board-place-card').map((c) => ({
    team: c.dataset.team,
    rank: Number(c.dataset.rank),
    place: c.dataset.place,
    crown: c.querySelector('[data-icon="crown"]') !== null,
    total: within(c).getByTestId('board-place-total').textContent,
  }));
}

afterEach(() => {
  cleanup();
});

describe('T68 full leaderboard: place cards and ties', () => {
  it('shows three cards for places 1 to 3 (gold, silver, bronze) with a crown, the total and the team', async () => {
    const db = await dbWithTotals([50, 90, 70, 20, 10, 5]);
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    expect(cards()).toEqual([
      { team: 't2', rank: 1, place: 'gold', crown: true, total: '90' },
      { team: 't3', rank: 2, place: 'silver', crown: true, total: '70' },
      { team: 't1', rank: 3, place: 'gold', crown: true, total: '50' },
    ].map((c, i) => (i === 2 ? { ...c, place: 'bronze' } : c)));
    // Every team stays in the table, with every column.
    expect(screen.getAllByTestId('board-row')).toHaveLength(6);
    expect(screen.getByRole('heading', { level: 1, name: 'Leaderboard' })).toBeInTheDocument();
  });

  it('gives teams that share a place the same card color and crown', async () => {
    // t1 and t2 tie for place 1, t3 is place 3.
    const db = await dbWithTotals([80, 80, 60, 10]);
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    const c = cards();
    expect(c.map((x) => [x.rank, x.place])).toEqual([
      [1, 'gold'],
      [1, 'gold'],
      [3, 'bronze'],
    ]);
    expect(c.every((x) => x.crown)).toBe(true);
  });

  it('gives two teams tied for place 2 the same silver card', async () => {
    // t1 place 1, t2 and t3 tie for place 2.
    const db = await dbWithTotals([90, 60, 60, 10]);
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    expect(cards().map((x) => [x.rank, x.place])).toEqual([
      [1, 'gold'],
      [2, 'silver'],
      [2, 'silver'],
    ]);
  });

  it('leaves the three cards out and shows only the table when more than three teams are on places 1 to 3', async () => {
    // Three teams tie for place 2: four teams on places 1 to 3.
    const db = await dbWithTotals([90, 60, 60, 60, 10, 5]);
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    expect(screen.queryByTestId('board-podium')).toBeNull();
    expect(screen.queryAllByTestId('board-place-card')).toHaveLength(0);
    expect(screen.getByTestId('board-table')).toBeInTheDocument();
    expect(screen.getAllByTestId('board-row')).toHaveLength(6);
  });

  it('leaves the cards out when four teams tie for place 1', async () => {
    const db = await dbWithTotals([70, 70, 70, 70, 10]);
    renderBoard(db);
    await screen.findAllByTestId('board-row');
    expect(screen.queryAllByTestId('board-place-card')).toHaveLength(0);
    expect(screen.getAllByTestId('board-row')).toHaveLength(5);
  });

  it('counts only the teams the board shows (?top=N)', async () => {
    const db = await dbWithTotals([90, 60, 60, 60, 10]);
    renderBoard(db, '?top=3');
    await screen.findAllByTestId('board-row');
    expect(screen.getAllByTestId('board-row')).toHaveLength(3);
    expect(cards().map((x) => x.rank)).toEqual([1, 2, 2]);
  });

  it('showPodiumCards follows the tie rule', () => {
    const ranks = (...r: number[]) => r.map((rank) => ({ rank, total: 5 }));
    expect(showPodiumCards(ranks(1, 2, 3, 4))).toBe(true);
    expect(showPodiumCards(ranks(1, 1, 3, 4))).toBe(true);
    expect(showPodiumCards(ranks(1, 2, 2, 4))).toBe(true);
    expect(showPodiumCards(ranks(1, 1, 1))).toBe(true);
    expect(showPodiumCards(ranks(1, 2, 2, 2))).toBe(false);
    expect(showPodiumCards(ranks(1, 1, 3, 3))).toBe(false);
    expect(showPodiumCards(ranks(1, 1, 1, 1))).toBe(false);
    expect(showPodiumCards(ranks())).toBe(false);
    expect(podiumRows(ranks(1, 2, 2, 4)).map((r) => r.rank)).toEqual([1, 2, 2]);
  });

  it('splits the table over two cards when there are many teams, and keeps every team', async () => {
    const totals = Array.from({ length: 16 }, (_, i) => 100 - i * 3);
    const db = await dbWithTotals(totals);
    renderBoard(db, '?top=16');
    await screen.findAllByTestId('board-row');
    expect(screen.getAllByTestId('board-table-card')).toHaveLength(2);
    expect(screen.getAllByTestId('board-row')).toHaveLength(16);
    // The repeated headers of the second card are for the eye only.
    expect(screen.getAllByRole('columnheader', { name: 'Total' })).toHaveLength(1);
  });

  it('shows the team color only in a small square before the name, with no number in it', async () => {
    const db = await dbWithTotals([50, 90, 70], { t2: 'Fake Long Nickname' });
    renderBoard(db);
    const rows = await screen.findAllByTestId('board-row');
    for (const row of rows) {
      const cell = within(row).getByTestId('board-team-cell');
      const square = within(cell).getByTestId('team-color-square');
      expect(square.textContent).toBe('');
      expect(cell.firstElementChild).toBe(square);
      expect(cell.style.backgroundColor).toBe('');
    }
    const top = rows.find((r) => r.dataset.team === 't2')!;
    expect(within(top).getByTestId('team-color-square')).toHaveAttribute('data-color', 'yellow');
  });
});

describe('T68 full leaderboard: hidden scores', () => {
  it('shows no place, crown, card or total when scores are hidden', async () => {
    const db = await dbWithTotals([50, 90, 70, 20, 10, 5]);
    const { container } = renderBoard(db, '?hide=1');
    await screen.findByTestId('board-hidden');
    expect(screen.queryByTestId('board-podium')).toBeNull();
    expect(screen.queryAllByTestId('board-place-card')).toHaveLength(0);
    expect(screen.queryByTestId('board-table')).toBeNull();
    expect(screen.queryAllByTestId('board-row')).toHaveLength(0);
    expect(screen.queryAllByTestId('board-points')).toHaveLength(0);
    expect(screen.queryAllByTestId('board-place-total')).toHaveLength(0);
    expect(container.querySelector('[data-icon="crown"]')).toBeNull();
    expect(container.querySelector('.board-crown, .board-rank, .is-podium, [data-rank], [data-place]')).toBeNull();
    expect(container.querySelector('.board-place-card, .board-table-card')).toBeNull();
  });

  it('shows no place, crown, card or total when the host hides the board', async () => {
    const db = await dbWithTotals([50, 90, 70, 20]);
    await db.set(base + '/display/boardHidden', true);
    const { container } = renderBoard(db);
    await screen.findByTestId('board-hidden');
    expect(container.querySelector('[data-icon="crown"]')).toBeNull();
    expect(container.querySelector('[data-rank], [data-place]')).toBeNull();
    expect(screen.queryAllByTestId('board-place-card')).toHaveLength(0);
    expect(screen.queryAllByTestId('board-points')).toHaveLength(0);
  });
});

describe('T68 side leaderboard', () => {
  it('shows crowns for places 1 to 3 and a color-only square before each name', async () => {
    const { hashPin, markUnlocked } = await import('../auth/pin');
    const ScreenPage = (await import('../screen/index')).default;
    const db = await dbWithTotals([50, 90, 70, 70, 10, 5]);
    const staffPinHash = await hashPin('2468');
    markUnlocked(staffPinHash);
    await db.set(base + '/settings/staffPinHash', staffPinHash);
    await db.set(base + '/display/screen', 'automatic');
    await db.set(base + '/games/emoji/status', 'shown');
    const { container } = render(
      <MemoryRouter initialEntries={['/screen']}>
        <Routes>
          <Route path="/screen" element={<ScreenPage db={db} eventId={EVENT} />} />
        </Routes>
      </MemoryRouter>,
    );
    const rows = await screen.findAllByTestId('side-board-row');
    const byRank = rows.map((r) => ({
      rank: r.dataset.rank,
      crown: r.querySelector('.side-board-rank [data-icon="crown"]') !== null,
      rankText: r.querySelector('.side-board-rank')?.textContent,
    }));
    // 90 -> 1, 70 and 70 -> 2, 50 -> 4, 10 -> 5, 5 -> 6
    expect(byRank.map((x) => [x.rank, x.crown])).toEqual([
      ['1', true],
      ['2', true],
      ['2', true],
      ['4', false],
      ['5', false],
      ['6', false],
    ]);
    expect(rows[0].classList.contains('is-podium')).toBe(true);
    expect(rows[3].classList.contains('is-podium')).toBe(false);
    for (const row of rows) {
      const cell = within(row).getByTestId('side-board-team-cell');
      const square = within(cell).getByTestId('team-color-square');
      expect(square.textContent).toBe('');
      expect(cell.style.backgroundColor).toBe('');
    }
    expect(container.querySelector('.side-board')).not.toBeNull();
  });

  it('shows no place, crown, card highlight or total in the side leaderboard when scores are hidden', async () => {
    const { hashPin, markUnlocked } = await import('../auth/pin');
    const ScreenPage = (await import('../screen/index')).default;
    const db = await dbWithTotals([50, 90, 70, 20, 10, 5]);
    const staffPinHash = await hashPin('2468');
    markUnlocked(staffPinHash);
    await db.set(base + '/settings/staffPinHash', staffPinHash);
    await db.set(base + '/display/screen', 'automatic');
    await db.set(base + '/display/boardHidden', true);
    await db.set(base + '/games/emoji/status', 'shown');
    render(
      <MemoryRouter initialEntries={['/screen']}>
        <Routes>
          <Route path="/screen" element={<ScreenPage db={db} eventId={EVENT} />} />
        </Routes>
      </MemoryRouter>,
    );
    const rows = await screen.findAllByTestId('side-board-row');
    const side = screen.getByTestId('side-board');
    expect(rows).toHaveLength(6);
    expect(side.querySelector('[data-icon="crown"]')).toBeNull();
    expect(side.querySelector('.side-board-rank, .is-podium, [data-rank]')).toBeNull();
    expect(within(side).queryAllByTestId('board-points')).toHaveLength(0);
    expect(within(side).queryAllByTestId('side-board-game-points')).toHaveLength(0);
  });
});

describe('T90 no crowns without points', () => {
  const rowsOf = (testId: string, rankClass: string) =>
    screen.getAllByTestId(testId).map((r) => ({
      place: r.querySelector(rankClass)?.textContent || 'crown',
      highlighted: r.classList.contains('is-podium'),
    }));
  const plain = (place: string) => ({ place, highlighted: false });
  const crowned = { place: 'crown', highlighted: true };

  it.each([
    ['10 teams with 0 points: "-" and no crown', Array<number>(10).fill(0), Array.from({ length: 10 }, () => plain('-')), 0],
    ['2 teams with points and 3 without: 2 crowns', [8, 0, 5, 0, 0], [crowned, crowned, plain('3'), plain('3'), plain('3')], 2],
    ['a team below 0 gets no crown', [-2, -4], [plain('-'), plain('-')], 0],
  ])('%s', async (_, totals, expected, cardCount) => {
    const db = await dbWithTotals(totals);
    const board = renderBoard(db);
    await screen.findAllByTestId('board-row');
    await waitFor(() => expect(rowsOf('board-row', '.board-rank')).toEqual(expected));
    expect(cards()).toHaveLength(cardCount);
    board.unmount();

    render(<SideLeaderboard db={db} eventId={EVENT} game="emoji" />);
    await screen.findAllByTestId('side-board-row');
    expect(rowsOf('side-board-row', '.side-board-rank')).toEqual(expected);
  });
});
