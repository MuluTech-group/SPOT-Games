import { describe, expect, it } from 'vitest';
import { DEFAULT_TEAM_COLORS, defaultSettings } from '../../lib/domain/seed';
import type { Settings, Team } from '../../lib/domain/types';
import {
  addColor,
  deleteBlockedReason,
  deleteColor,
  makeColorId,
  moveColor,
  normalizeHex,
  renameColor,
  reorderColor,
  setTeamSize,
} from './reducers';

function base(): Settings {
  return defaultSettings();
}

function team(color: string, number = 1): Team {
  return { color, number, name: color, code: 'ABC234', leaderGuestId: null, createdAt: 0 };
}

function names(settings: Settings): string[] {
  return settings.teamColors.map((c) => c.name);
}

describe('default colors', () => {
  it('has the six default colors Red, Yellow, Blue, Black, Green, White', () => {
    expect(DEFAULT_TEAM_COLORS.map((c) => c.name)).toEqual(['Red', 'Yellow', 'Blue', 'Black', 'Green', 'White']);
    expect(base().teamColors).toHaveLength(6);
    expect(base().teamSize).toBe(10);
  });
});

describe('addColor', () => {
  it('adds a seventh color at the end with a unique id', () => {
    const result = addColor(base(), { name: 'Purple', hex: '#7C3AED' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(names(result.settings)).toEqual(['Red', 'Yellow', 'Blue', 'Black', 'Green', 'White', 'Purple']);
    expect(result.settings.teamColors[6]).toEqual({ id: 'purple', name: 'Purple', hex: '#7c3aed' });
  });

  it('does not mutate the input settings', () => {
    const settings = base();
    addColor(settings, { name: 'Purple', hex: '#7c3aed' });
    expect(settings.teamColors).toHaveLength(6);
  });

  it('expands short hex and rejects invalid input', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    const bad = addColor(base(), { name: 'Purple', hex: 'purple' });
    expect(bad).toEqual({ ok: false, error: 'Enter a valid hex color like #1d4ed8.' });
    expect(addColor(base(), { name: '  ', hex: '#7c3aed' }).ok).toBe(false);
  });

  it('rejects duplicate names, ignoring case', () => {
    expect(addColor(base(), { name: 'blue', hex: '#0000ff' }).ok).toBe(false);
  });

  it('makes unique ids when the slug is taken', () => {
    const colors = [...base().teamColors, { id: 'purple', name: 'Violet', hex: '#7c3aed' }];
    expect(makeColorId('Purple', colors)).toBe('purple-2');
  });
});

describe('renameColor', () => {
  it('renames a color and keeps its id', () => {
    const result = renameColor(base(), 'blue', 'Sky Blue');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.settings.teamColors.find((c) => c.id === 'blue')?.name).toBe('Sky Blue');
  });

  it('rejects empty or duplicate names and unknown ids', () => {
    expect(renameColor(base(), 'blue', '').ok).toBe(false);
    expect(renameColor(base(), 'blue', 'Red').ok).toBe(false);
    expect(renameColor(base(), 'pink', 'Pink').ok).toBe(false);
    expect(renameColor(base(), 'blue', 'blue').ok).toBe(true);
  });
});

describe('reorderColor', () => {
  it('moves a color up and down', () => {
    const up = reorderColor(base(), 'blue', -1);
    expect(up.ok && names(up.settings)).toEqual(['Red', 'Blue', 'Yellow', 'Black', 'Green', 'White']);
    const down = reorderColor(base(), 'red', 1);
    expect(down.ok && names(down.settings)).toEqual(['Yellow', 'Red', 'Blue', 'Black', 'Green', 'White']);
  });

  it('does nothing at the edges', () => {
    const top = reorderColor(base(), 'red', -1);
    expect(top.ok && names(top.settings)).toEqual(names(base()));
    const bottom = reorderColor(base(), 'white', 1);
    expect(bottom.ok && names(bottom.settings)).toEqual(names(base()));
  });

  it('moves a color to an arbitrary index', () => {
    const moved = moveColor(base(), 'white', 0);
    expect(moved.ok && names(moved.settings)).toEqual(['White', 'Red', 'Yellow', 'Blue', 'Black', 'Green']);
  });
});

describe('deleteColor', () => {
  it('deletes a color that has no teams', () => {
    const result = deleteColor(base(), 'black', { t1: team('blue') });
    expect(result.ok && names(result.settings)).toEqual(['Red', 'Yellow', 'Blue', 'Green', 'White']);
  });

  it('refuses to delete a color that has teams, with a reason', () => {
    const teams = { t1: team('blue'), t2: team('blue', 2) };
    const result = deleteColor(base(), 'blue', teams);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toBe('Cannot delete: 2 teams use this color.');
    expect(deleteBlockedReason('blue', teams)).toBe('Cannot delete: 2 teams use this color.');
    expect(deleteBlockedReason('blue', { t1: team('blue') })).toBe('Cannot delete: 1 team uses this color.');
    expect(deleteBlockedReason('red', teams)).toBeNull();
    expect(deleteBlockedReason('red', null)).toBeNull();
  });
});

describe('setTeamSize', () => {
  it('sets a positive whole number', () => {
    const result = setTeamSize(base(), 8);
    expect(result.ok && result.settings.teamSize).toBe(8);
  });

  it('rejects zero, negative, fractional and NaN values', () => {
    for (const bad of [0, -3, 2.5, NaN]) expect(setTeamSize(base(), bad).ok).toBe(false);
  });
});
