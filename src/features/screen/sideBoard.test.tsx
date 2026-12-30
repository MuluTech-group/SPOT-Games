import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import type { ScoreEntry, Team, TeamColor } from '../../lib/domain/types';

const TEST_COLORS: TeamColor[] = [
  { id: 'emerald', name: 'Emerald', hex: '#0f6b4f' },
  { id: 'gold', name: 'Gold', hex: '#c9a227' },
  { id: 'crimson', name: 'Crimson', hex: '#9f1239' },
  { id: 'blue', name: 'Blue', hex: '#1d4ed8' },
  { id: 'purple', name: 'Purple', hex: '#7e22ce' },
  { id: 'teal', name: 'Teal', hex: '#0f766e' },
];
import { hashPin, markUnlocked } from '../auth/pin';
import { buildHiddenBoardRows, HIDDEN_MESSAGE } from '../board/boardData';
import ScreenPage from './index';
import {
  SIDE_BOARD_HIGHLIGHT_MS,
  SIDE_BOARD_PAGE_MS,
  isTimerInLastSeconds,
  pageCount,
  pageSlice,
  shouldShowSideBoard,
} from './sideBoardData';

const EVENT_ID = 't49-test';

async function seedTeams(db: Db, count: number, scores?: number[]): Promise<void> {
  const teams: Record<string, Team> = {};
  const scoreLog: Record<string, ScoreEntry> = {};
  for (let i = 0; i < count; i++) {
    const id = 't' + String(i + 1).padStart(2, '0');
    const color = TEST_COLORS[i % TEST_COLORS.length];
    teams[id] = {
      color: color.id,
      number: Math.floor(i / TEST_COLORS.length) + 1,
      name: 'Team ' + String(i + 1).padStart(2, '0'),
      code: 'C' + (i + 1),
      leaderGuestId: null,
      createdAt: 1000 + i,
    };
    const pts = scores ? scores[i] ?? 0 : (count - i) * 2;
    if (pts !== 0) {
      scoreLog['s' + i] = {
        teamId: id,
        points: pts,
        categoryId: 'games',
        activityId: 'round',
        reason: 'Round',
        at: 2000 + i,
        byRole: 'host',
        undone: false,
        undoOf: null,
      };
    }
  }
  const staffPinHash = await hashPin('2468');
  markUnlocked(staffPinHash);
  await db.set('events/' + EVENT_ID, {
    settings: {
      name: 'Test Night',
      staffPinHash,
      teamSize: 10,
      teamColors: TEST_COLORS,
    },
    teams,
    scoreLog,
    display: { screen: 'automatic' },
    games: {
      emoji: { status: 'closed' },
      'family-feud': { status: 'closed' },
      verse: { status: 'open' },
      winners: { step: 'idle' },
    },
  });
}

/** During an emoji question the side leaderboard has only pages with teams. */
async function openEmoji(db: Db) {
  await db.set('events/' + EVENT_ID + '/games/verse/status', 'closed');
  await db.set('events/' + EVENT_ID + '/games/emoji/status', 'open');
}

function renderScreen(db: Db) {
  return render(
    <MemoryRouter initialEntries={['/screen']}>
      <ScreenPage db={db} eventId={EVENT_ID} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  cleanup();
});

