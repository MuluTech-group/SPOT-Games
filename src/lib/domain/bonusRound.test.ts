import { describe, expect, it } from 'vitest';
import {
  finalRaceOrder,
  findTies,
  isTieOrderStale,
  openTies,
  raceOrder,
  rankWithTieOrder,
  readBonusPlaces,
  scoreBonus,
  tieOrder,
  type BonusChoice,
  type BonusPlaces,
  type BonusScore,
} from './bonusRound';
import { rank, type TeamTotal } from './score';

const teams = (totals: Record<string, number>): TeamTotal[] =>
  Object.entries(totals).map(([teamId, total], i) => ({ teamId, name: 'Red-' + (i + 1), total, teamNumber: i + 1 }));
const ties = (totals: Record<string, number>, places: BonusPlaces = 5) =>
  findTies(rank(teams(totals)), places).map((g) => [g.place, g.teamIds]);
const score = (right: number, wrong: number, lastRightAt: number | null = null): BonusScore => ({
  right,
  wrong,
  score: right * 3 - wrong,
  lastRightAt,
});
const places = (totals: Record<string, number>, order: Parameters<typeof rankWithTieOrder>[1]) =>
  rankWithTieOrder(teams(totals), order).map((t) => [t.teamId, t.rank, t.tieBreak ?? false]);

describe('findTies', () => {
  it('finds nothing without a tie, and nothing among teams with 0 points or below the last place that counts', () => {
    expect(ties({ a: 9, b: 8, c: 7, d: 6 })).toEqual([]);
    expect(ties({ a: 9, b: 0, c: 0 })).toEqual([]);
    expect(ties({ a: 9, b: 8, c: 7, d: 6, e: 6 }, 3)).toEqual([]);
    expect(ties({ a: 9, b: 8, c: 7, d: 6, e: 5, f: 4, g: 4 })).toEqual([]);
    expect(ties({})).toEqual([]);
  });

  it('finds ties for place 4 and 5 with the top 5, and only for places 1 to 3 with the top 3', () => {
    const totals = { a: 9, b: 9, c: 7, d: 6, e: 6, f: 6 };
    expect(ties(totals)).toEqual([
      [1, ['a', 'b']],
      [4, ['d', 'e', 'f']],
    ]);
    expect(ties(totals, 3)).toEqual([[1, ['a', 'b']]]);
    expect(ties({ a: 9, b: 8, c: 7, d: 6, e: 5, f: 5 })).toEqual([[5, ['e', 'f']]]);
  });

  it('reads the setting: 3 or 5, and 5 for anything else', () => {
    expect([3, 5, undefined, null, 4, '3'].map(readBonusPlaces)).toEqual([3, 5, 5, 5, 5, 5]);
  });

  it('finds one group, two groups, and more than 3 teams on one place', () => {
    expect(ties({ a: 9, b: 8, c: 8, d: 6 })).toEqual([[2, ['b', 'c']]]);
    expect(ties({ a: 9, b: 9, c: 7, d: 7, e: 7 })).toEqual([
      [1, ['a', 'b']],
      [3, ['c', 'd', 'e']],
    ]);
    expect(ties({ a: 9, b: 9, c: 9, d: 9, e: 5 })).toEqual([[1, ['a', 'b', 'c', 'd']]]);
  });
});

describe('scoreBonus', () => {
  const key: BonusChoice[] = ['A', 'B', 'C'];
  const window = { opensAt: 1000, endsAt: 61000 };

  it('gives +3 and -1, goes below 0, and keeps the time of the last right answer', () => {
    const answers = {
      a: { 0: { choice: 'A', at: 2000 }, 1: { choice: 'B', at: 3000 }, 2: { choice: 'A', at: 4000 } },
      b: [{ choice: 'D', at: 2000 }],
    };
    const first = scoreBonus(key, answers, ['a', 'b', 'c'], window);
    expect(first).toEqual({ a: score(2, 1, 3000), b: score(0, 1), c: score(0, 0) });
    // Scoring the same answers again changes nothing.
    expect(scoreBonus(key, answers, ['a', 'b', 'c'], window)).toEqual(first);
  });

  it('counts only answers tapped inside the 60 seconds, for questions of the round', () => {
    const answers = {
      a: { 0: { choice: 'A', at: 999 }, 1: { choice: 'B', at: 61000 }, 2: { choice: 'C', at: 61001 }, 9: { choice: 'A', at: 5000 } },
    };
    expect(scoreBonus(key, answers, ['a'], window).a).toEqual(score(1, 0, 61000));
  });

  it('uses the points of the round', () => {
    expect(scoreBonus(key, { a: [{ choice: 'A', at: 2000 }, { choice: 'A', at: 3000 }] }, ['a'], window, { right: 5, wrong: 2 }).a.score).toBe(3);
  });
});

