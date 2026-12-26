import type { Db } from '../../lib/db/types';
import { compareTeamNames, displayTeamName } from '../../lib/domain/teams';
import { eventPath } from '../../lib/db/event';
import { computeTotals, undoScore } from '../../lib/domain/score';
import { effectiveLeaderId, type LeadershipMap } from '../../lib/domain/leadership';
import type { Guest, ScoreEntry, Settings, Team, TeamColor } from '../../lib/domain/types';
import { toArray } from '../auth/settingsStore';
import { normalizeBigScreenTheme, type Theme } from '../../lib/theme';

export type TeamMap = Record<string, Team> | null | undefined;
export type GuestMap = Record<string, Guest> | null | undefined;
export type ScoreLogMap = Record<string, ScoreEntry> | null | undefined;

/** /events/{eventId}/display: what the projector board shows, set from the host page. */
export interface DisplaySettings {
  boardHidden: boolean;
  boardTopN: number;
  /** Big screen (/screen) choice, stored at display/screen. */
  screen: ScreenMode;
  /** Show the side leaderboard beside games on /screen, stored at display/sideBoard (on by default). */
  sideBoard: boolean;
  /** Big screen look (/screen, /board, /winners, ?view=screen), stored at display/theme (light by default). */
  theme: Theme;
}

/** Choices of the host control "Big screen". */
export type ScreenMode = 'automatic' | 'leaderboard' | 'welcome' | 'blank';

export const SCREEN_MODES: readonly { id: ScreenMode; label: string }[] = [
  { id: 'automatic', label: 'Automatic' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'welcome', label: 'Welcome' },
  { id: 'blank', label: 'Blank' },
];

/** Reads display/screen. Anything missing or unknown means Automatic. */
export function normalizeScreenMode(raw: unknown): ScreenMode {
  return raw === 'leaderboard' || raw === 'blank' || raw === 'welcome' ? raw : 'automatic';
}

export const DEFAULT_DISPLAY: DisplaySettings = { boardHidden: false, boardTopN: 10, screen: 'automatic', sideBoard: true, theme: 'light' };
export const MAX_TOP_N = 200;
export const FEED_LIMIT = 20;

export function displayPath(eventId: string): string {
  return eventPath('display', eventId);
}

function truthy(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1';
}

function normalizeSideBoard(raw: unknown): boolean {
  if (raw === false || raw === 'false' || raw === 0 || raw === '0') return false;
  return true;
}

/** Reads stored display settings, falling back to "show top 10". */
export function normalizeDisplay(raw: unknown): DisplaySettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DISPLAY };
  const r = raw as Record<string, unknown>;
  const n = Number(r.boardTopN);
  const boardTopN = Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_TOP_N) : DEFAULT_DISPLAY.boardTopN;
  return { boardHidden: truthy(r.boardHidden), boardTopN, screen: normalizeScreenMode(r.screen), sideBoard: normalizeSideBoard(r.sideBoard), theme: normalizeBigScreenTheme(r.theme) };
}

/** Parses a "top N" input: a whole number from 1 to MAX_TOP_N, or null when invalid. */
export function parseTopN(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= MAX_TOP_N ? n : null;
}

/** Saves the hide flag. Writes only that field, so a concurrent top N change is kept. */
export async function setBoardHidden(db: Db, eventId: string, hidden: boolean): Promise<void> {
  await db.update(displayPath(eventId), { boardHidden: hidden });
}

/** Saves the top N value. Writes only that field, so a concurrent hide change is kept. */
export async function setBoardTopN(db: Db, eventId: string, topN: number): Promise<void> {
  await db.update(displayPath(eventId), { boardTopN: topN });
}

/** Saves the big screen choice at display/screen. Writes only that field. */
export async function setScreenMode(db: Db, eventId: string, mode: ScreenMode): Promise<void> {
  await db.update(displayPath(eventId), { screen: mode });
}

/** Saves the side leaderboard toggle at display/sideBoard. Writes only that field. */
export async function setSideBoard(db: Db, eventId: string, enabled: boolean): Promise<void> {
  await db.update(displayPath(eventId), { sideBoard: enabled });
}

/** Saves the big screen theme at display/theme. Writes only that field. */
export async function setBigScreenTheme(db: Db, eventId: string, theme: Theme): Promise<void> {
  await db.update(displayPath(eventId), { theme });
}

export interface TeamRow {
  id: string;
  name: string;
  colorId: string;
  colorHex: string | null;
  members: string[];
  leaderName: string;
  score: number;
  /** Permanent team number, 0 for teams without one. */
  teamNumber: number;
  packetNumber: number | null;
  createdAt: number;
  /** Team nickname, for the teams export. */
  nickname?: string;
}

