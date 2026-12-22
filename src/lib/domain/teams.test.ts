import { describe, expect, it } from 'vitest';
import * as teams from './teams';

describe('teams signatures', () => {
  it('exports every listed function', () => {
    for (const name of ['nextTeamName', 'createTeam', 'placeGuests', 'addGuest', 'moveGuest', 'setLeader', 'swapLeader']) {
      expect(typeof (teams as Record<string, unknown>)[name]).toBe('function');
    }
  });

  it('throws not implemented until the team logic ticket fills them in', () => {
    expect(() => teams.nextTeamName('Blue', [])).toThrow('not implemented');
  });
});
