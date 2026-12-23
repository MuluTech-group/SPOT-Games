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
  await db.get(`events/${eventId}`); // warm the local cache before the transaction
  // Transaction on the whole event so the numbering also sees retired teams in
  // /removedTeams: a retired team's number is never used again.
  const result = await db.runTransaction<EventData>(`events/${eventId}`, (current) => {
    const event: EventData = { ...(current ?? {}) };
    const teams: TeamMap = { ...(event.teams ?? {}) };
    const everUsed: Team[] = [...Object.values(teams), ...Object.values(event.removedTeams ?? {}).filter((t) => t != null)];
    const number = nextTeamNumber(color.name, everUsed, color.id);
    const usedCodes = new Set(everUsed.map((t) => t.code));
    let code = generateTeamCode();
    for (let tries = 0; usedCodes.has(code) && tries < 1000; tries++) code = generateTeamCode();
    while (teamId in teams || (event.removedTeams != null && teamId in event.removedTeams)) teamId = newKey('team-');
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
    return { ...event, teams };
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
  const base = `events/${EVENT_ID}`;
  const name = fullName.trim();
  const guestId = newKey('guest-');
  const guest: Guest = { fullName: name, teamId, isLeader: false, checkedInAt: Date.now() };
  let possibleDuplicate = false;
  let missingTeam = false;
  await db.get(base); // warm the local cache before the transaction
  // One transaction on the whole event, shared with retireTeam and moveGuest, so a
  // guest can never be added to a team that is being retired at the same moment.
  const result = await db.runTransaction<EventData>(base, (current) => {
    missingTeam = false;
    possibleDuplicate = false;
    if (current == null) return current as unknown as EventData; // not loaded yet, or no event: let it retry / stay unchanged
    const teams = current.teams ?? {};
    if (!teams[teamId]) {
      missingTeam = true;
      return undefined;
    }
    const guests: GuestMap = { ...(current.guests ?? {}) };
    const key = normalizeName(name);
    possibleDuplicate = Object.values(guests).some((g) => g != null && normalizeName(g.fullName ?? '') === key);
    guests[guestId] = guest;
    return { ...current, guests };
  });
  if (missingTeam) throw new Error('That team was retired or no longer exists. Choose another team.');
  if (!result.committed || result.value?.guests?.[guestId] == null) throw new Error('Could not add guest');
  return { guestId, possibleDuplicate };
}

/** Moves a guest to another team (and clears their leader flag if they led the old team). */
export async function moveGuest(db: Db, guestId: string, toTeamId: string): Promise<void> {
  const base = `events/${EVENT_ID}`;
  let problem: string | null = null;
  await db.get(base); // warm the local cache before the transaction
  // Same shared event transaction as retireTeam and addGuest (see addGuest).
  const result = await db.runTransaction<EventData>(base, (current) => {
    problem = null;
    if (current == null) return current as unknown as EventData;
    const guest = current.guests?.[guestId];
    if (!guest) {
      problem = `Guest ${guestId} not found`;
      return undefined;
    }
    if (guest.teamId === toTeamId) return current;
    if (!current.teams?.[toTeamId]) {
      problem = 'That team was retired or no longer exists. Choose another team.';
      return undefined;
    }
    const guests: GuestMap = { ...current.guests, [guestId]: { ...guest, teamId: toTeamId, isLeader: false } };
    const next: EventData = { ...current, guests };
    const oldTeam = guest.teamId ? current.teams?.[guest.teamId] : undefined;
    if (oldTeam && oldTeam.leaderGuestId === guestId) {
      // null removes the value; readers treat a missing leaderGuestId as "no leader".
      next.teams = { ...current.teams, [guest.teamId]: { ...oldTeam, leaderGuestId: null } };
    }
    return next;
  });
  if (problem) throw new Error(problem);
  if (!result.committed) throw new Error('Could not move guest');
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

/**
 * The whole event record. retireTeam, addGuest, moveGuest and createTeam run
 * transactions on this shared root, so writes that touch /teams and /guests
 * together are atomic on both the in-memory db and Firebase Realtime Database.
 */
interface EventData {
  teams?: TeamMap;
  guests?: GuestMap;
  removedTeams?: Record<string, Team>;
  scoreLog?: Record<string, { teamId?: string }>;
  [key: string]: unknown;
}

// ---- Check-in corrections (T23, #46). Added functions only; existing signatures unchanged. ----

function eventBase(eventId: string | undefined): string {
  return 'events/' + (eventId ?? EVENT_ID);
}

/**
 * Renames a guest. Flags possibleDuplicate when another checked-in guest has
 * the same full name (ignoring case and extra spaces), like adding a guest.
 */
export async function renameGuest(
  db: Db,
  guestId: string,
  fullName: string,
  eventId: string = EVENT_ID,
): Promise<{ possibleDuplicate: boolean }> {
  const base = eventBase(eventId);
  const name = fullName.trim().replace(/\s+/g, ' ');
  if (!name) throw new Error('Enter a name.');
  const guest = await db.get<Guest>(base + '/guests/' + guestId);
  if (!guest) throw new Error('Guest ' + guestId + ' not found');
  const guests = (await db.get<Record<string, Guest>>(base + '/guests')) ?? {};
  const key = normalizeName(name);
  const possibleDuplicate = Object.entries(guests).some(
    ([id, g]) => id !== guestId && g != null && normalizeName(g.fullName ?? '') === key,
  );
  await db.update(base, { ['guests/' + guestId + '/fullName']: name });
  return { possibleDuplicate };
}

export interface RemovedGuest extends Guest {
  removedAt: number;
  /** Team whose leaderGuestId pointed at this guest when removed, or null. */
  wasLeaderOf: string | null;
}

export interface RemoveGuestResult {
  guest: Guest;
  /** True when the guest was the team's leader, so the team now needs a new leader. */
  wasLeader: boolean;
  teamId: string;
}

/**
 * Removes a guest by moving the record to /events/{eventId}/removedGuests/{guestId}
 * in one multi-path update, so nothing is lost. If the guest led the team, the
 * team's leader is cleared.
 */
export async function removeGuest(
  db: Db,
  guestId: string,
  eventId: string = EVENT_ID,
  now: number = Date.now(),
): Promise<RemoveGuestResult> {
  const base = eventBase(eventId);
  const guest = await db.get<Guest>(base + '/guests/' + guestId);
  if (!guest) throw new Error('Guest ' + guestId + ' not found');
  const team = guest.teamId ? await db.get<Team>(base + '/teams/' + guest.teamId) : null;
  const wasLeader = Boolean(guest.isLeader || (team && team.leaderGuestId === guestId));
  const removed: RemovedGuest = { ...guest, isLeader: wasLeader, removedAt: now, wasLeaderOf: wasLeader ? guest.teamId : null };
  const updates: Record<string, unknown> = {
    ['removedGuests/' + guestId]: removed,
    ['guests/' + guestId]: null,
  };
  if (wasLeader && team) updates['teams/' + guest.teamId + '/leaderGuestId'] = null;
  await db.update(base, updates);
  return { guest, wasLeader, teamId: guest.teamId };
}

/**
 * Puts a removed guest back on their team in one multi-path update. If the guest
 * was the leader and the team still has no leader, they become the leader again.
 * Returns false when there is no such removed guest.
 */
export async function restoreGuest(db: Db, guestId: string, eventId: string = EVENT_ID): Promise<boolean> {
  const base = eventBase(eventId);
  const removed = await db.get<RemovedGuest>(base + '/removedGuests/' + guestId);
  if (!removed) return false;
  const team = removed.teamId ? await db.get<Team>(base + '/teams/' + removed.teamId) : null;
  const { removedAt: _removedAt, wasLeaderOf, ...guest } = removed;
  void _removedAt;
  const updates: Record<string, unknown> = {
    ['removedGuests/' + guestId]: null,
  };
  if (team) {
    const leaderAgain = wasLeaderOf === removed.teamId && !team.leaderGuestId;
    updates['guests/' + guestId] = { ...guest, isLeader: leaderAgain };
    if (leaderAgain) updates['teams/' + removed.teamId + '/leaderGuestId'] = guestId;
  } else {
    // The team was retired meanwhile: keep the guest, without a team.
    updates['guests/' + guestId] = { ...guest, teamId: '', isLeader: false };
  }
  await db.update(base, updates);
  return true;
}

export interface RemovedTeam extends Team {
  removedAt: number;
}

/** Why a team cannot be retired, or null when it can. */
export function retireBlockedReason(
  teamId: string,
  guests: GuestMap,
  scoreLog: Record<string, { teamId?: string }> | null | undefined,
): string | null {
  const members = Object.values(guests ?? {}).filter((g) => g != null && g.teamId === teamId).length;
  if (members > 0) return 'This team still has members.';
  const scores = Object.values(scoreLog ?? {}).filter((e) => e != null && e.teamId === teamId).length;
  if (scores > 0) return 'This team has score entries.';
  return null;
}

/**
 * Retires an empty team (no members and no score entries) by moving it to
 * /events/{eventId}/removedTeams/{teamId} in one multi-path update.
 */
export async function retireTeam(
  db: Db,
  teamId: string,
  eventId: string = EVENT_ID,
  now: number = Date.now(),
): Promise<void> {
  const base = eventBase(eventId);
  let problem: string | null = null;
  await db.get(base); // warm the local cache before the transaction
  // Checks and moves the team in ONE transaction on the whole event, the same
  // root that addGuest and moveGuest write, so a guest added or moved onto the
  // team at the same moment is either seen here (retire refused) or refused
  // because the team is already retired.
  const result = await db.runTransaction<EventData>(base, (current) => {
    problem = null;
    if (current == null) return current as unknown as EventData;
    const team = current.teams?.[teamId];
    if (!team) {
      problem = 'Team ' + teamId + ' not found';
      return undefined;
    }
    const blocked = retireBlockedReason(teamId, current.guests ?? {}, current.scoreLog);
    if (blocked) {
      problem = blocked;
      return undefined;
    }
    const removed: RemovedTeam = { ...team, removedAt: now };
    const teams: TeamMap = { ...current.teams };
    delete teams[teamId];
    return {
      ...current,
      teams,
      removedTeams: { ...(current.removedTeams ?? {}), [teamId]: removed },
    };
  });
  if (problem) throw new Error(problem);
  if (!result.committed || result.value?.teams?.[teamId] != null) throw new Error('Could not retire team');
}