function guestsOf(guests: GuestMap, teamId: string): { id: string; guest: Guest }[] {
  return Object.entries(guests ?? {})
    .filter(([, g]) => g != null && g.teamId === teamId)
    .map(([id, guest]) => ({ id, guest }))
    .sort((a, b) => (a.guest.checkedInAt ?? 0) - (b.guest.checkedInAt ?? 0) || a.guest.fullName.localeCompare(b.guest.fullName));
}

/** All teams with member names, leader name and current score (computed from the score log). */
export function buildTeamRows(
  teams: TeamMap,
  guests: GuestMap,
  scoreLog: ScoreLogMap,
  colors: readonly TeamColor[] | null | undefined,
  leadership?: LeadershipMap,
): TeamRow[] {
  const totals = computeTotals(scoreLog ?? {});
  const colorList = toArray<TeamColor>(colors);
  return Object.entries(teams ?? {})
    .filter(([, t]) => t != null)
    .map(([id, team]) => {
      const members = guestsOf(guests, id);
      const leaderId = effectiveLeaderId({ ...team, id }, leadership?.[id], guests);
      const leader =
        (leaderId ? guests?.[leaderId] : undefined) ?? members.find((m) => m.guest.isLeader)?.guest;
      const color = colorList.find((c) => c.id === team.color);
      return {
        id,
        name: team.name ?? id,
        colorId: team.color ?? '',
        colorHex: color?.hex ?? null,
        members: members.map((m) => m.guest.fullName ?? ''),
        leaderName: leader?.fullName ?? '',
        score: totals[id] ?? 0,
        teamNumber: team.teamNumber ?? 0,
        packetNumber: team.packetNumber ?? null,
        createdAt: team.createdAt ?? 0,
      };
    })
    .sort((a, b) => a.teamNumber - b.teamNumber || a.createdAt - b.createdAt || compareTeamNames(a.name, b.name));
}

export interface Overview {
  guestsCheckedIn: number;
  teams: number;
  openTeams: number;
  scoreEntries: number;
}

/** Team size (soft cap) from settings, default 10 like the check-in page. */
export function teamSizeOf(settings: Partial<Settings> | null | undefined): number {
  const size = settings?.teamSize;
  return typeof size === 'number' && size > 0 ? size : 10;
}

/** Overview cards. Open teams are teams with fewer members than the team size (same as check-in). */
export function buildOverview(
  teams: TeamMap,
  guests: GuestMap,
  scoreLog: ScoreLogMap,
  teamSize: number,
): Overview {
  const teamIds = Object.entries(teams ?? {})
    .filter(([, t]) => t != null)
    .map(([id]) => id);
  const counts: Record<string, number> = {};
  let guestsCheckedIn = 0;
  for (const g of Object.values(guests ?? {})) {
    if (!g) continue;
    guestsCheckedIn += 1;
    if (g.teamId) counts[g.teamId] = (counts[g.teamId] ?? 0) + 1;
  }
  return {
    guestsCheckedIn,
    teams: teamIds.length,
    openTeams: teamIds.filter((id) => (counts[id] ?? 0) < teamSize).length,
    scoreEntries: Object.values(scoreLog ?? {}).filter((e) => e != null).length,
  };
}

export interface LogItem {
  id: string;
  entry: ScoreEntry;
}

/** All score log entries, newest first. */
export function sortedLog(log: ScoreLogMap): LogItem[] {
  return Object.entries(log ?? {})
    .filter(([, e]) => e != null)
    .map(([id, entry]) => ({ id, entry }))
    .sort((a, b) => (b.entry.at ?? 0) - (a.entry.at ?? 0) || b.id.localeCompare(a.id));
}

/** The last 20 score entries across all teams, newest first. */
export function feedEntries(log: ScoreLogMap, limit = FEED_LIMIT): LogItem[] {
  return sortedLog(log).slice(0, limit);
}

/** True when the entry can still be undone (not an undo entry, not already undone). */
export function canUndo(log: ScoreLogMap, id: string): boolean {
  const entry = log?.[id];
  if (!entry || entry.undoOf != null || entry.undone) return false;
  return !Object.values(log ?? {}).some((e) => e && e.undoOf === id);
}

/** Undoes an entry with the existing undo function, recorded as done by the host. */
export function undoFromHost(db: Db, eventId: string, entryId: string) {
  return undoScore(db, entryId, { byRole: 'host', eventId });
}

// ---------- Games ----------

export interface GameDef {
  id: string;
  label: string;
  hostPath: string;
  /**
   * Feature folder that holds the game's host page. The game counts as
   * available only when that folder is in the build (see availableGameFolders).
   */
  folder: string;
}

export const GAMES: GameDef[] = [
  { id: 'emoji', label: 'Emoji Bible Puzzles', hostPath: '/host/emoji', folder: 'emoji-host' },
  { id: 'verse', label: 'Unscramble the verse', hostPath: '/host/verse', folder: 'verse-host' },
  { id: 'family-feud', label: 'Family Feud', hostPath: '/host/family-feud', folder: 'family-feud-host' },
];

