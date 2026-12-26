import { useEffect, useState } from 'react';
import { compareTeams, teamMatchesSearch } from '../../lib/domain/teams';
import type { Db } from '../../lib/db/types';
import { EVENT_ID, eventPath } from '../../lib/db/event';
import { defaultSettings } from '../../lib/domain/seed';
import type {
  ScoreEntry,
  ScoringCategory,
  ScoringSettings,
  Team,
  TimerSetting,
  TimerSettings,
} from '../../lib/domain/types';
import { toArray } from '../auth/settingsStore';

export type ScoreLogMap = Record<string, ScoreEntry>;
export type TeamMap = Record<string, Team>;

export function scoreLogPath(eventId: string = EVENT_ID): string {
  return eventPath('scoreLog', eventId);
}

export function scoringSettingsPath(eventId: string = EVENT_ID): string {
  return eventPath('settings/scoring', eventId);
}

export function timerSettingsPath(eventId: string = EVENT_ID): string {
  return eventPath('settings/timers', eventId);
}

/** Subscribes to a db path (live updates). */
export function useDbValue<T>(db: Db, path: string): { value: T | null; loaded: boolean } {
  const [state, setState] = useState<{ value: T | null; loaded: boolean; path: string }>({
    value: null,
    loaded: false,
    path,
  });
  useEffect(() => {
    return db.subscribe<T>(path, (value) => setState({ value, loaded: true, path }));
  }, [db, path]);
  if (state.path !== path) return { value: null, loaded: false };
  return { value: state.value, loaded: state.loaded };
}

/** Turns stored lists (arrays, or objects keyed by index as Firebase may return) into arrays. */
function list<T>(value: unknown): T[] {
  return toArray<T>(value);
}

/** Scoring settings with defaults when missing, and lists normalized. */
export function normalizeScoring(raw: Partial<ScoringSettings> | null | undefined): ScoringSettings {
  if (!raw || raw.categories === undefined || raw.categories === null) {
    return defaultSettings().scoring;
  }
  const categories = list<Partial<ScoringCategory>>(raw.categories).map((c) => ({
    id: String(c.id ?? ''),
    name: String(c.name ?? ''),
    activities: list<{ id?: string; name?: string; points?: number }>(c.activities).map((a) => ({
      id: String(a.id ?? ''),
      name: String(a.name ?? ''),
      points: Number(a.points) || 0,
    })),
  }));
  return { categories };
}

/** Timer settings with defaults when missing, and the list normalized. */
export function normalizeTimers(raw: Partial<TimerSettings> | null | undefined): TimerSettings {
  if (!raw || raw.timers === undefined || raw.timers === null) {
    return defaultSettings().timers;
  }
  return {
    timers: list<Partial<TimerSetting>>(raw.timers).map((t) => ({
      id: String(t.id ?? ''),
      name: String(t.name ?? ''),
      seconds: Number(t.seconds) || 0,
    })),
  };
}

export function useScoringSettings(db: Db, eventId: string) {
  const { value, loaded } = useDbValue<Partial<ScoringSettings>>(db, scoringSettingsPath(eventId));
  return { scoring: normalizeScoring(value), loaded };
}

export function useTimerSettings(db: Db, eventId: string) {
  const { value, loaded } = useDbValue<Partial<TimerSettings>>(db, timerSettingsPath(eventId));
  return { timers: normalizeTimers(value), loaded };
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'item'
  );
}

/** Makes an id from a name that is unique among existing ids. */
export function uniqueId(name: string, existing: readonly string[]): string {
  const base = slug(name);
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(base + '-' + n)) n += 1;
  return base + '-' + n;
}

export type EditResult<T> = { ok: true; value: T } | { ok: false; error: string };

function cleanName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

