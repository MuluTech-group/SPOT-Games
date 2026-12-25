import { describe, expect, it } from 'vitest';
import { speedBonuses } from './speedBonus';

const BONUS = [3, 2, 1];
const team = (teamId: string, submittedAt: number | null) => ({ teamId, submittedAt });
const points = (list: ReturnType<typeof speedBonuses>) => Object.fromEntries(list.map((t) => [t.teamId, t.points]));

describe('speedBonuses', () => {
  it('with 1, 2, 3 and 5 correct teams', () => {
    const all = [team('e', 500), team('b', 200), team('a', 100), team('d', 400), team('c', 300)];
    expect(points(speedBonuses([team('a', 100)], BONUS))).toEqual({ a: 3 });
    expect(points(speedBonuses([team('b', 200), team('a', 100)], BONUS))).toEqual({ a: 3, b: 2 });
    expect(points(speedBonuses(all.slice(1, 3).concat(all[4]), BONUS))).toEqual({ a: 3, b: 2, c: 1 });
    expect(speedBonuses(all, BONUS).map((t) => t.teamId)).toEqual(['a', 'b', 'c']);
    expect(points(speedBonuses(all, BONUS))).toEqual({ a: 3, b: 2, c: 1 });
  });

  it('equal times share the higher bonus', () => {
    expect(points(speedBonuses([team('a', 100), team('b', 100), team('c', 200), team('d', 300)], BONUS))).toEqual({
      a: 3,
      b: 3,
      c: 1,
    });
    expect(points(speedBonuses([team('a', 1), team('b', 2), team('c', 3), team('d', 3)], BONUS))).toEqual({
      a: 3,
      b: 2,
      c: 1,
      d: 1,
    });
  });

  it('a team that never pressed Submit gets no bonus and takes no place', () => {
    expect(points(speedBonuses([team('slow', null), team('a', 900)], BONUS))).toEqual({ a: 3 });
    expect(speedBonuses([], BONUS)).toEqual([]);
  });

  it('a bonus of 0 gives nothing', () => {
    expect(points(speedBonuses([team('a', 1), team('b', 2)], [5, 0, 0]))).toEqual({ a: 5 });
  });
});
