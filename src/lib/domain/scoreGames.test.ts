import { describe, expect, it } from 'vitest';
import {
  MANUAL_ACTIVITY_ID,
  SCORE_COLUMNS,
  computeColumnTotals,
  computeGameTotals,
  computeTotals,
  gameOfActivity,
} from './score';
import { defaultSettings } from './seed';
import type { ScoreEntry } from './types';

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
 * Every activity id the app can write to scoreLog outside of defaultSettings():
 * speed bonuses, verse packet / legacy verse ids, and legacy emoji ids.
 */
const EXTRA_APP_ACTIVITY_IDS = [
  'emoji-speed',
  'emoji-puzzle-easy',
  'family-feud-speed',
  'verse-first',
  'verse-second',
  'verse-wrong-order',
  'verse-correct',
  'verse-close',
  'verse-tried',
];

describe('gameOfActivity (T49, shared with T60)', () => {
  it('maps every activity the games write to its game', () => {
    for (const id of ['emoji-easy', 'emoji-medium', 'emoji-hard', 'emoji-extreme', 'emoji-riddle', 'emoji-orthodox', 'emoji-puzzle-easy', 'emoji-speed']) {
      expect(gameOfActivity(id), id).toBe('emoji');
    }
    for (const id of ['family-feud', 'family-feud-speed']) {
      expect(gameOfActivity(id), id).toBe('family-feud');
    }
    for (const id of ['verse-first', 'verse-second', 'verse-wrong-order', 'verse-correct', 'verse-close', 'verse-tried']) {
      expect(gameOfActivity(id), id).toBe('verse');
    }
    expect(gameOfActivity('early-arrival')).toBe('early-arrival');
    expect(gameOfActivity('manual')).toBe('other');
    expect(gameOfActivity('something-else')).toBe('other');
    expect(gameOfActivity('')).toBe('other');
    expect(gameOfActivity(undefined)).toBe('other');
  });

  it('matches a hand-added activity by its name in the scoring settings', () => {
    const scoring = {
      categories: [
        {
          id: 'games',
          name: 'Games',
          activities: [
            { id: 'picture-round', name: 'Emoji puzzle  bonus', points: 2 },
            { id: 'survey', name: 'Family Feud bonus round', points: 1 },
            { id: 'memory', name: 'Unscramble the verse bonus', points: 1 },
            { id: 'snacks', name: 'Snacks', points: 1 },
          ],
        },
      ],
    };
    expect(gameOfActivity('picture-round')).toBe('other');
    expect(gameOfActivity('picture-round', scoring)).toBe('emoji');
    expect(gameOfActivity('survey', scoring)).toBe('family-feud');
    expect(gameOfActivity('memory', scoring)).toBe('verse');
    expect(gameOfActivity('snacks', scoring)).toBe('other');
  });

  it('maps every non-manual activity in defaultSettings() to a named game column (fails if a new activity has no column)', () => {
    const settings = defaultSettings();
    const defaultIds = settings.scoring.categories.flatMap((c) => c.activities.map((a) => a.id));
    expect(defaultIds.length).toBeGreaterThan(0);

    for (const id of defaultIds) {
      const col = gameOfActivity(id, settings.scoring);
      expect(SCORE_COLUMNS).toContain(col);
      if (id === MANUAL_ACTIVITY_ID) {
        expect(col, id).toBe('other');
      } else {
        expect(col, `Activity "${id}" has no game column in gameOfActivity`).not.toBe('other');
      }
    }
  });
});

describe('computeGameTotals (T49)', () => {
  it('sums only the entries of that game and skips undone entries and undo audit entries', () => {
    const log: Record<string, ScoreEntry> = {
      a: entry('t1', 3, 'emoji-medium'),
      b: entry('t1', 2, 'emoji-speed'),
      c: entry('t1', 5, 'emoji-hard', { undone: true }),
      d: entry('t1', 5, 'emoji-hard', { undone: true, undoOf: 'c' }),
      e: entry('t1', 4, 'family-feud'),
      f: entry('t1', 10, 'verse-correct'),
      g: entry('t2', 1, 'emoji-easy'),
      h: entry('t2', 7, 'manual'),
      i: entry('t2', 6, 'emoji-easy', { undoOf: 'x' }),
    };
    expect(computeGameTotals(log, 'emoji')).toEqual({ t1: 5, t2: 1 });
    expect(computeGameTotals(log, 'family-feud')).toEqual({ t1: 4 });
    expect(computeGameTotals(log, 'verse')).toEqual({ t1: 10 });
  });
});

describe('computeColumnTotals (T60)', () => {
  it('columns add up to total for every entry type the app can write', () => {
    const settings = defaultSettings();
    const allIds = Array.from(
      new Set([
        ...settings.scoring.categories.flatMap((c) => c.activities.map((a) => a.id)),
        ...EXTRA_APP_ACTIVITY_IDS,
      ]),
    );

    const log: Record<string, ScoreEntry> = {};
    allIds.forEach((id, idx) => {
      log['e' + idx] = entry('t1', idx + 1, id);
    });

    const cols = computeColumnTotals(log, settings.scoring);
    const totals = computeTotals(log);
    const t1 = cols.t1;
    expect(t1).toBeDefined();

    const columnSum = t1['early-arrival'] + t1.verse + t1.emoji + t1['family-feud'] + t1.other;
    expect(columnSum).toBe(t1.total);
    expect(t1.total).toBe(totals.t1);

    // Every game column received at least one entry from the app's activity set.
    expect(t1['early-arrival']).toBeGreaterThan(0);
    expect(t1.verse).toBeGreaterThan(0);
    expect(t1.emoji).toBeGreaterThan(0);
    expect(t1['family-feud']).toBeGreaterThan(0);
    expect(t1.other).toBeGreaterThan(0); // manual adjustment
  });

  it('undone entries and undo audit entries count nowhere', () => {
    const log: Record<string, ScoreEntry> = {
      e1: entry('t1', 5, 'early-arrival'),
      e2: entry('t1', 5, 'early-arrival', { undone: true }),
      e3: entry('t1', 5, 'early-arrival', { undone: true, undoOf: 'e2' }),
      e4: entry('t1', 10, 'verse-correct', { undone: true }),
      e5: entry('t1', 3, 'emoji-speed', { undone: true }),
      e6: entry('t1', 8, 'family-feud-speed', { undoOf: 'orig' }),
      e7: entry('t1', 4, 'manual', { undone: true }),
    };

    const cols = computeColumnTotals(log);
    expect(cols.t1).toEqual({
      'early-arrival': 5,
      verse: 0,
      emoji: 0,
      'family-feud': 0,
      other: 0,
      total: 5,
    });
    expect(computeTotals(log)).toEqual({ t1: 5 });
  });
});