describe('sideBoardData helpers (T49)', () => {
  it('shows side board only on game views when enabled (on by default)', () => {
    expect(shouldShowSideBoard('emoji', undefined)).toBe(true);
    expect(shouldShowSideBoard('family-feud', true)).toBe(true);
    expect(shouldShowSideBoard('verse', null)).toBe(true);
    expect(shouldShowSideBoard('emoji', false)).toBe(false);
    expect(shouldShowSideBoard('leaderboard', true)).toBe(false);
    expect(shouldShowSideBoard('welcome', true)).toBe(false);
    expect(shouldShowSideBoard('blank', true)).toBe(false);
    expect(shouldShowSideBoard('winners', true)).toBe(false);
    expect(shouldShowSideBoard(null, true)).toBe(false);
  });

  it('paginates 6, 15, 16 and 30 rows into pages of up to 15', () => {
    expect(pageCount(6)).toBe(1);
    expect(pageCount(15)).toBe(1);
    expect(pageCount(16)).toBe(2);
    expect(pageCount(30)).toBe(2);
    const items = Array.from({ length: 16 }, (_, i) => i + 1);
    expect(pageSlice(items, 0)).toHaveLength(15);
    expect(pageSlice(items, 1)).toEqual([16]);
  });

  it('detects the last 10 seconds of an open timer', () => {
    const now = 100_000;
    expect(isTimerInLastSeconds('open', now + 10_000, now)).toBe(true);
    expect(isTimerInLastSeconds('open', now + 1, now)).toBe(true);
    expect(isTimerInLastSeconds('open', now + 10_001, now)).toBe(false);
    expect(isTimerInLastSeconds('open', now, now)).toBe(false);
    expect(isTimerInLastSeconds('locked', now + 5_000, now)).toBe(false);
    expect(isTimerInLastSeconds('revealed', now + 5_000, now)).toBe(false);
  });

  it('orders hidden rows by wristband color order and ignores points', () => {
    const colors = TEST_COLORS.slice(0, 3); // emerald, gold, crimson (or first 3)
    const teams: Record<string, Team> = {
      a: { color: colors[2].id, number: 1, name: 'Alpha', code: 'A', leaderGuestId: null, createdAt: 1 },
      b: { color: colors[0].id, number: 1, name: 'Beta', code: 'B', leaderGuestId: null, createdAt: 2 },
      c: { color: colors[1].id, number: 1, name: 'Gamma', code: 'C', leaderGuestId: null, createdAt: 3 },
    };
    const rows = buildHiddenBoardRows(teams, colors);
    expect(rows.map((r) => r.teamId)).toEqual(['b', 'c', 'a']);
  });
});