/** Folders under src/features that exist in this build. */
export function availableGameFolders(
  modules: Record<string, unknown> = import.meta.glob('../{emoji-host,verse-host,family-feud-host}/index.tsx'),
): Set<string> {
  const folders = new Set<string>();
  for (const key of Object.keys(modules)) {
    const m = /^\.\.\/([^/]+)\/index\.tsx$/.exec(key);
    if (m) folders.add(m[1]);
  }
  return folders;
}

export function gameStatusPath(eventId: string, gameId: string): string {
  return eventPath('games/' + gameId + '/status', eventId);
}

export type GamePhase = 'countdown' | 'shown' | 'open' | 'locked' | 'revealed' | 'closed';

/**
 * Reads a stored game status. Accepts 'open'/'closed', true/false, or the
 * object forms { open: true }, { state: 'open' } and { status: 'locked' | 'revealed', state: 'open' }
 * used by the emoji game.
 */
export function gamePhase(status: unknown): GamePhase {
  if (status === 'open' || status === true) return 'open';
  if (status && typeof status === 'object') {
    const s = status as Record<string, unknown>;
    if (s.status === 'countdown' || s.status === 'shown' || s.status === 'locked' || s.status === 'revealed') return s.status;
    if (s.open === true || s.state === 'open' || s.status === 'open') return 'open';
  }
  return 'closed';
}

/** True when the game counts as open for leaders (open, or emoji locked/revealed). */
export function isGameShownOpen(phase: GamePhase): boolean {
  return phase !== 'closed';
}

/** Opens or closes a game by writing only games/{id}/status. */
export async function setGameOpen(db: Db, eventId: string, gameId: string, open: boolean): Promise<void> {
  await db.set(gameStatusPath(eventId, gameId), open ? 'open' : 'closed');
}

// ---------- CSV ----------

/** Escapes one CSV field (quotes it when it contains a comma, quote or line break). */
export function csvField(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  // Guard against spreadsheet formula injection in text typed by guests or staff.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? "'" + s : s;
  return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

/** Builds a CSV text with CRLF line endings and a UTF-8 BOM so spreadsheets open it correctly. */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  return '\uFEFF' + rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}

export const TEAMS_CSV_HEADER = ['team', 'member names', 'leader', 'team number', 'packet', 'nickname'] as const;

/** teams.csv: team, member names (separated by "; "), leader. */
export function buildTeamsCsv(rows: readonly TeamRow[]): string {
  return toCsv([TEAMS_CSV_HEADER, ...rows.map((r) => [
      displayTeamName(r),
      r.members.join('; '),
      r.leaderName,
      r.teamNumber || '',
      r.packetNumber ?? '',
      r.nickname ?? '',
    ])]);
}

export const SCORES_CSV_HEADER = [
  'id',
  'time',
  'team',
  'points',
  'category',
  'activity',
  'reason',
  'by role',
  'undone',
  'undo of',
] as const;

function isoTime(at: unknown): string {
  const n = Number(at);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

/**
 * scores.csv: the full score log in time order, including undone entries and
 * undo entries, with an "undone" column (yes/no).
 */
export function buildScoresCsv(log: ScoreLogMap, teams: TeamMap): string {
  const items = sortedLog(log).reverse();
  const rows = items.map(({ id, entry }) => [
    id,
    isoTime(entry.at),
    teams?.[entry.teamId] ? displayTeamName(teams[entry.teamId]) : entry.teamId ?? '',
    Number(entry.points) || 0,
    entry.categoryId ?? '',
    entry.activityId ?? '',
    entry.reason ?? '',
    entry.byRole ?? '',
    entry.undone ? 'yes' : 'no',
    entry.undoOf ?? '',
  ]);
  return toCsv([SCORES_CSV_HEADER, ...rows]);
}

/** Starts a browser download of a text file. */
export function downloadTextFile(filename: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Leader page presence ----------

/** A leader page counts as connected when its presence was written within this time. */
export const LEADER_CONNECTED_MS = 90_000;

/** Presence map at /events/{eventId}/presence: teamId -> time written by the leader page. */
export type PresenceMap = Record<string, unknown> | null | undefined;

/** True when the team's leader page wrote its presence within the last 90 seconds. */
export function isLeaderConnected(presence: PresenceMap, teamId: string, now: number): boolean {
  const raw = presence?.[teamId];
  if (raw === null || raw === undefined || raw === '') return false;
  const seen = typeof raw === 'object' ? Number((raw as Record<string, unknown>).at) : Number(raw);
  if (!Number.isFinite(seen) || seen <= 0) return false;
  return now - seen <= LEADER_CONNECTED_MS;
}

/** How many of the given teams have a connected leader page. */
export function countConnectedLeaders(teamIds: readonly string[], presence: PresenceMap, now: number): number {
  return teamIds.filter((id) => isLeaderConnected(presence, id, now)).length;
}
