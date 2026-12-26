
import { describe, expect, it } from 'vitest';
import { searchTeams } from './scoringData';
import { searchGuests } from '../checkin/checkinData';
import type { Team } from '../../lib/domain/types';

const mk = (name: string, color: string, teamNumber: number): Team => ({ color, number: 1, teamNumber, name, code: 'C' + teamNumber, leaderGuestId: null, createdAt: teamNumber });

describe('search finds short team names (#200)', () => {
  const teams = { a: mk('Red-1', 'red', 1), b: mk(['Team', '2', 'Yellow'].join(' '), 'yellow', 2), c: mk('Blue-3', 'blue', 3) };
  const colors = [{ id: 'red', name: 'Red' }, { id: 'yellow', name: 'Yellow' }, { id: 'blue', name: 'Blue' }];
  const nicks = (id: string) => (id === 'c' ? 'Lions' : null);

  it('Score finds a team by "Red-1", "red 1", "1" and the nickname', () => {
    expect(searchTeams(teams, colors, 'Red-1', nicks).map((t) => t.id)).toEqual(['a']);
    expect(searchTeams(teams, colors, 'red 1', nicks).map((t) => t.id)).toEqual(['a']);
    expect(searchTeams(teams, colors, '1', nicks).map((t) => t.id)).toContain('a');
    expect(searchTeams(teams, colors, 'lions', nicks).map((t) => t.id)).toEqual(['c']);
    // An old saved name is found by its short name too.
    expect(searchTeams(teams, colors, 'yellow 2', nicks).map((t) => t.id)).toEqual(['b']);
  });

  it('check-in finds the guests of a team by "Red-1", "red 1", "1" and the nickname', () => {
    const guests = [
      { id: 'g1', fullName: 'Fake Guest A', teamId: 'a', isLeader: true, checkedInAt: 1 },
      { id: 'g2', fullName: 'Fake Guest B', teamId: 'c', isLeader: true, checkedInAt: 2 },
    ];
    const teamOf = (id: string) => teams[id as keyof typeof teams];
    expect(searchGuests(guests, 'Red-1', nicks, teamOf).map((g) => g.id)).toEqual(['g1']);
    expect(searchGuests(guests, 'red 1', nicks, teamOf).map((g) => g.id)).toEqual(['g1']);
    expect(searchGuests(guests, '1', nicks, teamOf).map((g) => g.id)).toContain('g1');
    expect(searchGuests(guests, 'Lions', nicks, teamOf).map((g) => g.id)).toEqual(['g2']);
  });
});
