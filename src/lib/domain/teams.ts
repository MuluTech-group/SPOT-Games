import type { Db } from '../db/types';
import { EVENT_ID } from '../db/event';
import type { Guest, Team, TeamColor } from './types';

/** A team record together with its id (the key under /events/{eventId}/teams). */
export interface TeamWithId extends Team {
  id: string;
}

/** A guest record together with its id (the key under /events/{eventId}/guests). */
export interface GuestWithId extends Guest {
  id: string;
}

/** An open (not full) team with its current member count, input to {@link placeGuests}. */
export interface OpenTeam {
  teamId: string;
  memberCount: number;
}

/** Result of {@link placeGuests}: the team to put the group on, or that a new team is needed. */
export type Placement = { teamId: string } | { needsNewTeam: true };

/** Result of {@link createTeam}. */
export interface CreatedTeam {
  teamId: string;
  team: Team;
}

/** Result of {@link addGuest}. */
export interface AddedGuest {
  guestId: string;
  /** True when another guest with the same full name already exists. */
  possibleDuplicate: boolean;
}

type TeamMap = Record<string, Team>;
type GuestMap = Record<string, Guest>;

/** Characters used in team codes (no look-alikes such as I, O, 0, 1). */
export const TEAM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TEAM_CODE_LENGTH = 6;

function randomIndex(max: number): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % max;
}

/** Generates a random 6-character team code from {@link TEAM_CODE_ALPHABET}. */
export function generateTeamCode(): string {
  let code = '';
  for (let i = 0; i < TEAM_CODE_LENGTH; i++) code += TEAM_CODE_ALPHABET[randomIndex(TEAM_CODE_ALPHABET.length)];
  return code;
}

