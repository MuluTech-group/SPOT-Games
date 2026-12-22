import { describe, expect, it } from 'vitest';
import { computeTotals, rank } from './score';
import type { ScoreEntry } from './types';

function entry(teamId: string, points: number, extra: Partial<ScoreEntry> = {}): ScoreEntry {
  return {
    teamId,
    points,
    categoryId: 'games',
    activityId: 'emoji-easy',
    reason: '',
    at: 0,
    byRole: 'staff',
    undone: false,
    undoOf: null,
    ...extra,
  };
}

describe('computeTotals', () => {
  it('returns an empty object for no entries', () => {
    expect(computeTotals(null)).toEqual({});
    expect(computeTotals(undefined)).toEqual({});
    expect(computeTotals([])).toEqual({});
    expect(computeTotals({})).toEqual({});
  });

  it('sums points per team from a list or a map', () => {
    const list = [entry('t1', 2), entry('t2', 5), entry('t1', 3)];
    expect(computeTotals(list)).toEqual({ t1: 5, t2: 5 });
    const map = { a: list[0], b: list[1], c: list[2] };
    expect(computeTotals(map)).toEqual({ t1: 5, t2: 5 });
  });

  it('ignores undone entries', () => {
    const totals = computeTotals([
      entry('t1', 2),
      entry('t1', 10, { undone: true }),
      entry('t1', 2, { undone: true, undoOf: 'x' }),
      entry('t2', 1),
    ]);
    expect(totals).toEqual({ t1: 2, t2: 1 });
  });

  it('includes negative points', () => {
    expect(computeTotals([entry('t1', 5), entry('t1', -2)])).toEqual({ t1: 3 });
  });
});

describe('rank', () => {
  it('orders by total, highest first', () => {
    const ranked = rank([
      { teamId: 't1', name: 'Blue', total: 3 },
      { teamId: 't2', name: 'Red', total: 9 },
      { teamId: 't3', name: 'Green', total: 5 },
    ]);
    expect(ranked.map((t) => [t.name, t.rank])).toEqual([
      ['Red', 1],
      ['Green', 2],
      ['Blue', 3],
    ]);
  });

  it('ties share a rank and are ordered by team name (competition ranking)', () => {
    const ranked = rank([
      { teamId: 't1', name: 'Red', total: 4 },
      { teamId: 't2', name: 'Blue-2', total: 7 },
      { teamId: 't3', name: 'Blue', total: 7 },
      { teamId: 't4', name: 'Green', total: 1 },
    ]);
    expect(ranked.map((t) => [t.name, t.rank])).toEqual([
      ['Blue', 1],
      ['Blue-2', 1],
      ['Red', 3],
      ['Green', 4],
    ]);
  });

  it('does not mutate the input', () => {
    const input = [
      { teamId: 't1', name: 'Blue', total: 1 },
      { teamId: 't2', name: 'Red', total: 2 },
    ];
    rank(input);
    expect(input[0].teamId).toBe('t1');
  });
});
