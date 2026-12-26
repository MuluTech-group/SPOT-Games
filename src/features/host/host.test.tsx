import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { computeTotals } from '../../lib/domain/score';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import BoardPage from '../board';
import HostPage from './index';
import {
  availableGameFolders,
  buildOverview,
  buildScoresCsv,
  buildTeamRows,
  buildTeamsCsv,
  csvField,
  feedEntries,
  gamePhase,
  normalizeDisplay,
  parseTopN,
} from './hostData';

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

function renderHost(db: Db, opts: { folders?: Set<string>; downloads?: { name: string; text: string }[] } = {}) {
  const downloads = opts.downloads ?? [];
  return render(
    <MemoryRouter initialEntries={['/host']}>
      <Routes>
        <Route
          path="/host"
          element={
            <HostPage
              db={db}
              eventId={EVENT}
              gameFolders={opts.folders ?? new Set(['emoji-host', 'verse-host'])}
              download={(name, text) => downloads.push({ name, text })}
            />
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

function renderBoard(db: Db, search = '') {
  return render(
    <MemoryRouter initialEntries={['/board' + search]}>
      <Routes>
        <Route path="/board" element={<BoardPage db={db} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
});

describe('CSV builders', () => {
  it('escapes commas, quotes and line breaks, and guards against formula injection', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvField(-2)).toBe('-2');
    expect(csvField(null)).toBe('');
  });

  it('teams.csv lists every team with member names and leader', async () => {
    const db = await unlockedDb();
    const teams = await db.get<Record<string, Team>>(base + '/teams');
    const guests = await db.get<Record<string, Guest>>(base + '/guests');
    const log = await db.get<Record<string, ScoreEntry>>(base + '/scoreLog');
    const rows = buildTeamRows(teams, guests, log, []);
    const csv = buildTeamsCsv(rows);
    expect(csv.startsWith('\uFEFFteam,member names,leader,team number,packet,nickname\r\n')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(1 + Object.keys(teams ?? {}).length);
    for (const row of rows) {
      const line = lines.find((l) => l.startsWith(row.name + ','));
      expect(line).toBeDefined();
      for (const m of row.members) expect(line).toContain(m);
      expect(row.leaderName).not.toBe('');
      expect(line?.endsWith(',' + row.leaderName + ',' + row.teamNumber + ',' + (row.packetNumber ?? '') + ',' + (row.nickname ?? ''))).toBe(true);
    }
  });

  it('scores.csv contains every score entry, including undone ones and undo entries, with an undone column', async () => {
    const db = await unlockedDb();
    const teams = await db.get<Record<string, Team>>(base + '/teams');
    const log = (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
    const csv = buildScoresCsv(log, teams);
    const lines = csv.trim().split('\r\n');
    const header = lines[0].replace('\uFEFF', '').split(',');
    expect(header).toContain('undone');
    const undoneCol = header.indexOf('undone');
    expect(lines).toHaveLength(1 + Object.keys(log).length);
    const undoneEntries = Object.entries(log).filter(([, e]) => e.undone);
    expect(undoneEntries.length).toBeGreaterThan(0);
    for (const [id, e] of Object.entries(log)) {
      const line = lines.find((l) => l.startsWith(id + ','));
      expect(line).toBeDefined();
      expect(line?.split(',')[undoneCol]).toBe(e.undone ? 'yes' : 'no');
      expect(line).toContain(teams?.[e.teamId]?.name ?? e.teamId);
    }
  });
});

describe('host data helpers', () => {
  it('normalizes display settings and parses top N', () => {
    expect(normalizeDisplay(null)).toEqual({ boardHidden: false, boardTopN: 10, screen: 'automatic', sideBoard: true, theme: 'light' });
    expect(normalizeDisplay({ boardHidden: true, boardTopN: 5, sideBoard: false, theme: 'dark' })).toEqual({
      boardHidden: true,
      boardTopN: 5,
      screen: 'automatic',
      sideBoard: false,
      theme: 'dark',
    });
    expect(normalizeDisplay({ boardTopN: 0, theme: 'neon' })).toEqual({ boardHidden: false, boardTopN: 10, screen: 'automatic', sideBoard: true, theme: 'light' });
    expect(parseTopN('7')).toBe(7);
    expect(parseTopN('0')).toBeNull();
    expect(parseTopN('abc')).toBeNull();
    expect(parseTopN('2.5')).toBeNull();
  });

  it('reads game status in string and object forms', () => {
    expect(gamePhase(undefined)).toBe('closed');
    expect(gamePhase('closed')).toBe('closed');
    expect(gamePhase('open')).toBe('open');
    expect(gamePhase({ open: true })).toBe('open');
    expect(gamePhase({ status: 'locked', state: 'open' })).toBe('locked');
    expect(gamePhase({ status: 'revealed', state: 'open' })).toBe('revealed');
  });

  it('finds game host folders from glob keys', () => {
    const folders = availableGameFolders({ '../emoji-host/index.tsx': {}, '../verse-host/index.tsx': {} });
    expect([...folders].sort()).toEqual(['emoji-host', 'verse-host']);
  });

  it('counts overview cards and keeps the feed to the last 20 entries', () => {
    const teams = { a: { color: 'blue', number: 1, name: 'Blue', code: 'A', leaderGuestId: null, createdAt: 1 } };
    const guests = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => ['g' + i, { fullName: 'G' + i, teamId: 'a', isLeader: i === 0, checkedInAt: i }]),
    ) as Record<string, Guest>;
    expect(buildOverview(teams, guests, {}, 10)).toEqual({ guestsCheckedIn: 10, teams: 1, openTeams: 0, scoreEntries: 0 });
    expect(buildOverview(teams, guests, {}, 12).openTeams).toBe(1);
    const log: Record<string, ScoreEntry> = {};
    for (let i = 0; i < 25; i++) {
      log['s' + String(i).padStart(2, '0')] = {
        teamId: 'a', points: 1, categoryId: 'games', activityId: 'x', reason: '', at: i, byRole: 'staff', undone: false, undoOf: null,
      };
    }
    const feed = feedEntries(log);
    expect(feed).toHaveLength(20);
    expect(feed[0].entry.at).toBe(24);
  });
});

describe('HostPage', () => {
  it('is behind the staff PIN', async () => {
    const db = await unlockedDb();
    sessionStorage.clear();
    renderHost(db);
    expect(await screen.findByLabelText('PIN')).toBeInTheDocument();
    expect(screen.queryByTestId('host-page')).not.toBeInTheDocument();
  });

  it('shows overview cards and a table of all teams with members, leader and score', async () => {
    const db = await unlockedDb();
    renderHost(db);
    await screen.findByTestId('host-page');
    const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
    const guests = (await db.get<Record<string, Guest>>(base + '/guests')) ?? {};
    const log = (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
    await waitFor(() => expect(screen.getAllByTestId('host-team-row')).toHaveLength(Object.keys(teams).length));
    expect(screen.getByTestId('host-count-guests')).toHaveTextContent(String(Object.keys(guests).length));
    expect(screen.getByTestId('host-count-teams')).toHaveTextContent(String(Object.keys(teams).length));
    expect(screen.getByTestId('host-count-scores')).toHaveTextContent(String(Object.keys(log).length));
    const totals = computeTotals(log);
    const rows = buildTeamRows(teams, guests, log, []);
    for (const el of screen.getAllByTestId('host-team-row')) {
      const row = rows.find((r) => r.id === el.dataset.team)!;
      expect(within(el).getByTestId('host-team-members')).toHaveTextContent(String(row.members.length));
      expect(within(el).getByTestId('host-team-leader')).toHaveTextContent(row.leaderName);
      expect(within(el).getByTestId('host-team-score')).toHaveTextContent(String(totals[row.id] ?? 0));
    }
  });

  it('toggling hide on the host page hides scores on /board, and toggling back shows them', async () => {
    const user = userEvent.setup();
    const db = await unlockedDb();
    renderHost(db);
    const board = renderBoard(db);
    await screen.findByTestId('host-page');
    await within(board.container).findAllByTestId('board-row');

    await user.click(screen.getByTestId('host-hide-toggle'));
    await waitFor(async () => expect(await db.get(base + '/display/boardHidden')).toBe(true));
    expect(await within(board.container).findByTestId('board-hidden')).toBeInTheDocument();
    expect(within(board.container).queryAllByTestId('board-points')).toHaveLength(0);

    await user.click(screen.getByTestId('host-hide-toggle'));
    await waitFor(async () => expect(await db.get(base + '/display/boardHidden')).toBe(false));
    await within(board.container).findAllByTestId('board-row');
    expect(within(board.container).queryByTestId('board-hidden')).not.toBeInTheDocument();
  });

  it('changing top N changes the board, and URL parameters still override', async () => {
    const user = userEvent.setup();
    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 30, eventId: EVENT });
    const hash = await hashPin('2468');
    await db.update(base + '/settings', { staffPinHash: hash });
    markUnlocked(hash);
    renderHost(db);
    const board = renderBoard(db);
    await screen.findByTestId('host-page');
    await waitFor(() => expect(within(board.container).getAllByTestId('board-row')).toHaveLength(10));

    const input = screen.getByLabelText('Top N on board');
    await user.clear(input);
    await user.type(input, '3');
    await user.click(screen.getByRole('button', { name: 'Save top N' }));
    await waitFor(async () => expect(await db.get(base + '/display/boardTopN')).toBe(3));
    await waitFor(() => expect(within(board.container).getAllByTestId('board-row')).toHaveLength(3));

    const urlBoard = renderBoard(db, '?top=5');
    await waitFor(() => expect(within(urlBoard.container).getAllByTestId('board-row')).toHaveLength(5));

    await user.click(screen.getByTestId('host-hide-toggle'));
    await within(board.container).findByTestId('board-hidden');
    const shownByUrl = renderBoard(db, '?hide=0');
    await waitFor(() => expect(within(shownByUrl.container).getAllByTestId('board-row').length).toBeGreaterThan(0));
    const hiddenByUrl = renderBoard(db, '?hide=1');
    expect(within(hiddenByUrl.container).getByTestId('board-hidden')).toBeInTheDocument();
  });

  it('rejects an invalid top N', async () => {
    const user = userEvent.setup();
    const db = await unlockedDb();
    renderHost(db);
    await screen.findByTestId('host-page');
    const input = screen.getByLabelText('Top N on board');
    await user.clear(input);
    await user.type(input, '0');
    await user.click(screen.getByRole('button', { name: 'Save top N' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('whole number');
    expect(await db.get(base + '/display/boardTopN')).toBeNull();
  });

  it('opening and closing a game updates its status in the database, and missing games show "Not available"', async () => {
    const user = userEvent.setup();
    const db = await unlockedDb();
    renderHost(db, { folders: new Set(['family-feud-host', 'verse-host']) });
    await screen.findByTestId('host-page');

    const feud = screen.getByTestId('host-game-family-feud');
    await user.click(within(feud).getByRole('button', { name: 'Open game' }));
    await waitFor(async () => expect(await db.get(base + '/games/family-feud/status')).toBe('open'));
    await waitFor(() => expect(screen.getByTestId('host-game-status-family-feud')).toHaveTextContent('Open'));
    expect(within(feud).getByTestId('host-game-reveal-first-family-feud')).toBeInTheDocument();

    // The verse opens and locks on its own page, never from here.
    const verse = screen.getByTestId('host-game-verse');
    expect(within(verse).queryByRole('button')).toBeNull();
    expect(within(verse).getByRole('link', { name: 'Open host page' })).toHaveAttribute('href', '/host/verse');

    expect(screen.getByTestId('host-game-status-emoji')).toHaveTextContent('Not available');
    expect(within(screen.getByTestId('host-game-emoji')).queryByRole('button')).toBeNull();
  });

  it('shows the last 20 score entries and undoes one with the existing undo function', async () => {
    const user = userEvent.setup();
    const db = await unlockedDb();
    renderHost(db);
    await screen.findByTestId('host-page');
    const log = (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
    await waitFor(() =>
      expect(screen.getAllByTestId('host-feed-row')).toHaveLength(Math.min(20, Object.keys(log).length)),
    );
    const feed = screen.getByRole('list', { name: 'Last 20 score entries' });
    const undoButtons = within(feed).getAllByRole('button', { name: /^Undo / });
    const row = undoButtons[0].closest('li')!;
    const entryId = row.dataset.entry!;
    await user.click(undoButtons[0]);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm' }));
    await waitFor(async () => {
      const after = (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
      expect(after[entryId].undone).toBe(true);
      const audit = Object.values(after).find((e) => e.undoOf === entryId);
      expect(audit?.byRole).toBe('host');
    });
  });

  it('Export downloads teams.csv and scores.csv', async () => {
    const user = userEvent.setup();
    const db = await unlockedDb();
    const downloads: { name: string; text: string }[] = [];
    renderHost(db, { downloads });
    await screen.findByTestId('host-page');
    await waitFor(() => expect(screen.getAllByTestId('host-team-row').length).toBeGreaterThan(0));
    await user.click(screen.getByRole('button', { name: 'Export' }));
    expect(downloads.map((d) => d.name)).toEqual(['teams.csv', 'scores.csv']);
    expect(downloads[1].text).toContain('undone');
  });

  it('has no delete buttons anywhere on the page', async () => {
    const db = await unlockedDb();
    renderHost(db);
    await screen.findByTestId('host-page');
    await waitFor(() => expect(screen.getAllByTestId('host-team-row').length).toBeGreaterThan(0));
    for (const b of screen.getAllByRole('button')) {
      expect(b.textContent ?? '').not.toMatch(/delete|remove|reset|clear/i);
      expect(b.getAttribute('aria-label') ?? '').not.toMatch(/delete|remove|reset|clear/i);
    }
  });

  it('updates the feed live when a score entry is added', async () => {
    const db = await unlockedDb();
    renderHost(db);
    await screen.findByTestId('host-page');
    const before = screen.getAllByTestId('host-feed-row').length;
    await act(async () => {
      await db.set(base + '/scoreLog/zz-new', {
        teamId: 'team-01', points: 4, categoryId: 'games', activityId: 'emoji-easy', reason: 'live', at: Date.UTC(2027, 0, 2),
        byRole: 'staff', undone: false, undoOf: null,
      });
    });
    await waitFor(() => expect(screen.getAllByTestId('host-feed-row')[0].dataset.entry).toBe('zz-new'));
    expect(screen.getAllByTestId('host-feed-row').length).toBe(Math.min(20, before + 1));
  });
});

describe('Host side leaderboard switch (T49)', () => {
  it('defaults to on and updates display/sideBoard immediately when toggled', async () => {
    const db = await unlockedDb();
    const user = userEvent.setup();
    renderHost(db);

    const toggle = (await screen.findByTestId('host-side-board-toggle')) as HTMLInputElement;
    expect(toggle).toBeChecked();
    expect(screen.getByLabelText('Show leaderboard beside the game')).toBe(toggle);

    await user.click(toggle);
    await waitFor(async () => {
      expect(await db.get(base + '/display/sideBoard')).toBe(false);
    });
    expect(toggle).not.toBeChecked();

    await user.click(toggle);
    await waitFor(async () => {
      expect(await db.get(base + '/display/sideBoard')).toBe(true);
    });
    expect(toggle).toBeChecked();
  });
});
