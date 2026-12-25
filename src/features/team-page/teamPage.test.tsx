import { describe, expect, it } from 'vitest';
import { HOW_TO_PLAY } from './howToPlay';
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';
import TeamPage from './index';
import GameArea, { type GamePanelEntry } from './GameArea';
import DemoPanel from './DemoPanel';
import { gamePanels } from './gamePanels';
import { findTeamByCode, teamMembers, teamScoreHistory, teamStanding } from './teamPageData';

const EVENT = 'test-event';
const base = 'events/' + EVENT;

function team(name: string, code: string, color = 'blue'): Team {
  return { color, number: 1, name, code, leaderGuestId: null, createdAt: 0 };
}

function entry(teamId: string, points: number, at: number, extra: Partial<ScoreEntry> = {}): ScoreEntry {
  return {
    teamId,
    points,
    categoryId: 'games',
    activityId: 'emoji-easy',
    reason: 'Emoji puzzle easy',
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
    a: team('Blue', 'AAAAAA', 'blue'),
    b: team('Red', 'BBBBBB', 'red'),
    c: team('Green', 'CCCCCC', 'green'),
    d: team('Yellow', 'DDDDDD', 'yellow'),
  });
  const guests: Record<string, Guest> = {
    g1: { fullName: 'Alice Leader', teamId: 'a', isLeader: true, checkedInAt: 1 },
    g2: { fullName: 'Bob Member', teamId: 'a', isLeader: false, checkedInAt: 2 },
    g3: { fullName: 'Carol Other', teamId: 'b', isLeader: true, checkedInAt: 3 },
  };
  await db.set(base + '/guests', guests);
  await db.set(base + '/scoreLog', {
    s1: entry('a', 5, 1000),
    s2: entry('b', 5, 2000),
    s3: entry('c', 9, 3000),
  });
  await db.set(base + '/settings/teamColors', [
    { id: 'blue', name: 'Blue', hex: '#1d4ed8' },
    { id: 'red', name: 'Red', hex: '#b91c1c' },
  ]);
  return db;
}