describe('tieOrder and rankWithTieOrder', () => {
  const totals = { a: 50, b: 50, c: 30, d: 30, e: 30, f: 10 };
  const groups = findTies(rank(teams(totals)), 5);

  it('gives the same places as rank() without a saved order', () => {
    const plain = rank(teams(totals));
    for (const order of [null, undefined, {}]) expect(rankWithTieOrder(teams(totals), order)).toEqual(plain);
  });

  it('orders each group on its own, so a team never passes a team with more points', () => {
    const order = tieOrder(groups, { a: score(1, 3), b: score(2, 0, 9), c: score(20, 0, 9), d: score(1, 0, 5), e: score(1, 0, 4) });
    expect(places(totals, order)).toEqual([
      ['b', 1, true],
      ['a', 2, true],
      ['c', 3, true],
      ['e', 4, true],
      ['d', 5, true],
      ['f', 6, false],
    ]);
  });

  it('equal scores: the earlier last right answer wins; equal everything shares the place', () => {
    const order = tieOrder(groups, { a: score(2, 0, 900), b: score(2, 0, 800), c: score(0, 0), d: score(0, 0), e: score(1, 0, 5) });
    expect(places(totals, order)).toEqual([
      ['b', 1, true],
      ['a', 2, true],
      ['e', 3, true],
      ['c', 4, true],
      ['d', 4, true],
      ['f', 6, false],
    ]);
  });

  it('nobody right: they share the place as before', () => {
    const order = tieOrder(groups, {});
    expect(places(totals, order).map(([, r]) => r)).toEqual([1, 1, 3, 3, 3, 6]);
    expect(places(totals, order).every(([, , t]) => t === false)).toBe(true);
    // The round was played, so nobody is called again.
    expect(openTies(teams(totals), order, 5)).toEqual([]);
  });

  it('a total changed after the round: that order no longer counts, the other group keeps its order', () => {
    const order = tieOrder(groups, { a: score(1, 0, 5), b: score(2, 0, 9), c: score(3, 0, 9), d: score(2, 0, 5), e: score(1, 0, 4) });
    expect(isTieOrderStale(teams(totals), order)).toBe(false);
    const changed = { ...totals, a: 51 };
    expect(isTieOrderStale(teams(changed), order)).toBe(true);
    expect(places(changed, order).slice(0, 3)).toEqual([
      ['a', 1, false],
      ['b', 2, false],
      ['c', 3, true],
    ]);
    // A third team that joins a decided tie opens it again.
    const joined = { ...totals, f: 50 };
    expect(isTieOrderStale(teams(joined), order)).toBe(true);
    expect(openTies(teams(joined), order, 5)[0].teamIds).toEqual(['a', 'b', 'f']);
  });
});

describe('race order', () => {
  it('puts the highest score first, and equal scores keep the order they had', () => {
    const first = raceOrder(['a', 'b', 'c'], { b: score(1, 0) });
    expect(first).toEqual(['b', 'a', 'c']);
    expect(raceOrder(first, { a: score(1, 0), b: score(1, 0), c: score(0, 1) })).toEqual(['b', 'a', 'c']);
  });

  it('the final order looks at the time of the last right answer too', () => {
    expect(finalRaceOrder(['a', 'b', 'c'], { a: score(1, 0, 9), b: score(1, 0, 4), c: score(0, 2) })).toEqual(['b', 'a', 'c']);
  });
});
