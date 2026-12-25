import { describe, expect, it } from 'vitest';
import {
  checkNickname,
  cleanNickname,
  encodeNicknameKey,
  formatTeamLabel,
  looksLikeTeamName,
  nicknameIndexKey,
  nicknameLength,
  nicknamesOn,
  normalizeNickname,
  NICKNAME_LENGTH_MESSAGE,
  NICKNAME_LOOKS_LIKE_TEAM_MESSAGE,
  NICKNAME_CHARS_MESSAGE,
} from './nickname';

describe('nickname checks', () => {
  it('trims and accepts letters, numbers, spaces, punctuation and emoji', () => {
    expect(cleanNickname('  Lions   Club ')).toBe('Lions Club');
    expect(checkNickname('  Lions ')).toEqual({ ok: true, text: 'Lions' });
    expect(checkNickname('አንበሶች').ok).toBe(true);
    expect(checkNickname('Lion 7!').ok).toBe(true);
    expect(checkNickname('🦁 Lions').ok).toBe(true);
    expect(checkNickname('A'.repeat(20)).ok).toBe(true);
  });

  it('refuses too short, too long, and more than one line', () => {
    expect(checkNickname('A')).toEqual({ ok: false, error: NICKNAME_LENGTH_MESSAGE });
    expect(checkNickname('   ')).toEqual({ ok: false, error: NICKNAME_LENGTH_MESSAGE });
    expect(checkNickname('A'.repeat(21))).toEqual({ ok: false, error: NICKNAME_LENGTH_MESSAGE });
    expect(checkNickname('Li\nons')).toEqual({ ok: false, error: NICKNAME_CHARS_MESSAGE });
    expect(checkNickname('Lions <b>')).toEqual({ ok: false, error: NICKNAME_CHARS_MESSAGE });
  });

  it('counts emoji as one character', () => {
    expect(nicknameLength('🦁🦁')).toBe(2);
    expect(checkNickname('🦁'.repeat(20)).ok).toBe(true);
  });

  it('refuses names that look like team names', () => {
    for (const name of ['Blue', 'blue', 'Blue-2', 'Blue 2', 'Team 7', 'team7', 'Team 7 Blue', 'Red']) {
      expect(looksLikeTeamName(name), name).toBe(true);
      expect(checkNickname(name)).toEqual({ ok: false, error: NICKNAME_LOOKS_LIKE_TEAM_MESSAGE });
    }
    expect(looksLikeTeamName('Lions')).toBe(false);
    expect(looksLikeTeamName('Bluebirds')).toBe(false);
  });

  it('normalizes case, spaces and accents, and encodes key characters', () => {
    expect(normalizeNickname('Lions')).toBe(normalizeNickname('li ons'));
    expect(normalizeNickname('LÍONS')).toBe('lions');
    expect(encodeNicknameKey('a.b$c#d[e]f/g')).not.toMatch(/[.#$[\]/]/);
    expect(nicknameIndexKey('Li.ons')).toBe(nicknameIndexKey('li . ons'));
    expect(nicknameIndexKey('Lions')).not.toBe(nicknameIndexKey('Tigers'));
  });

  it('nicknames are on unless the host turns them off', () => {
    expect(nicknamesOn(null)).toBe(true);
    expect(nicknamesOn({})).toBe(true);
    expect(nicknamesOn({ nicknamesOn: true })).toBe(true);
    expect(nicknamesOn({ nicknamesOn: false })).toBe(false);
  });
});

describe('team labels', () => {
  const team = { name: 'Team 7 Blue', teamNumber: 7 };
  it('shows the nickname with the team number for guests', () => {
    expect(formatTeamLabel(team, 'Lions')).toBe('Team 7 Lions');
    expect(formatTeamLabel(team, null)).toBe('Team 7 Blue');
    expect(formatTeamLabel(team, 'Lions', { on: false })).toBe('Team 7 Blue');
  });
  it('shows the color name and nickname for staff', () => {
    expect(formatTeamLabel(team, 'Lions', { staff: true })).toBe('Team 7 Blue (Lions)');
    expect(formatTeamLabel(team, null, { staff: true })).toBe('Team 7 Blue');
    expect(formatTeamLabel(team, 'Lions', { staff: true, on: false })).toBe('Team 7 Blue');
  });
});