function renderPage(db: ReturnType<typeof createMemoryDb>, code: string) {
  return render(
    <MemoryRouter initialEntries={['/t/' + code]}>
      <Routes>
        <Route path="/t/:code" element={<TeamPage db={db} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('rank computation', () => {
  const teams = { a: team('Blue', 'A'), b: team('Red', 'B'), c: team('Green', 'C'), d: team('Yellow', 'D') };

  it('ranks by total, highest first, out of all teams', () => {
    const log = { s1: entry('a', 3, 1), s2: entry('b', 7, 2), s3: entry('c', 5, 3) };
    expect(teamStanding(teams, log, 'b')).toEqual({ total: 7, rank: 1, teamCount: 4 });
    expect(teamStanding(teams, log, 'c')).toEqual({ total: 5, rank: 2, teamCount: 4 });
    expect(teamStanding(teams, log, 'a')).toEqual({ total: 3, rank: 3, teamCount: 4 });
  });

  it('gives tied teams the same rank (1, 2, 2, 4)', () => {
    const log = { s1: entry('a', 5, 1), s2: entry('b', 5, 2), s3: entry('c', 9, 3) };
    expect(teamStanding(teams, log, 'c').rank).toBe(1);
    expect(teamStanding(teams, log, 'a').rank).toBe(2);
    expect(teamStanding(teams, log, 'b').rank).toBe(2);
    // d has no entries: total 0, rank 4
    expect(teamStanding(teams, log, 'd')).toEqual({ total: 0, rank: 4, teamCount: 4 });
  });

  it('ignores undone entries and counts negative points', () => {
    const log = {
      s1: entry('a', 10, 1, { undone: true }),
      s2: entry('b', 4, 2),
      s3: entry('b', -1, 3),
      s4: entry('a', 2, 4),
    };
    expect(teamStanding(teams, log, 'b')).toMatchObject({ total: 3, rank: 1 });
    expect(teamStanding(teams, log, 'a')).toMatchObject({ total: 2, rank: 2 });
  });

  it('ranks all teams first when nobody has scored', () => {
    expect(teamStanding(teams, null, 'a')).toEqual({ total: 0, rank: 1, teamCount: 4 });
  });
});

describe('team lookup and members', () => {
  it('finds a team by code, case-insensitively', () => {
    const teams = { a: team('Blue', 'ABC234') };
    expect(findTeamByCode(teams, 'abc234')?.id).toBe('a');
    expect(findTeamByCode(teams, 'ZZZZZZ')).toBeNull();
    expect(findTeamByCode(null, 'ABC234')).toBeNull();
  });

  it('returns only the members of the team, leader first', () => {
    const guests = {
      g1: { fullName: 'Zed Member', teamId: 'a', isLeader: false, checkedInAt: 1 },
      g2: { fullName: 'Alice Leader', teamId: 'a', isLeader: true, checkedInAt: 2 },
      g3: { fullName: 'Carol Other', teamId: 'b', isLeader: true, checkedInAt: 3 },
    };
    const members = teamMembers(guests, { ...team('Blue', 'A'), id: 'a' });
    expect(members.map((m) => m.fullName)).toEqual(['Alice Leader', 'Zed Member']);
  });

  it('keeps the latest 10 score entries of the team, newest first', () => {
    const log: Record<string, ScoreEntry> = {};
    for (let i = 1; i <= 12; i++) log['s' + String(i).padStart(2, '0')] = entry('a', i, i * 100);
    log.other = entry('b', 99, 99999);
    const history = teamScoreHistory(log, 'a');
    expect(history).toHaveLength(10);
    expect(history[0].points).toBe(12);
    expect(history[9].points).toBe(3);
  });
});

describe('leader page', () => {
  it('shows team, color banner, members, live score and rank for a valid code', async () => {
    const db = await seededDb();
    renderPage(db, 'aaaaaa');
    expect(await screen.findByRole('heading', { level: 1, name: 'Blue' })).toBeInTheDocument();
    expect(screen.getByTestId('team-banner')).toHaveStyle({ backgroundColor: '#1d4ed8' });
    expect(screen.getByText('Alice Leader')).toBeInTheDocument();
    expect(screen.getByText('Bob Member')).toBeInTheDocument();
    expect(screen.getByText('Leader')).toBeInTheDocument();
    expect(screen.queryByText('Carol Other')).not.toBeInTheDocument();
    expect(screen.getByTestId('team-score')).toHaveTextContent('5');
    expect(screen.getByTestId('team-rank')).toHaveTextContent('2 of 4');
  });

  it('shows the not-found message for an unknown code', async () => {
    const db = await seededDb();
    renderPage(db, 'NOPE99');
    expect(await screen.findByText('Team not found - ask check-in')).toBeInTheDocument();
    expect(screen.queryByTestId('team-score')).not.toBeInTheDocument();
    expect(screen.queryByText('Alice Leader')).not.toBeInTheDocument();
  });

  it('shows the not-found message when there are no teams at all', async () => {
    renderPage(createMemoryDb(), 'AAAAAA');
    expect(await screen.findByText('Team not found - ask check-in')).toBeInTheDocument();
  });

  it('updates score and rank live when the score changes', async () => {
    const db = await seededDb();
    renderPage(db, 'AAAAAA');
    await screen.findByTestId('team-score');
    await act(async () => {
      await db.set(base + '/scoreLog/s4', entry('a', 10, 4000));
    });
    expect(screen.getByTestId('team-score')).toHaveTextContent('15');
    expect(screen.getByTestId('team-rank')).toHaveTextContent('1 of 4');
    expect(screen.getAllByText('Emoji puzzle easy').length).toBeGreaterThan(0);
  });

  it('shows an offline badge while offline and keeps the last data', async () => {
    const db = await seededDb();
    renderPage(db, 'AAAAAA');
    await screen.findByTestId('team-score');
    expect(screen.queryByTestId('offline-badge')).not.toBeInTheDocument();
    act(() => db.setOnline(false));
    expect(screen.getByTestId('offline-badge')).toHaveTextContent('offline');
    expect(screen.getByTestId('team-score')).toHaveTextContent('5');
    act(() => db.setOnline(true));
    expect(screen.queryByTestId('offline-badge')).not.toBeInTheDocument();
  });

  it('works with the seeded demo event', async () => {
    const db = createMemoryDb();
    const { eventId } = await seedDemoEvent(db, { teams: 30, eventId: EVENT });
    const teams = (await db.get<Record<string, Team>>(base + '/teams'))!;
    render(
      <MemoryRouter initialEntries={['/t/' + teams['team-01'].code]}>
        <Routes>
          <Route path="/t/:code" element={<TeamPage db={db} eventId={eventId} />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: teams['team-01'].name })).toBeInTheDocument();
    expect(screen.getByTestId('team-rank')).toHaveTextContent('of 30');
  });
});

describe('game panel registry', () => {
  const demoTeam = { ...team('Blue', 'AAAAAA'), id: 'a' };

  it('registers the demo panel under a fake game id, sorted alphabetically', () => {
    expect(gamePanels.map((p) => p.id)).toContain('demo');
    const ids = gamePanels.map((p) => p.id);
    expect(ids).toEqual([...ids].sort());
  });

  it('hides a closed panel and shows "No game is open right now."', async () => {
    const db = createMemoryDb();
    render(<GameArea team={demoTeam} eventId={EVENT} db={db} />);
    expect(await screen.findByText('No game is open right now.')).toBeInTheDocument();
    expect(screen.queryByTestId('demo-panel')).not.toBeInTheDocument();
    await act(async () => {
      await db.set(base + '/games/demo/status', 'closed');
    });
    expect(screen.queryByTestId('demo-panel')).not.toBeInTheDocument();
    expect(screen.getByText('No game is open right now.')).toBeInTheDocument();
  });

  it('shows an open panel and hides it again when the game closes', async () => {
    const db = createMemoryDb();
    await db.set(base + '/games/demo/status', 'open');
    render(<GameArea team={demoTeam} eventId={EVENT} db={db} />);
    const panel = await screen.findByTestId('demo-panel');
    expect(within(panel).getByText(/Blue/)).toBeInTheDocument();
    expect(screen.queryByText('No game is open right now.')).not.toBeInTheDocument();
    await act(async () => {
      await db.set(base + '/games/demo/status', 'closed');
    });
    expect(screen.queryByTestId('demo-panel')).not.toBeInTheDocument();
    expect(screen.getByText('No game is open right now.')).toBeInTheDocument();
  });

  it('only renders panels whose own game is open', async () => {
    const db = createMemoryDb();
    const panels: GamePanelEntry[] = [
      { id: 'alpha', label: 'Alpha', Panel: () => <p>Alpha panel</p>, howToPlay: HOW_TO_PLAY.demo },
      { id: 'demo', label: 'Demo game', Panel: DemoPanel, howToPlay: HOW_TO_PLAY.demo },
    ];
    await db.set(base + '/games/alpha/status', { open: true });
    render(<GameArea team={demoTeam} eventId={EVENT} db={db} panels={panels} />);
    expect(await screen.findByText('Alpha panel')).toBeInTheDocument();
    expect(screen.queryByTestId('demo-panel')).not.toBeInTheDocument();
  });

  it('shows the demo panel on the leader page when the demo game is open', async () => {
    const db = await seededDb();
    renderPage(db, 'AAAAAA');
    await screen.findByTestId('team-score');
    expect(screen.getByText('No game is open right now.')).toBeInTheDocument();
    await act(async () => {
      await db.set(base + '/games/demo/status', 'open');
    });
    expect(screen.getByTestId('demo-panel')).toBeInTheDocument();
  });
});
