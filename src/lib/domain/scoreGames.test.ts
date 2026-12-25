import { describe, expect, it } from 'vitest';
import { computeGameTotals, gameOfActivity } from './score';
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

describe('gameOfActivity (T49, shared with T60)', () => {
  it('maps every activity the games write to its game', () => {
    for (const id of ['emoji-easy', 'emoji-medium', 'emoji-hard', 'emoji-extreme', 'emoji-riddle', 'emoji-orthodox', 'emoji-puzzle-easy', 'emoji-speed']) {
      expect(gameOfActivity(id), id).toBe('emoji');
    }
    for (const id of ['family-feud', 'family-feud-speed']) {
      expect(gameOfActivity(id), id).toBe('family-feud');
    }
    for (const id of ['verse-first', 'verse-second', 'verse-wrong-order', 'verse-correct', 'verse-tried']) {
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
