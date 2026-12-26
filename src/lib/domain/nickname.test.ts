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
  it('shows only the nickname for guests', () => {
    expect(formatTeamLabel(team, 'Lions')).toBe('Lions');
    expect(formatTeamLabel(team, null)).toBe('Blue-7');
    expect(formatTeamLabel(team, 'Lions', { on: false })).toBe('Blue-7');
  });
  it('shows the color name and nickname for staff', () => {
    expect(formatTeamLabel(team, 'Lions', { staff: true })).toBe('Blue-7 (Lions)');
    expect(formatTeamLabel(team, null, { staff: true })).toBe('Blue-7');
    expect(formatTeamLabel(team, 'Lions', { staff: true, on: false })).toBe('Blue-7');
  });
});

describe('short team names (#200)', () => {
  it('shows the three rows of the table', () => {
    const plain = { name: 'Red-1', teamNumber: 1 };
    expect(formatTeamLabel(plain, null)).toBe('Red-1');
    expect(formatTeamLabel(plain, null, { staff: true })).toBe('Red-1');
    const named = { name: 'Red-1', teamNumber: 1 };
    expect(formatTeamLabel(named, 'Lions')).toBe('Lions');
    expect(formatTeamLabel(named, 'Lions', { staff: true })).toBe('Red-1 (Lions)');
  });

  it('shows the short name to everyone when nicknames are switched off or removed', () => {
    const team = { name: 'Red-1', teamNumber: 1 };
    expect(formatTeamLabel(team, 'Lions', { on: false })).toBe('Red-1');
    expect(formatTeamLabel(team, 'Lions', { on: false, staff: true })).toBe('Red-1');
    expect(formatTeamLabel(team, null)).toBe('Red-1');
    expect(formatTeamLabel(team, null, { staff: true })).toBe('Red-1');
  });

  it('shows an old saved name in the old form as the short name', () => {
    // Saved earlier as "Team" + 7 + "Blue"; the saved data is not changed.
    const old = { name: ['Team', '7', 'Blue'].join(' '), teamNumber: 7 };
    expect(formatTeamLabel(old, null)).toBe('Blue-7');
    expect(formatTeamLabel(old, 'Lions')).toBe('Lions');
    expect(formatTeamLabel(old, 'Lions', { staff: true })).toBe('Blue-7 (Lions)');
    expect(formatTeamLabel(old, 'Lions', { on: false })).toBe('Blue-7');
    expect(old.name).toBe(['Team', '7', 'Blue'].join(' '));
  });

  it('still refuses a nickname that looks like "Red-1"', () => {
    for (const nick of ['Red-1', 'red 1', 'RED-12', 'Blue-3']) {
      expect(checkNickname(nick)).toEqual({ ok: false, error: NICKNAME_LOOKS_LIKE_TEAM_MESSAGE });
    }
  });
});