describe('SideLeaderboard on /screen (T49)', () => {
  it('shows 6 teams with ties sharing a rank and no pager', async () => {
    const db = createMemoryDb();
    await seedTeams(db, 6, [10, 10, 6, 4, 4, 0]);
    await openEmoji(db);
    renderScreen(db);

    const rows = await screen.findAllByTestId('side-board-row');
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r.getAttribute('data-rank'))).toEqual(['1', '1', '3', '4', '4', '6']);
    expect(screen.queryByTestId('side-board-pager')).toBeNull();
  });

  it('shows 15 teams on one page with no pager', async () => {
    const db = createMemoryDb();
    await seedTeams(db, 15);
    await openEmoji(db);
    renderScreen(db);

    const rows = await screen.findAllByTestId('side-board-row');
    expect(rows).toHaveLength(15);
    expect(screen.queryByTestId('side-board-pager')).toBeNull();
  });

  it('paginates 16 teams across 2 pages every 8 seconds and shows "1 of 2" / "2 of 2"', async () => {
    vi.useFakeTimers();
    const db = createMemoryDb();
    await seedTeams(db, 16);
    await openEmoji(db);
    renderScreen(db);

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getAllByTestId('side-board-row')).toHaveLength(15);
    expect(screen.getByTestId('side-board-pager')).toHaveTextContent('1 of 2');

    await act(async () => {
      vi.advanceTimersByTime(SIDE_BOARD_PAGE_MS);
    });
    expect(screen.getAllByTestId('side-board-row')).toHaveLength(1);
    expect(screen.getByTestId('side-board-pager')).toHaveTextContent('2 of 2');

    await act(async () => {
      vi.advanceTimersByTime(SIDE_BOARD_PAGE_MS);
    });
    expect(screen.getAllByTestId('side-board-row')).toHaveLength(15);
    expect(screen.getByTestId('side-board-pager')).toHaveTextContent('1 of 2');
  });

  it('paginates 30 teams and updates within 1 second on a new score, highlights "+3" for 2s, and returns to page 1', async () => {
    vi.useFakeTimers();
    const db = createMemoryDb();
    await seedTeams(db, 30);
    await openEmoji(db);
    renderScreen(db);

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getAllByTestId('side-board-row')).toHaveLength(15);
    expect(screen.getByTestId('side-board-pager')).toHaveTextContent('1 of 2');

    // Move to page 2
    await act(async () => {
      vi.advanceTimersByTime(SIDE_BOARD_PAGE_MS);
    });
    expect(screen.getByTestId('side-board-pager')).toHaveTextContent('2 of 2');

    // Award +3 points to Team 01 (on page 1) and measure update latency
    const startMs = performance.now();
    await act(async () => {
      await db.set('events/' + EVENT_ID + '/scoreLog/newScore', {
        teamId: 't01',
        points: 3,
        categoryId: 'games',
        activityId: 'bonus',
        reason: 'Bonus',
        at: Date.now(),
        byRole: 'host',
        undone: false,
        undoOf: null,
      });
    });
    const elapsedMs = performance.now() - startMs;
    expect(elapsedMs).toBeLessThan(1000);

    // Immediately back on page 1 with Team 01 highlighted and showing "+3"
    expect(screen.getByTestId('side-board-pager')).toHaveTextContent('1 of 2');
    const topRow = screen.getAllByTestId('side-board-row')[0];
    expect(topRow).toHaveAttribute('data-team', 't01');
    expect(topRow).toHaveAttribute('data-changed', 'true');
    expect(screen.getByTestId('side-board-delta')).toHaveTextContent('+3');
    expect(topRow).toHaveTextContent(String(30 * 2 + 3));

    // Still highlighted just before 2 seconds
    await act(async () => {
      vi.advanceTimersByTime(SIDE_BOARD_HIGHLIGHT_MS - 100);
    });
    expect(screen.getByTestId('side-board-delta')).toHaveTextContent('+3');

    // Highlight cleared after 2 seconds
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.queryByTestId('side-board-delta')).toBeNull();
  });

  it('never shows the QR code for lost pages by itself on the side leaderboard, which only turns through its team pages (#315)', async () => {
    vi.useFakeTimers();
    const db = createMemoryDb();
    await seedTeams(db, 16);
    renderScreen(db);
    const next = () => act(async () => void vi.advanceTimersByTime(SIDE_BOARD_PAGE_MS));
    const seen = async () => {
      const pages: string[] = [];
      for (let i = 0; i < 4; i++) {
        expect(screen.queryByTestId('screen-join-qr')).toBeNull();
        expect(screen.queryAllByTestId('side-board-row').length).toBeGreaterThan(0);
        pages.push(screen.getByTestId('side-board-pager').textContent ?? '');
        await next();
      }
      return pages;
    };
    // While teams work on the verse.
    await act(async () => {});
    expect(await seen()).toEqual(['1 of 2', '2 of 2', '1 of 2', '2 of 2']);
    // During a question.
    await act(() => openEmoji(db));
    expect(await seen()).toEqual(['1 of 2', '2 of 2', '1 of 2', '2 of 2']);
    // After the answer is revealed.
    await act(() => db.set('events/' + EVENT_ID + '/games/emoji/status', { status: 'revealed', state: 'open' }));
    expect(await seen()).toEqual(['1 of 2', '2 of 2', '1 of 2', '2 of 2']);
  });

  it('never shows the QR code for lost pages by itself on the leaderboard view (#315)', async () => {
    vi.useFakeTimers();
    const db = createMemoryDb();
    await seedTeams(db, 16);
    await db.set('events/' + EVENT_ID + '/display/screen', 'leaderboard');
    renderScreen(db);
    await act(async () => {});
    const table = screen.getByTestId('board-page');
    for (let i = 0; i < 12; i++) {
      expect(screen.queryByTestId('screen-join-qr')).toBeNull();
      await act(async () => void vi.advanceTimersByTime(8_000));
    }
    expect(screen.getByTestId('board-page')).toBe(table);
  });

  it('opens the QR code for lost pages with the button, and "Close" or Escape closes it (#315)', async () => {
    const db = createMemoryDb();
    await seedTeams(db, 16);
    await db.set('events/' + EVENT_ID + '/display/screen', 'leaderboard');
    renderScreen(db);
    const button = await screen.findByRole('button', { name: 'Lost page QR code' });
    expect(screen.queryByTestId('screen-lost-qr-dialog')).toBeNull();
    const view = screen.getByTestId('screen-page').getAttribute('data-view');

    button.focus();
    await act(async () => button.click());
    const dialog = screen.getByTestId('screen-lost-qr-dialog');
    expect(dialog).toHaveTextContent('Team leaders: lost your page? Scan here');
    expect(screen.getByTestId('screen-join-qr').querySelector('svg')).not.toBeNull();

    // It stays open by itself.
    vi.useFakeTimers();
    await act(async () => void vi.advanceTimersByTime(120_000));
    expect(screen.getByTestId('screen-lost-qr-dialog')).toBeInTheDocument();
    vi.useRealTimers();

    await act(async () => within(dialog).getByRole('button', { name: 'Close' }).click());
    expect(screen.queryByTestId('screen-lost-qr-dialog')).toBeNull();
    expect(screen.queryByTestId('screen-join-qr')).toBeNull();
    expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', view ?? '');
    expect(document.activeElement).toBe(button);

    // The keyboard opens it, and Escape closes it.
    button.focus();
    await act(async () => button.click());
    const again = screen.getByTestId('screen-lost-qr-dialog');
    await act(async () => {
      again.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(screen.queryByTestId('screen-lost-qr-dialog')).toBeNull();
    expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', view ?? '');
  });

  it('has the "Lost page QR code" button in every view, and not before the staff PIN (#315)', async () => {
    const db = createMemoryDb();
    await seedTeams(db, 4);
    for (const mode of ['welcome', 'leaderboard', 'blank'] as const) {
      await db.set('events/' + EVENT_ID + '/display/screen', mode);
      renderScreen(db);
      await screen.findByTestId('screen-page');
      expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', mode);
      expect(screen.getByRole('button', { name: 'Lost page QR code' })).toBeInTheDocument();
      cleanup();
    }
    // The welcome screen keeps its large QR code.
    await db.set('events/' + EVENT_ID + '/display/screen', 'welcome');
    renderScreen(db);
    expect(await screen.findByTestId('screen-join-qr')).toHaveTextContent('Team leaders: lost your page? Scan here');
    cleanup();

    sessionStorage.clear();
    renderScreen(db);
    expect(await screen.findByLabelText('PIN')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lost page QR code' })).toBeNull();
  });

  it('does not change page during the last 10 seconds of a game timer', async () => {
    vi.useFakeTimers();
    const baseNow = 1_700_000_000_000;
    vi.setSystemTime(baseNow);
    const db = createMemoryDb();
    await seedTeams(db, 20);
    // Open emoji game with 9 seconds left on the timer
    await db.update('events/' + EVENT_ID + '/games/emoji', {
      status: 'open',
      currentQuestionId: 'q1',
      opensAt: baseNow - 21_000,
      endsAt: baseNow + 9_000,
    });
    renderScreen(db);

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('side-board-pager')).toHaveTextContent('1 of 2');

    // 8 seconds pass (1 second still left on timer): page must NOT change
    await act(async () => {
      vi.advanceTimersByTime(SIDE_BOARD_PAGE_MS);
    });
    expect(screen.getByTestId('side-board-pager')).toHaveTextContent('1 of 2');

    // Timer ends and another 8 seconds pass: page rotation resumes
    await act(async () => {
      vi.advanceTimersByTime(SIDE_BOARD_PAGE_MS);
    });
    expect(screen.getByTestId('side-board-pager')).toHaveTextContent('2 of 2');
  });

  it('hides points, ranks and score order when boardHidden is true', async () => {
    const db = createMemoryDb();
    // Give team 03 the highest score and team 01 the lowest score, with distinct colors
    await seedTeams(db, 4, [1, 5, 50, 20]);
    await db.update('events/' + EVENT_ID + '/display', { boardHidden: true });
    renderScreen(db);

    expect(await screen.findByTestId('side-board-hidden-message')).toHaveTextContent(HIDDEN_MESSAGE);
    const rows = screen.getAllByTestId('side-board-row');
    expect(rows).toHaveLength(4);
    // Ordered by color index (t01=color 0, t02=color 1, t03=color 2, t04=color 3), NOT by points (t03, t04, t02, t01)
    expect(rows.map((r) => r.getAttribute('data-team'))).toEqual(['t01', 't02', 't03', 't04']);
    expect(screen.queryByTestId('board-points')).toBeNull();
    for (const r of rows) {
      expect(r.getAttribute('data-rank')).toBeNull();
    }
  });

  it('responds at once to the host display/sideBoard switch and stays off on non-game views', async () => {
    const db = createMemoryDb();
    await seedTeams(db, 6);
    renderScreen(db);

    expect(await screen.findByTestId('side-board')).toBeInTheDocument();
    expect(screen.getByTestId('screen-view')).toHaveAttribute('data-side-board', 'true');

    // Host turns sideBoard off
    await act(async () => {
      await db.update('events/' + EVENT_ID + '/display', { sideBoard: false });
    });
    expect(screen.queryByTestId('side-board')).toBeNull();
    expect(screen.getByTestId('screen-view')).toHaveAttribute('data-side-board', 'false');

    // Host turns sideBoard back on
    await act(async () => {
      await db.update('events/' + EVENT_ID + '/display', { sideBoard: true });
    });
    expect(screen.getByTestId('side-board')).toBeInTheDocument();

    // Switch to Welcome / Leaderboard / Blank: side board must stay hidden
    for (const mode of ['welcome', 'leaderboard', 'blank'] as const) {
      await act(async () => {
        await db.update('events/' + EVENT_ID + '/display', { screen: mode });
      });
      expect(screen.queryByTestId('side-board')).toBeNull();
    }
  });

  it('respects prefers-reduced-motion', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((q: string) => ({
        matches: q.includes('prefers-reduced-motion'),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    const db = createMemoryDb();
    await seedTeams(db, 6);
    renderScreen(db);

    const sideBoard = await screen.findByTestId('side-board');
    expect(sideBoard).toHaveAttribute('data-reduced-motion', 'true');
  });

  it('uses CSS container units with vw fallbacks for game projector views and never scrolls the side board', () => {
    const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
    const emojiCss = read('src/features/emoji-host/emoji-host.css');
    const feudCss = read('src/features/family-feud-host/family-feud.css');
    const screenCss = read('src/features/screen/screen.css');
    const sideCss = read('src/features/screen/side-board.css');

    expect(emojiCss).toContain('container-type: inline-size');
    expect(emojiCss).toContain('cqi');
    expect(feudCss).toContain('container-type: inline-size');
    expect(feudCss).toContain('cqi');
    expect(screenCss).toContain('grid-template-columns: minmax(0, 70fr) minmax(0, 30fr)');
    expect(screenCss).toContain('container-type: inline-size');
    expect(sideCss).toContain('grid-template-rows: repeat(15, minmax(0, 1fr))');
    expect(sideCss).toContain('overflow: hidden');
    expect(sideCss).toContain('clamp(20px,');
    expect(sideCss).toContain('prefers-reduced-motion: reduce');
  });
});
