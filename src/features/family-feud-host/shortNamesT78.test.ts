
import { describe, expect, it } from 'vitest';
import { rank } from '../../lib/domain/score';
import { bestThisRound } from './feudData';
import { compareTeams, displayTeamName } from '../../lib/domain/teams';

// #200: names now start with the color, so lists sorted by team use the team number.
describe('short team names: order by team number (#200)', () => {
  const red2 = { teamId: 'r2', name: 'Red-2', teamNumber: 2, createdAt: 2 };
  const blue10 = { teamId: 'b10', name: 'Blue-10', teamNumber: 10, createdAt: 10 };

  it('puts Red-2 before Blue-10 on the leaderboard when totals tie', () => {
    const rows = rank([
      { ...blue10, total: 5 },
      { ...red2, total: 5 },
    ]);
    expect(rows.map((r) => r.name)).toEqual(['Red-2', 'Blue-10']);
  });

  it('puts Red-2 before Blue-10 in "Best this round" when points tie', () => {
    const best = bestThisRound([
      { ...blue10, points: 4 },
      { ...red2, points: 4 },
    ]);
    expect(best.map((r) => r.name)).toEqual(['Red-2', 'Blue-10']);
  });

  it('orders teams by team number with compareTeams', () => {
    const list = [
      { color: 'blue', number: 1, name: 'Blue-10', teamNumber: 10, code: 'A', leaderGuestId: null, createdAt: 10 },
      { color: 'red', number: 1, name: 'Red-2', teamNumber: 2, code: 'B', leaderGuestId: null, createdAt: 2 },
    ];
    expect([...list].sort(compareTeams).map((t) => t.name)).toEqual(['Red-2', 'Blue-10']);
  });

  it('shows old saved names as short names and leaves other names alone', () => {
    expect(displayTeamName({ name: ['Team', '7', 'Blue'].join(' '), teamNumber: 7 })).toBe('Blue-7');
    expect(displayTeamName({ name: ['Team', '3', 'Blue'].join(' '), teamNumber: 3 })).toBe('Blue-3');
    expect(displayTeamName({ name: ['Team', '12', 'White'].join(' '), teamNumber: 12 })).toBe('White-12');
    expect(displayTeamName({ name: 'Blue-2' })).toBe('Blue-2');
    expect(displayTeamName({ name: 'Lions Den', teamNumber: 4 })).toBe('Lions Den');
  });
});
