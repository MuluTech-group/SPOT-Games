import type { Settings, Team, TeamColor } from '../../lib/domain/types';

/** Result of a settings reducer: the new settings, or an error message. */
export type ReducerResult = { ok: true; settings: Settings } | { ok: false; error: string };

/** Default team size (soft cap). */
export const DEFAULT_TEAM_SIZE = 10;

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** True for #rgb or #rrggbb. */
export function isValidHex(hex: string): boolean {
  return HEX_RE.test(hex.trim());
}

/** Normalizes a hex color to lowercase #rrggbb, or null if invalid. */
export function normalizeHex(hex: string): string | null {
  const value = hex.trim().toLowerCase();
  if (!isValidHex(value)) return null;
  if (value.length === 4) {
    return '#' + value[1] + value[1] + value[2] + value[2] + value[3] + value[3];
  }
  return value;
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Makes a unique, url-safe id for a new color from its name. */
export function makeColorId(name: string, existing: readonly TeamColor[]): string {
  const base =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'color';
  const ids = new Set(existing.map((c) => c.id));
  if (!ids.has(base)) return base;
  let n = 2;
  while (ids.has(base + '-' + n)) n += 1;
  return base + '-' + n;
}

/** Adds a color at the end of the list. Name must be non-empty and unique; hex must be valid. */
export function addColor(settings: Settings, input: { name: string; hex: string }): ReducerResult {
  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Enter a color name.' };
  if (settings.teamColors.some((c) => sameName(c.name, name))) {
    return { ok: false, error: 'A color named "' + name + '" already exists.' };
  }
  const hex = normalizeHex(input.hex);
  if (!hex) return { ok: false, error: 'Enter a valid hex color like #1d4ed8.' };
  const color: TeamColor = { id: makeColorId(name, settings.teamColors), name, hex };
  return { ok: true, settings: { ...settings, teamColors: [...settings.teamColors, color] } };
}

/** Renames a color. The id stays the same, so existing teams keep their color. */
export function renameColor(settings: Settings, id: string, newName: string): ReducerResult {
  const name = newName.trim();
  if (!settings.teamColors.some((c) => c.id === id)) return { ok: false, error: 'Color not found.' };
  if (!name) return { ok: false, error: 'Enter a color name.' };
  if (settings.teamColors.some((c) => c.id !== id && sameName(c.name, name))) {
    return { ok: false, error: 'A color named "' + name + '" already exists.' };
  }
  return {
    ok: true,
    settings: { ...settings, teamColors: settings.teamColors.map((c) => (c.id === id ? { ...c, name } : c)) },
  };
}

/** Moves a color to a new index (clamped to the list). */
export function moveColor(settings: Settings, id: string, toIndex: number): ReducerResult {
  const from = settings.teamColors.findIndex((c) => c.id === id);
  if (from === -1) return { ok: false, error: 'Color not found.' };
  const to = Math.max(0, Math.min(settings.teamColors.length - 1, toIndex));
  if (to === from) return { ok: true, settings };
  const colors = [...settings.teamColors];
  const [moved] = colors.splice(from, 1);
  colors.splice(to, 0, moved);
  return { ok: true, settings: { ...settings, teamColors: colors } };
}

/** Moves a color one place up (-1) or down (+1). */
export function reorderColor(settings: Settings, id: string, direction: -1 | 1): ReducerResult {
  const from = settings.teamColors.findIndex((c) => c.id === id);
  if (from === -1) return { ok: false, error: 'Color not found.' };
  return moveColor(settings, id, from + direction);
}

/** Number of teams that use the given color id. */
export function countTeamsWithColor(teams: Record<string, Team> | readonly Team[] | null | undefined, colorId: string): number {
  if (!teams) return 0;
  const list = Array.isArray(teams) ? teams : Object.values(teams);
  return list.filter((t) => t && t.color === colorId).length;
}

/** Why a color cannot be deleted, or null when it can. */
export function deleteBlockedReason(colorId: string, teams: Record<string, Team> | readonly Team[] | null | undefined): string | null {
  const count = countTeamsWithColor(teams, colorId);
  if (count === 0) return null;
  return count === 1 ? 'Cannot delete: 1 team uses this color.' : 'Cannot delete: ' + count + ' teams use this color.';
}

/** Deletes a color, unless teams already use it. */
export function deleteColor(
  settings: Settings,
  id: string,
  teams: Record<string, Team> | readonly Team[] | null | undefined,
): ReducerResult {
  if (!settings.teamColors.some((c) => c.id === id)) return { ok: false, error: 'Color not found.' };
  const reason = deleteBlockedReason(id, teams);
  if (reason) return { ok: false, error: reason };
  return { ok: true, settings: { ...settings, teamColors: settings.teamColors.filter((c) => c.id !== id) } };
}

/** Sets the team size soft cap. Must be a whole number of at least 1. */
export function setPacketCount(settings: Settings, value: number): ReducerResult {
  if (!Number.isInteger(value) || value < 1) {
    return { ok: false, error: 'The number of packets must be a whole number of at least 1.' };
  }
  return { ok: true, settings: { ...settings, packetCount: value } };
}

export function setTeamSize(settings: Settings, value: number): ReducerResult {
  if (!Number.isInteger(value) || value < 1) {
    return { ok: false, error: 'Team size must be a whole number of at least 1.' };
  }
  return { ok: true, settings: { ...settings, teamSize: value } };
}

/** Replaces the stored staff PIN hash. */
export function setStaffPinHash(settings: Settings, hash: string): Settings {
  return { ...settings, staffPinHash: hash };
}
