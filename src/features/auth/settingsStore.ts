import { useEffect, useState } from 'react';
import type { Db } from '../../lib/db/types';
import { EVENT_ID, eventPath } from '../../lib/db/event';
import { DEFAULT_TEAM_COLORS, defaultSettings } from '../../lib/domain/seed';
import type { Settings, Team } from '../../lib/domain/types';

/** Path of the event settings, e.g. events/nye-2026/settings. */
export function settingsPath(eventId: string = EVENT_ID): string {
  return eventPath('settings', eventId);
}

/** Path of the event teams. */
export function teamsPath(eventId: string = EVENT_ID): string {
  return eventPath('teams', eventId);
}

/** Turns a Firebase value that may be an array or an object keyed by index into an array. */
export function toArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value.filter((v) => v != null) as T[];
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => (value as Record<string, T>)[k])
      .filter((v) => v != null);
  }
  return [];
}

/** Fills in defaults for a settings record read from the db. */
export function normalizeSettings(raw: Partial<Settings> | null): Settings {
  const base = defaultSettings();
  if (!raw) return base;
  return {
    ...base,
    ...raw,
    staffPinHash: typeof raw.staffPinHash === 'string' ? raw.staffPinHash : '',
    teamColors: raw.teamColors === undefined ? DEFAULT_TEAM_COLORS.map((c) => ({ ...c })) : toArray(raw.teamColors),
    teamSize: typeof raw.teamSize === 'number' && raw.teamSize > 0 ? raw.teamSize : base.teamSize,
  };
}

/**
 * Makes sure the event settings exist (first run): creates them with the six
 * default colors when missing, and adds the default colors when the record
 * exists without a teamColors list. Never overwrites existing values.
 */
export async function ensureEventSettings(db: Db, eventId: string = EVENT_ID): Promise<void> {
  await db.runTransaction<Partial<Settings>>(settingsPath(eventId), (current) => {
    if (current == null) {
      const fresh = defaultSettings();
      fresh.name = 'SPOT Games';
      return fresh;
    }
    if (current.teamColors === undefined || current.teamColors === null) {
      return { ...current, teamColors: DEFAULT_TEAM_COLORS.map((c) => ({ ...c })) };
    }
    return undefined;
  });
}

export interface SettingsState {
  settings: Settings | null;
  loading: boolean;
  error: string | null;
}

/** Subscribes to the event settings (live updates) and ensures defaults exist. */
export function useSettings(db: Db, eventId: string = EVENT_ID): SettingsState {
  const [state, setState] = useState<SettingsState>({ settings: null, loading: true, error: null });
  useEffect(() => {
    let active = true;
    ensureEventSettings(db, eventId).catch((err: unknown) => {
      if (active) setState((s) => ({ ...s, loading: false, error: err instanceof Error ? err.message : String(err) }));
    });
    const unsubscribe = db.subscribe<Partial<Settings>>(settingsPath(eventId), (value) => {
      if (!active) return;
      if (value == null) {
        setState((s) => ({ ...s, settings: s.settings }));
        return;
      }
      setState({ settings: normalizeSettings(value), loading: false, error: null });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [db, eventId]);
  return state;
}

/** Subscribes to the event teams (live updates). Returns a map keyed by team id. */
export function useTeams(db: Db, eventId: string = EVENT_ID): Record<string, Team> {
  const [teams, setTeams] = useState<Record<string, Team>>({});
  useEffect(() => {
    const unsubscribe = db.subscribe<Record<string, Team>>(teamsPath(eventId), (value) => {
      setTeams(value ?? {});
    });
    return unsubscribe;
  }, [db, eventId]);
  return teams;
}