/** Generates a unique key for a new record. */
function newKey(prefix: string): string {
  let s = '';
  for (let i = 0; i < 16; i++) s += TEAM_CODE_ALPHABET[randomIndex(TEAM_CODE_ALPHABET.length)].toLowerCase();
  return prefix + Date.now().toString(36) + s;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Returns the next team name for a color: the first team of a color is the
 * color name ("Blue"), the next is "Blue-2", then "Blue-3". Numbers never
 * repeat, even if a team is later emptied.
 * @param color the color name, e.g. "Blue"
 * @param existingTeams all existing teams of the event
 */
export function nextTeamName(color: string, existingTeams: readonly Team[]): string {
  const number = nextTeamNumber(color, existingTeams, null);
  return number <= 1 ? color : `${color}-${number}`;
}

/**
 * Highest number ever used by a team of this color, plus one.
 * A team counts for the color when its stored color is the color id (or name),
 * or when its name is "<color>" / "<color>-<n>" (covers seeded or renamed data).
 */
function nextTeamNumber(colorName: string, existingTeams: readonly Team[], colorId: string | null): number {
  const suffix = new RegExp(`^${escapeRegExp(colorName)}-(\\d+)$`);
  let max = 0;
  for (const team of existingTeams) {
    const byColor = team.color === colorName || (colorId !== null && team.color === colorId);
    const match = suffix.exec(team.name ?? '');
    const byName = team.name === colorName || match !== null;
    if (!byColor && !byName) continue;
    let n = typeof team.number === 'number' && team.number > 0 ? team.number : 1;
    if (!byColor && match) n = Math.max(n, Number(match[1]));
    if (!byColor && team.name === colorName) n = Math.max(n, 1);
    if (n > max) max = n;
  }
  return max + 1;
}

/**
 * Creates a new team of the given color through a transaction so two check-in
 * devices creating the same color at the same moment get distinct numbers and
 * names. Generates a unique 6-character `code` from
 * ABCDEFGHJKLMNPQRSTUVWXYZ23456789.
 * @param db the database
 * @param color the team color
 * @param eventId the active event id
 */
export async function createTeam(db: Db, color: TeamColor, eventId: string): Promise<CreatedTeam> {
  let teamId = newKey('team-');
  let created: Team | null = null;
  const result = await db.runTransaction<TeamMap>(`events/${eventId}/teams`, (current) => {
    const teams: TeamMap = { ...(current ?? {}) };
    const number = nextTeamNumber(color.name, Object.values(teams), color.id);
    const usedCodes = new Set(Object.values(teams).map((t) => t.code));
    let code = generateTeamCode();
    for (let tries = 0; usedCodes.has(code) && tries < 1000; tries++) code = generateTeamCode();
    while (teamId in teams) teamId = newKey('team-');
    const team: Team = {
      color: color.id,
      number,
      name: number <= 1 ? color.name : `${color.name}-${number}`,
      code,
      leaderGuestId: null,
      createdAt: Date.now(),
    };
    teams[teamId] = team;
    created = team;
    return teams;
  });
  if (!result.committed || created === null) throw new Error('Could not create team');
  return { teamId, team: created };
}

async function readGuests(db: Db, eventId: string): Promise<GuestMap> {
  return (await db.get<GuestMap>(`events/${eventId}/guests`)) ?? {};
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Decides where an arriving group goes. Guests fill teams in arrival order up
 * to `teamSize` (soft cap). A group that arrived together stays on ONE team:
 * if no open team can hold the whole group without going over `teamSize`,
 * returns `{ needsNewTeam: true }`.
 * @param openTeams teams that are still open, with their member counts
 * @param groupSize number of guests arriving together
 * @param teamSize the configured soft cap
 */
export function placeGuests(openTeams: readonly OpenTeam[], groupSize: number, teamSize: number): Placement {
  // Teams are considered in the given (arrival) order; the first one that can
  // hold the whole group without going over teamSize wins.
  for (const team of openTeams) {
    if (team.memberCount >= teamSize) continue; // full teams are not open
    if (team.memberCount + groupSize <= teamSize) return { teamId: team.teamId };
  }
  return { needsNewTeam: true };
}

/**
 * Adds a checked-in guest to a team. Duplicate full names are allowed; the
 * result flags `possibleDuplicate` when the same full name already exists.
 */
export async function addGuest(db: Db, fullName: string, teamId: string): Promise<AddedGuest> {
  const eventId = EVENT_ID;
  const name = fullName.trim();
  const guests = await readGuests(db, eventId);
  const key = normalizeName(name);
  const possibleDuplicate = Object.values(guests).some((g) => normalizeName(g.fullName ?? '') === key);
  const guest: Guest = { fullName: name, teamId, isLeader: false, checkedInAt: Date.now() };
  const guestId = await db.push(`events/${eventId}/guests`, guest);
  return { guestId, possibleDuplicate };
}

/** Moves a guest to another team (and clears their leader flag if they led the old team). */
export async function moveGuest(db: Db, guestId: string, toTeamId: string): Promise<void> {
  const base = `events/${EVENT_ID}`;
  const guest = await db.get<Guest>(`${base}/guests/${guestId}`);
  if (!guest) throw new Error(`Guest ${guestId} not found`);
  if (guest.teamId === toTeamId) return;
  const updates: Record<string, unknown> = {
    [`guests/${guestId}/teamId`]: toTeamId,
    [`guests/${guestId}/isLeader`]: false,
  };
  const oldTeam = await db.get<Team>(`${base}/teams/${guest.teamId}`);
  if (oldTeam && oldTeam.leaderGuestId === guestId) {
    // null removes the value; readers treat a missing leaderGuestId as "no leader".
    updates[`teams/${guest.teamId}/leaderGuestId`] = null;
  }
  await db.update(base, updates);
}

/** Makes a guest the leader of a team that has no leader yet. */
export async function setLeader(db: Db, teamId: string, guestId: string): Promise<void> {
  const base = `events/${EVENT_ID}`;
  const guest = await db.get<Guest>(`${base}/guests/${guestId}`);
  if (!guest) throw new Error(`Guest ${guestId} not found`);
  if (guest.teamId !== teamId) throw new Error(`Guest ${guestId} is not on team ${teamId}`);
  const guests = await readGuests(db, EVENT_ID);
  const updates: Record<string, unknown> = {
    [`teams/${teamId}/leaderGuestId`]: guestId,
    [`guests/${guestId}/isLeader`]: true,
  };
  for (const [id, g] of Object.entries(guests)) {
    if (id !== guestId && g.teamId === teamId && g.isLeader) updates[`guests/${id}/isLeader`] = false;
  }
  await db.update(base, updates);
}

/**
 * Swaps the leader of a team to another member. Only one leader per team:
 * `leaderGuestId` and the guests' `isLeader` flags change together.
 */
export async function swapLeader(db: Db, teamId: string, newGuestId: string): Promise<void> {
  const base = `events/${EVENT_ID}`;
  const newGuest = await db.get<Guest>(`${base}/guests/${newGuestId}`);
  if (!newGuest) throw new Error(`Guest ${newGuestId} not found`);
  if (newGuest.teamId !== teamId) throw new Error(`Guest ${newGuestId} is not on team ${teamId}`);
  const [team, guests] = await Promise.all([
    db.get<Team>(`${base}/teams/${teamId}`),
    readGuests(db, EVENT_ID),
  ]);
  const updates: Record<string, unknown> = {
    [`teams/${teamId}/leaderGuestId`]: newGuestId,
    [`guests/${newGuestId}/isLeader`]: true,
  };
  if (team?.leaderGuestId && team.leaderGuestId !== newGuestId && guests[team.leaderGuestId]) {
    updates[`guests/${team.leaderGuestId}/isLeader`] = false;
  }
  // Clear any other stale leader flags on this team so exactly one leader remains.
  for (const [id, g] of Object.entries(guests)) {
    if (id !== newGuestId && g.teamId === teamId && g.isLeader) updates[`guests/${id}/isLeader`] = false;
  }
  await db.update(base, updates);
}