export function parsePoints(text: string): number | null {
  const t = text.trim();
  if (t === '' || !/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function renameCategory(s: ScoringSettings, categoryId: string, name: string): EditResult<ScoringSettings> {
  const n = cleanName(name);
  if (!n) return { ok: false, error: 'Enter a category name.' };
  if (!s.categories.some((c) => c.id === categoryId)) return { ok: false, error: 'That category was not found.' };
  return {
    ok: true,
    value: { categories: s.categories.map((c) => (c.id === categoryId ? { ...c, name: n } : c)) },
  };
}

export function addCategory(s: ScoringSettings, name: string): EditResult<ScoringSettings> {
  const n = cleanName(name);
  if (!n) return { ok: false, error: 'Enter a category name.' };
  if (s.categories.some((c) => c.name.toLowerCase() === n.toLowerCase())) {
    return { ok: false, error: 'A category with that name already exists.' };
  }
  const id = uniqueId(n, s.categories.map((c) => c.id));
  return { ok: true, value: { categories: [...s.categories, { id, name: n, activities: [] }] } };
}

export function addActivity(
  s: ScoringSettings,
  categoryId: string,
  name: string,
  pointsText: string,
): EditResult<ScoringSettings> {
  const n = cleanName(name);
  if (!n) return { ok: false, error: 'Enter an activity name.' };
  const points = parsePoints(pointsText);
  if (points === null) return { ok: false, error: 'Enter the points as a number.' };
  const category = s.categories.find((c) => c.id === categoryId);
  if (!category) return { ok: false, error: 'That category was not found.' };
  const ids = s.categories.flatMap((c) => c.activities.map((a) => a.id));
  const id = uniqueId(n, ids);
  return {
    ok: true,
    value: {
      categories: s.categories.map((c) =>
        c.id === categoryId ? { ...c, activities: [...c.activities, { id, name: n, points }] } : c,
      ),
    },
  };
}

export function updateActivity(
  s: ScoringSettings,
  activityId: string,
  name: string,
  pointsText: string,
): EditResult<ScoringSettings> {
  const n = cleanName(name);
  if (!n) return { ok: false, error: 'Enter an activity name.' };
  const points = parsePoints(pointsText);
  if (points === null) return { ok: false, error: 'Enter the points as a number.' };
  if (!s.categories.some((c) => c.activities.some((a) => a.id === activityId))) {
    return { ok: false, error: 'That activity was not found.' };
  }
  return {
    ok: true,
    value: {
      categories: s.categories.map((c) => ({
        ...c,
        activities: c.activities.map((a) => (a.id === activityId ? { ...a, name: n, points } : a)),
      })),
    },
  };
}

export function parseSeconds(text: string): number | null {
  const n = parsePoints(text);
  if (n === null || n < 0 || !Number.isInteger(n)) return null;
  return n;
}

export function addTimer(t: TimerSettings, name: string, secondsText: string): EditResult<TimerSettings> {
  const n = cleanName(name);
  if (!n) return { ok: false, error: 'Enter a timer name.' };
  const seconds = parseSeconds(secondsText);
  if (seconds === null) return { ok: false, error: 'Enter the seconds as a whole number, 0 or more.' };
  const id = uniqueId(n, t.timers.map((x) => x.id));
  return { ok: true, value: { timers: [...t.timers, { id, name: n, seconds }] } };
}

export function updateTimer(
  t: TimerSettings,
  timerId: string,
  name: string,
  secondsText: string,
): EditResult<TimerSettings> {
  const n = cleanName(name);
  if (!n) return { ok: false, error: 'Enter a timer name.' };
  const seconds = parseSeconds(secondsText);
  if (seconds === null) return { ok: false, error: 'Enter the seconds as a whole number, 0 or more.' };
  if (!t.timers.some((x) => x.id === timerId)) return { ok: false, error: 'That timer was not found.' };
  return {
    ok: true,
    value: { timers: t.timers.map((x) => (x.id === timerId ? { ...x, name: n, seconds } : x)) },
  };
}

/** True for the manual adjustment activity, which requires a reason. */
export function isManualAdjustment(activity: { id: string; name: string }): boolean {
  return activity.id === 'manual' || activity.name.trim().toLowerCase() === 'manual adjustment';
}

/** Teams whose name or color (id or color name) matches the search text. */
export function searchTeams(
  teams: TeamMap,
  colors: readonly { id: string; name: string }[],
  query: string,
  /** Nickname of a team, so staff can find a team by its nickname too. */
  nicknameOfTeam?: (teamId: string) => string | null,
): { id: string; team: Team }[] {
  const q = query.trim().toLowerCase();
  const colorName = (id: string) => colors.find((c) => c.id === id)?.name ?? id;
  return Object.entries(teams)
    .map(([id, team]) => ({ id, team }))
    .filter(({ id, team }) => {
      if (!q) return true;
      return (
        teamMatchesSearch(team, query) ||
        team.color.toLowerCase().includes(q) ||
        colorName(team.color).toLowerCase().includes(q) ||
        teamMatchesSearch(null, query, nicknameOfTeam?.(id))
      );
    })
    .sort((a, b) => compareTeams(a.team, b.team));
}

/** All score log entries, newest first. */
export function recentEntries(log: ScoreLogMap | null | undefined): { id: string; entry: ScoreEntry }[] {
  if (!log) return [];
  return Object.entries(log)
    .filter(([, e]) => e != null)
    .map(([id, entry]) => ({ id, entry }))
    .sort((a, b) => b.entry.at - a.entry.at || b.id.localeCompare(a.id));
}

/** True when the entry can still be undone. */
export function canUndo(log: ScoreLogMap | null | undefined, id: string): boolean {
  const entry = log?.[id];
  if (!entry || entry.undoOf || entry.undone) return false;
  return !Object.values(log ?? {}).some((e) => e && e.undoOf === id);
}
