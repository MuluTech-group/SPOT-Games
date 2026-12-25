import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { DEFAULT_TEAM_COLORS } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import { contrastRatio, readableTextOn } from './sideBoardData';
import ScreenPage from './index';

const EVENT_ID = 't49-columns';

function entry(teamId: string, points: number, activityId: string, extra: Partial<ScoreEntry> = {}): ScoreEntry {
  return {
    teamId,
    points,
    categoryId: 'games',
    activityId,
    reason: 'fake',
    at: 1,
    byRole: 'host',
    undone: false,
    undoOf: null,
    ...extra,
  };
}

/**
 * Three fake teams with entries from every game, plus undone entries:
 * t1: emoji 3 + 2 (speed) + 5 undone, feud 4 + 1 (speed), verse 10, early 1, manual 2
 * t2: emoji 7, feud 6 undone, verse 2 (tried) - 1 (wrong order, old verse game), early 1
 * t3: nothing
 */
const LOG: Record<string, ScoreEntry> = {
  a: entry('t1', 3, 'emoji-medium'),
  b: entry('t1', 2, 'emoji-speed'),
  c: entry('t1', 5, 'emoji-hard', { undone: true }),
  d: entry('t1', 5, 'emoji-hard', { undone: true, undoOf: 'c' }),
  e: entry('t1', 4, 'family-feud'),
  f: entry('t1', 1, 'family-feud-speed'),
  g: entry('t1', 10, 'verse-correct'),
  h: entry('t1', 1, 'early-arrival'),
  i: entry('t1', 2, 'manual'),
  j: entry('t2', 7, 'emoji-easy'),
  k: entry('t2', 6, 'family-feud', { undone: true }),
  l: entry('t2', 6, 'family-feud', { undone: true, undoOf: 'k' }),
  m: entry('t2', 2, 'verse-tried'),
  n: entry('t2', -1, 'verse-wrong-order'),
  o: entry('t2', 1, 'early-arrival'),
};

async function seed(db: Db, game: 'emoji' | 'family-feud' | 'verse', hidden = false): Promise<void> {
  const teams: Record<string, Team> = {};
  ['t1', 't2', 't3'].forEach((id, i) => {
    teams[id] = {
      color: DEFAULT_TEAM_COLORS[i].id,
      number: 1,
      name: 'Fake team ' + (i + 1),
      code: 'C' + i,
      leaderGuestId: null,
      createdAt: i,
    };
  });
  const staffPinHash = await hashPin('2468');
  markUnlocked(staffPinHash);
  await db.set('events/' + EVENT_ID, {
    settings: { name: 'Test Night', staffPinHash, teamSize: 10, teamColors: DEFAULT_TEAM_COLORS },
    teams,
    scoreLog: LOG,
    display: { screen: 'automatic', boardHidden: hidden },
    games: {
      emoji: { status: game === 'emoji' ? 'open' : 'closed' },
      'family-feud': { status: game === 'family-feud' ? 'open' : 'closed' },
      verse: { status: game === 'verse' ? 'open' : 'closed' },
      winners: { step: 'idle' },
    },
  });
}

function renderScreen(db: Db) {
  return render(
    <MemoryRouter initialEntries={['/screen']}>
      <ScreenPage db={db} eventId={EVENT_ID} />
    </MemoryRouter>,
  );
}

async function table(): Promise<Record<string, { game: string; total: string }>> {
  const rows = await screen.findAllByTestId('side-board-row');
  const out: Record<string, { game: string; total: string }> = {};
  for (const r of rows) {
    out[r.getAttribute('data-team') ?? ''] = {
      game: within(r).getByTestId('side-board-game-points').textContent ?? '',
      total: within(r).getByTestId('board-points').textContent ?? '',
    };
  }
  return out;
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('side table three columns (T49, changed item 2 of #117)', () => {
  const expected = {
    emoji: { header: 'Emoji', t1: '5', t2: '7', t3: '0' },
    'family-feud': { header: 'Feud', t1: '5', t2: '0', t3: '0' },
    verse: { header: 'Verse', t1: '10', t2: '1', t3: '0' },
  } as const;

  for (const game of ['emoji', 'family-feud', 'verse'] as const) {
    it('shows "this game" and Total during the ' + game + ' game, without undone entries', async () => {
      const db = createMemoryDb();
      await seed(db, game);
      renderScreen(db);
      expect(await screen.findByTestId('side-board-game-header')).toHaveTextContent(expected[game].header);
      const t = await table();
      // Totals: t1 = 3+2+4+1+10+1+2 = 23, t2 = 7+2-1+1 = 9, t3 = 0.
      expect(t.t1).toEqual({ game: expected[game].t1, total: '23' });
      expect(t.t2).toEqual({ game: expected[game].t2, total: '9' });
      expect(t.t3).toEqual({ game: expected[game].t3, total: '0' });
    });

    it('shows no points in either column during the ' + game + ' game when scores are hidden', async () => {
      const db = createMemoryDb();
      await seed(db, game, true);
      renderScreen(db);
      const rows = await screen.findAllByTestId('side-board-row');
      expect(rows).toHaveLength(3);
      expect(screen.queryByTestId('side-board-game-points')).toBeNull();
      expect(screen.queryByTestId('board-points')).toBeNull();
      expect(screen.queryByTestId('side-board-game-header')).toBeNull();
      for (const r of rows) {
        expect(r.getAttribute('data-rank')).toBeNull();
        expect(r.querySelector('.side-board-col-game, .side-board-col-total, .side-board-rank')).toBeNull();
      }
    });
  }

  it('puts the wristband color on the team cell with readable text for all six colors', async () => {
    const db = createMemoryDb();
    await seed(db, 'emoji');
    renderScreen(db);
    const cells = await screen.findAllByTestId('side-board-team-cell');
    expect(cells).toHaveLength(3);
    for (const color of DEFAULT_TEAM_COLORS) {
      const text = readableTextOn(color.hex);
      const ratio = contrastRatio(color.hex, text) ?? 0;
      expect(ratio, color.id + ' ' + color.hex + ' with ' + text).toBeGreaterThanOrEqual(4.5);
    }
    expect(readableTextOn('#eab308')).toBe('#14281f');
    expect(readableTextOn('#f8fafc')).toBe('#14281f');
    expect(readableTextOn('#111111')).toBe('#ffffff');
  });
});
