import type { Db } from '../db/types';
import { EVENT_ID } from '../db/event';
import { earlyArrivalPointsFor, readEarlyArrival } from './bonusPoints';
import type { LeaderPhone } from './leadership';
import { effectiveLeaderId } from './leadership';
import type { Guest, ScoreEntry, Team, TeamColor, TeamLeadership } from './types';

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
  /** Set when adding this guest filled the team and awarded early arrival points. */
  earlyArrival?: EarlyArrivalAward;
}

/** Result of {@link moveGuest}. */
export interface MoveGuestResult {
  /** Set when moving this guest filled the destination team and awarded early arrival points. */
  earlyArrival?: EarlyArrivalAward;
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
 * The next permanent team number across all colors. Pass retired teams too, so
 * a number is never used again. Teams from before team numbers existed count
 * as one number each.
 */
export function nextTeamNumber(everUsed: readonly Team[]): number {
  return everUsed.reduce((max, t) => Math.max(max, Number(t.teamNumber) || 0), everUsed.length) + 1;
}

/** The display name of a new team: "Blue-7". */
export function teamNameFor(teamNumber: number, colorName: string): string {
  return `${colorName}-${teamNumber}`;
}

/** Old saved team names look like "Team" + number + color: the number, then the color name. */
const OLD_TEAM_NAME = /^Team (\d+) (\S.*)$/;

/**
 * The short name shown for a team (#200): "Blue-7".
 * A team saved earlier in the old form ("Team", number, color) shows as "Blue-7" (color name from the saved
 * name, number from teamNumber), without changing the saved data.
 * Any other name (for example "Blue-2", or a name staff typed) stays as it is.
 */
export function displayTeamName(team: Pick<Team, 'name' | 'teamNumber'> | null | undefined): string {
  const name = team?.name ?? '';
  const m = OLD_TEAM_NAME.exec(name.trim());
  if (!m) return name;
  const number = typeof team?.teamNumber === 'number' && team.teamNumber > 0 ? team.teamNumber : Number(m[1]);
  return `${m[2].trim()}-${number}`;
}

/** Text a search can match for a team: the saved name, the short name, and the team number. */
export function teamSearchTexts(team: Pick<Team, 'name' | 'teamNumber'> | null | undefined): string[] {
  if (!team) return [];
  const out = [team.name ?? '', displayTeamName(team)];
  if (typeof team.teamNumber === 'number' && team.teamNumber > 0) out.push(String(team.teamNumber));
  return out;
}

/** Search key: lower case, without spaces or hyphens, so "Red-1", "red 1" and "red1" match. */
export function teamSearchKey(text: string): string {
  return text.toLowerCase().replace(/[\s\-\u2010-\u2015]+/g, '');
}

/** True when the query matches the team's short name, saved name, number or nickname. */
export function teamMatchesSearch(
  team: Pick<Team, 'name' | 'teamNumber'> | null | undefined,
  query: string,
  nickname?: string | null,
): boolean {
  const q = teamSearchKey(query);
  if (!q) return true;
  if (teamSearchTexts(team).some((t) => teamSearchKey(t).includes(q))) return true;
  return Boolean(nickname && nickname.toLowerCase().includes(query.trim().toLowerCase()));
}

/** Sorts team names with numbers in number order (2 before 10). */
export function compareTeamNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

/** Sorts teams by their permanent number. Teams without a number come first, by creation time. */
export function compareTeams(a: Team, b: Team): number {
  return (
    (a.teamNumber ?? 0) - (b.teamNumber ?? 0) ||
    (a.createdAt ?? 0) - (b.createdAt ?? 0) ||
    compareTeamNames(a.name ?? '', b.name ?? '')
  );
}

/**
 * Highest number ever used by a team of this color, plus one.
 * A team counts for the color when its stored color is the color id (or name),
 * or when its name is "<color>" / "<color>-<n>" (covers seeded or renamed data).
 */
function nextColorNumber(colorName: string, existingTeams: readonly Team[], colorId: string | null): number {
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
 * devices creating a team at the same moment get distinct numbers and names. Generates a unique 6-character `code` from
 * ABCDEFGHJKLMNPQRSTUVWXYZ23456789.
 * @param db the database
 * @param color the team color
 * @param eventId the active event id
 */
export async function createTeam(db: Db, color: TeamColor, eventId: string): Promise<CreatedTeam> {
  let teamId = newKey('team-');
  let created: Team | null = null;
  // Retired teams are read just before the transaction on /teams, so a retired
  // team's number, code and id are never used again.
  const removedTeams = (await db.get<TeamMap>(`events/${eventId}/removedTeams`)) ?? {};
  const removed = Object.values(removedTeams).filter((t) => t != null);
  const result = await db.runTransaction<TeamMap>(`events/${eventId}/teams`, (current) => {
    const teams: TeamMap = { ...(current ?? {}) };
    const everUsed: Team[] = [...Object.values(teams), ...removed];
    const number = nextColorNumber(color.name, everUsed, color.id);
    const teamNumber = nextTeamNumber(everUsed);
    const usedCodes = new Set(everUsed.map((t) => t.code));
    let code = generateTeamCode();
    for (let tries = 0; usedCodes.has(code) && tries < 1000; tries++) code = generateTeamCode();
    while (teamId in teams || teamId in removedTeams) teamId = newKey('team-');
    const team: Team = {
      color: color.id,
      number,
      teamNumber,
      name: teamNameFor(teamNumber, color.name),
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
export async function addGuest(db: Db, fullName: string, teamId: string, eventId: string = EVENT_ID): Promise<AddedGuest> {
  const name = fullName.trim();
  const guests = await readGuests(db, eventId);
  const key = normalizeName(name);
  const possibleDuplicate = Object.values(guests).some((g) => g != null && normalizeName(g.fullName ?? '') === key);
  const guest: Guest = { fullName: name, teamId, isLeader: false, checkedInAt: Date.now() };
  const guestId = newKey('guest-');
  // Write first, then check again: if the team is being retired at the same
  // moment, either this check sees the team gone, or the retire's second check
  // sees this guest. At worst both are refused, never a guest on a missing team.
  await db.set(`events/${eventId}/guests/${guestId}`, guest);
  if ((await db.get<Team>(`events/${eventId}/teams/${teamId}`)) == null) {
    await db.set(`events/${eventId}/guests/${guestId}`, null);
    throw new Error(TEAM_GONE_MESSAGE);
  }
  const earlyArrival = await tryAwardEarlyArrival(db, teamId, eventId);
  return earlyArrival ? { guestId, possibleDuplicate, earlyArrival } : { guestId, possibleDuplicate };
}

/** Moves a guest to another team (and clears their leader flag if they led the old team). */
export async function moveGuest(
  db: Db,
  guestId: string,
  toTeamId: string,
  eventId: string = EVENT_ID,
): Promise<MoveGuestResult> {
  const base = eventBase(eventId);
  const guest = await db.get<Guest>(`${base}/guests/${guestId}`);
  if (!guest) throw new Error(`Guest ${guestId} not found`);
  if (guest.teamId === toTeamId) return {};
  if ((await db.get<Team>(`${base}/teams/${toTeamId}`)) == null) throw new Error(TEAM_GONE_MESSAGE);
  const updates: Record<string, unknown> = {
    [`guests/${guestId}/teamId`]: toTeamId,
    [`guests/${guestId}/isLeader`]: false,
  };
  const [oldTeam, oldLeadership] = guest.teamId
    ? await Promise.all([
        db.get<Team>(`${base}/teams/${guest.teamId}`),
        db.get<TeamLeadership>(`${base}/leadership/${guest.teamId}`),
      ])
    : [null, null];
  const clearedOldLeader = Boolean(oldTeam && oldTeam.leaderGuestId === guestId);
  if (clearedOldLeader) {
    // null removes the value; readers treat a missing leaderGuestId as "no leader".
    updates[`teams/${guest.teamId}/leaderGuestId`] = null;
  }
  if (oldLeadership?.transfer?.toGuestId === guestId) {
    updates[`leadership/${guest.teamId}/transfer`] = null;
  }
  await db.update(base, updates);
  // Write first, then check again (see addGuest).
  if ((await db.get<Team>(`${base}/teams/${toTeamId}`)) == null) {
    const undo: Record<string, unknown> = {
      [`guests/${guestId}/teamId`]: guest.teamId ?? '',
      [`guests/${guestId}/isLeader`]: Boolean(guest.isLeader),
    };
    if (clearedOldLeader && (await db.get<Team>(`${base}/teams/${guest.teamId}`)) != null) {
      const oldNow = await db.get<Team>(`${base}/teams/${guest.teamId}`);
      if (!oldNow?.leaderGuestId) undo[`teams/${guest.teamId}/leaderGuestId`] = guestId;
    }
    await db.update(base, undo);
    throw new Error(TEAM_GONE_MESSAGE);
  }
  const earlyArrival = await tryAwardEarlyArrival(db, toTeamId, eventId);
  return earlyArrival ? { earlyArrival } : {};
}

async function markLeaderChange(
  db: Db,
  teamId: string,
  newGuestId: string,
  guests: Record<string, Guest>,
  updates: Record<string, unknown>,
): Promise<void> {
  const base = `events/${EVENT_ID}`;
  try {
    const record = await db.get<LeaderPhone>(`${base}/leaderPhones/${teamId}`);
    if (!record) return;
    const [team, leadership] = await Promise.all([
      db.get<Team>(`${base}/teams/${teamId}`),
      db.get<TeamLeadership>(`${base}/leadership/${teamId}`),
    ]);
    if (effectiveLeaderId(team, leadership, guests, teamId) === newGuestId) {
      // The same guest stays the leader: keep the phone.
      return;
    }
    updates[`presence/${teamId}`] = null;
    // No phone is the leader phone until a phone scans or types the new leader's name.
    // Writing a phone id that no phone has keeps the old phone signed out, also if the leader changes back.
    updates[`leaderPhones/${teamId}`] = {
      phone: 'none',
      guestId: newGuestId,
      at: Math.max(Math.round(db.now()), record.at + 1),
    } satisfies LeaderPhone;
  } catch {
    // Keep the check-in change possible.
  }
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
    [`leadership/${teamId}`]: null,
  };
  for (const [id, g] of Object.entries(guests)) {
    if (id !== guestId && g.teamId === teamId && g.isLeader) updates[`guests/${id}/isLeader`] = false;
  }
  // #263: check-in shows the connection of the current leader phone only.
  await markLeaderChange(db, teamId, guestId, guests, updates);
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
    [`leadership/${teamId}`]: null,
  };
  if (team?.leaderGuestId && team.leaderGuestId !== newGuestId && guests[team.leaderGuestId]) {
    updates[`guests/${team.leaderGuestId}/isLeader`] = false;
  }
  // Clear any other stale leader flags on this team so exactly one leader remains.
  for (const [id, g] of Object.entries(guests)) {
    if (id !== newGuestId && g.teamId === teamId && g.isLeader) updates[`guests/${id}/isLeader`] = false;
  }
  await markLeaderChange(db, teamId, newGuestId, guests, updates);
  await db.update(base, updates);
}

/** Error shown when a guest would be placed on a team that was retired or no longer exists. */
export const TEAM_GONE_MESSAGE = 'That team was retired or no longer exists. Choose another team.';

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
  const [team, leadership] = guest.teamId
    ? await Promise.all([
        db.get<Team>(base + '/teams/' + guest.teamId),
        db.get<TeamLeadership>(base + '/leadership/' + guest.teamId),
      ])
    : [null, null];
  const wasLeader = Boolean(
    guest.isLeader ||
      (team && team.leaderGuestId === guestId) ||
      leadership?.current?.guestId === guestId,
  );
  const removed: RemovedGuest = { ...guest, isLeader: wasLeader, removedAt: now, wasLeaderOf: wasLeader ? guest.teamId : null };
  const updates: Record<string, unknown> = {
    ['removedGuests/' + guestId]: removed,
    ['guests/' + guestId]: null,
  };
  if (wasLeader && team && team.leaderGuestId === guestId) updates['teams/' + guest.teamId + '/leaderGuestId'] = null;
  if (leadership?.transfer?.toGuestId === guestId) updates['leadership/' + guest.teamId + '/transfer'] = null;
  await db.update(base, updates);
  return { guest, wasLeader, teamId: guest.teamId };
}

/** Result of {@link restoreGuest}. */
export interface RestoreGuestResult {
  /** False when there is no such removed guest. */
  restored: boolean;
  /** True when the guest was the leader of their team when they were removed. */
  wasLeader: boolean;
  /** Team the guest is on after the restore, or '' when they have no team (team retired). */
  teamId: string;
  /** Set when restoring this guest filled the team and awarded early arrival points. */
  earlyArrival?: EarlyArrivalAward;
}

/**
 * Puts a removed guest back as a normal member, never as leader (architect
 * decision for ticket #46): writes only guests/{guestId} (with isLeader: false)
 * and removedGuests/{guestId}: null, and never writes under teams/, so it cannot
 * recreate a retired team. After the write, the team is read again; if it is
 * gone, the guest is kept without a team. Staff can choose the leader again
 * with the leader button on the guest's row.
 */
export async function restoreGuest(db: Db, guestId: string, eventId: string = EVENT_ID): Promise<RestoreGuestResult> {
  const base = eventBase(eventId);
  const removed = await db.get<RemovedGuest>(base + '/removedGuests/' + guestId);
  if (!removed) return { restored: false, wasLeader: false, teamId: '' };
  const { removedAt: _removedAt, wasLeaderOf, ...guest } = removed;
  void _removedAt;
  const wasLeader = wasLeaderOf != null && wasLeaderOf === removed.teamId;
  const teamId = removed.teamId || '';
  await db.update(base, {
    ['guests/' + guestId]: { ...guest, teamId, isLeader: false },
    ['removedGuests/' + guestId]: null,
  });
  // Write first, then check again (see addGuest): if the team was retired while
  // the guest was being put back, keep the guest without a team.
  if (teamId && (await db.get<Team>(base + '/teams/' + teamId)) == null) {
    await db.update(base, { ['guests/' + guestId + '/teamId']: '' });
    return { restored: true, wasLeader, teamId: '' };
  }
  const earlyArrival = teamId ? await tryAwardEarlyArrival(db, teamId, eventId) : null;
  return earlyArrival ? { restored: true, wasLeader, teamId, earlyArrival } : { restored: true, wasLeader, teamId };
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
  const team = await db.get<Team>(base + '/teams/' + teamId);
  if (!team) throw new Error('Team ' + teamId + ' not found');
  const guests = (await db.get<GuestMap>(base + '/guests')) ?? {};
  const scoreLog = await db.get<Record<string, { teamId?: string }>>(base + '/scoreLog');
  const blocked = retireBlockedReason(teamId, guests, scoreLog);
  if (blocked) throw new Error(blocked);
  const removed: RemovedTeam = { ...team, removedAt: now };
  await db.update(base, {
    ['teams/' + teamId]: null,
    ['removedTeams/' + teamId]: removed,
  });
  // Write first, then check again (see addGuest): a guest added, moved or put
  // back onto the team at the same moment is seen here, and the team is put back.
  const guestsAfter = (await db.get<GuestMap>(base + '/guests')) ?? {};
  if (Object.values(guestsAfter).some((g) => g != null && g.teamId === teamId)) {
    await db.update(base, {
      ['teams/' + teamId]: team,
      ['removedTeams/' + teamId]: null,
    });
    throw new Error('This team still has members.');
  }
}

// ---- Sealed verse packets (T55, #129) ----

/** How many sealed packets there are when the setting was never saved. */
export const DEFAULT_PACKET_COUNT = 30;

export const PACKET_LOCKED_MESSAGE = "Game 1 has started, so packets can't change any more.";

/** Reads the number of packets from settings. */
export function readPacketCount(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? raw : DEFAULT_PACKET_COUNT;
}

/** Why this packet number can't be given to the team, or null when it can. */
export function packetProblem(
  packet: number,
  teamId: string | null,
  teams: Record<string, Team> | null | undefined,
  packetCount: number,
): string | null {
  if (!Number.isInteger(packet) || packet < 1 || packet > packetCount) {
    return `Enter a packet number from 1 to ${packetCount}.`;
  }
  const holder = Object.entries(teams ?? {}).find(([id, t]) => t != null && id !== teamId && t.packetNumber === packet);
  return holder ? `Packet ${packet} is already with ${displayTeamName(holder[1])}.` : null;
}

/**
 * Saves the number of the packet the team's leader drew, or null to clear it.
 * Runs in a transaction on all teams, so two devices can never give the same
 * packet to two teams. The packet decides the team's verse, so it can't change once
 * the verse is locked and scored. Throws an error that staff can read when it is refused.
 */
export async function setPacketNumber(
  db: Db,
  teamId: string,
  packet: number | null,
  eventId: string = EVENT_ID,
): Promise<void> {
  const base = eventBase(eventId);
  if ((await db.get(base + '/games/verse/status')) === 'locked') throw new Error(PACKET_LOCKED_MESSAGE);
  const packetCount = readPacketCount(await db.get(base + '/settings/packetCount'));
  let problem: string | null = null;
  const result = await db.runTransaction<TeamMap>(base + '/teams', (teams) => {
    problem = null;
    // Firebase may call this first with nothing loaded. Returning null (not
    // undefined) makes it load the teams and call again.
    if (teams == null) return teams as unknown as TeamMap;
    if (teams[teamId] == null) problem = TEAM_GONE_MESSAGE;
    else if (packet !== null) problem = packetProblem(packet, teamId, teams, packetCount);
    if (problem) return undefined;
    return { ...teams, [teamId]: { ...teams[teamId], packetNumber: packet } };
  });
  if (problem) throw new Error(problem);
  if (!result.committed || result.value?.[teamId] == null) throw new Error(TEAM_GONE_MESSAGE);
}

// ---- Early arrival points (T56, #130) ----

/** Score log id prefix for automatic early arrival entries (`early-{teamId}`). */
export const EARLY_ARRIVAL_PREFIX = 'early-';
/** Score category id for early arrival entries. */
export const GATHERING_CATEGORY_ID = 'gathering';
/** Score activity id for early arrival entries. */
export const EARLY_ARRIVAL_ACTIVITY_ID = 'early-arrival';
/** Default team size when settings.teamSize is missing or invalid. */
export const DEFAULT_TEAM_SIZE = 10;
/** Reason recorded when a team with guests never filled up before Game 1 started. */
export const EARLY_ARRIVAL_NOT_FULL_REASON = 'Early arrival: not full when Game 1 started';

/** Fixed score log entry id for a team's early arrival points. */
export function earlyArrivalEntryId(teamId: string): string {
  return EARLY_ARRIVAL_PREFIX + teamId;
}

/** Database path storing the timestamp when early arrival closed (Game 1 started). */
export function earlyArrivalClosedPath(eventId: string = EVENT_ID): string {
  return eventBase(eventId) + '/earlyArrival/closedAt';
}

/** Database path of the time Game 1 first started for real, saved by the emoji start itself. */
export function gameOneStartedPath(eventId: string = EVENT_ID): string {
  return eventBase(eventId) + '/games/emoji/gameOneStartedAt';
}

/**
 * True once early arrival is closed: `closedAt` is saved, or Game 1 started for real
 * but saving `closedAt` failed. In the second case no more early arrival points are
 * given either, and the host page finishes the close later.
 */
export async function earlyArrivalIsClosed(db: Db, eventId: string = EVENT_ID): Promise<boolean> {
  const [closedAt, startedAt] = await Promise.all([
    db.get<number>(earlyArrivalClosedPath(eventId)),
    db.get<number>(gameOneStartedPath(eventId)),
  ]);
  return closedAt != null || startedAt != null;
}

/** Reads settings.teamSize, falling back to {@link DEFAULT_TEAM_SIZE}. */
export function readTeamSize(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_TEAM_SIZE;
}

/** Parses the place number from an early arrival score entry's reason, or null if not a full-team entry. */
export function parseEarlyArrivalPlace(reason: string | undefined): number | null {
  if (!reason) return null;
  const m = /place\s+(\d+)/i.exec(reason);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/** Details of an early arrival award written to the score log. */
export interface EarlyArrivalAward {
  teamId: string;
  entryId: string;
  place: number;
  points: number;
  at: number;
}

/** Short check-in notice when a team fills up, e.g. "Blue-7 is full: place 4, +5 points". */
export function formatTeamFullMessage(teamName: string, award: Pick<EarlyArrivalAward, 'place' | 'points'>): string {
  const unit = award.points === 1 ? 'point' : 'points';
  return `${teamName} is full: place ${award.place}, +${award.points} ${unit}`;
}

/** Result of {@link closeEarlyArrival}. */
export interface CloseEarlyArrivalResult {
  closed: boolean;
  alreadyClosed: boolean;
  awardedTeamIds: string[];
}

/** Database path of the early arrival close record (`closedAt`, the snapshot and `done`). */
export function earlyArrivalPath(eventId: string = EVENT_ID): string {
  return eventBase(eventId) + '/earlyArrival';
}

/**
 * What `closeEarlyArrival` saves when Game 1 starts.
 * - `closedAt`: when early arrival closed.
 * - `snapshot`: true when the lists below were saved together with `closedAt`.
 * - `withGuests`: teams that had at least one guest when it closed.
 * - `full`: teams that were full (team size reached) when it closed.
 * - `done`: true once every closing point is written. Saved last, so a failed
 *   write leaves it unset and the host page finishes the close later.
 */
export interface EarlyArrivalCloseRecord {
  closedAt?: number;
  snapshot?: boolean;
  withGuests?: Record<string, true>;
  full?: Record<string, true>;
  done?: boolean;
}

/** True when early arrival closed and all its closing points are written. */
export function earlyArrivalCloseDone(record: EarlyArrivalCloseRecord | null | undefined): boolean {
  return record != null && record.closedAt != null && record.done === true;
}

/**
 * Awards early arrival points once when a team reaches `settings.teamSize`.
 * Uses fixed score log entry id `early-{teamId}` in a transaction that counts
 * the places already given, so concurrent devices always assign distinct places
 * and never double-award (even after guests leave or an entry is undone).
 * Returns null if the team is not full, already has an entry, or early arrival closed.
 */
export async function awardEarlyArrivalIfFull(
  db: Db,
  teamId: string,
  eventId: string = EVENT_ID,
  now: number = db.now(),
): Promise<EarlyArrivalAward | null> {
  if (!teamId) return null;
  const base = eventBase(eventId);
  if (await earlyArrivalIsClosed(db, eventId)) return null;

  const [guests, rawTeamSize, rawEarly] = await Promise.all([
    readGuests(db, eventId),
    db.get<unknown>(base + '/settings/teamSize'),
    db.get<unknown>(base + '/settings/earlyArrival'),
  ]);
  const teamSize = readTeamSize(rawTeamSize);
  let memberCount = 0;
  for (const g of Object.values(guests)) {
    if (g != null && g.teamId === teamId) memberCount++;
  }
  if (memberCount < teamSize) return null;
  if (await earlyArrivalIsClosed(db, eventId)) return null;

  const earlySettings = readEarlyArrival(rawEarly);
  const entryId = earlyArrivalEntryId(teamId);
  let awarded: EarlyArrivalAward | null = null;

  const tx = await db.runTransaction<Record<string, ScoreEntry>>(base + '/scoreLog', (current) => {
    awarded = null;
    const log = current ?? {};
    if (log[entryId] != null) return undefined;
    let placesGiven = 0;
    for (const [id, entry] of Object.entries(log)) {
      if (!entry || !id.startsWith(EARLY_ARRIVAL_PREFIX)) continue;
      if (parseEarlyArrivalPlace(entry.reason) != null) placesGiven++;
    }
    const place = placesGiven + 1;
    const points = earlyArrivalPointsFor(place, earlySettings);
    const entry: ScoreEntry = {
      teamId,
      points,
      categoryId: GATHERING_CATEGORY_ID,
      activityId: EARLY_ARRIVAL_ACTIVITY_ID,
      reason: 'Early arrival: place ' + place,
      at: now,
      byRole: 'system',
      undone: false,
      undoOf: null,
    };
    awarded = { teamId, entryId, place, points, at: now };
    return { ...log, [entryId]: entry };
  });

  return tx.committed ? awarded : null;
}

async function tryAwardEarlyArrival(db: Db, teamId: string, eventId: string): Promise<EarlyArrivalAward | null> {
  try {
    return await awardEarlyArrivalIfFull(db, teamId, eventId);
  } catch {
    // If offline or the transaction cannot run right now, the guest is still saved;
    // reconnecting check-in will award any full team via awardEarlyArrivalForFullTeams.
    return null;
  }
}

/**
 * Checks all full teams that do not yet have an `early-{teamId}` entry and awards
 * early arrival points for them. Safe to call after a device reconnects from offline.
 */
export async function awardEarlyArrivalForFullTeams(
  db: Db,
  eventId: string = EVENT_ID,
  now: number = db.now(),
): Promise<EarlyArrivalAward[]> {
  const base = eventBase(eventId);
  if (await earlyArrivalIsClosed(db, eventId)) return [];
  const [teams, guests, scoreLog, rawTeamSize] = await Promise.all([
    (db.get<TeamMap>(base + '/teams').then((v) => v ?? {})),
    readGuests(db, eventId),
    db.get<Record<string, ScoreEntry>>(base + '/scoreLog'),
    db.get<unknown>(base + '/settings/teamSize'),
  ]);
  const teamSize = readTeamSize(rawTeamSize);
  const counts: Record<string, number> = {};
  for (const g of Object.values(guests)) {
    if (g != null && g.teamId) counts[g.teamId] = (counts[g.teamId] ?? 0) + 1;
  }
  const log = scoreLog ?? {};
  const candidates = Object.entries(teams)
    .filter(([id, t]) => t != null && (counts[id] ?? 0) >= teamSize && log[earlyArrivalEntryId(id)] == null)
    .map(([id, t]) => ({ ...t, id }))
    .sort(compareTeams);

  const awards: EarlyArrivalAward[] = [];
  for (const team of candidates) {
    const award = await awardEarlyArrivalIfFull(db, team.id, eventId, now);
    if (award) awards.push(award);
  }
  return awards;
}

/**
 * Closes early arrival when Game 1 (Emoji) starts for real (not practice).
 * Every team that had at least one guest when it closed and has no
 * `early-{teamId}` entry yet gets 1 point. A team that was full when it closed
 * but never got its entry (for example its guests were written straight into the
 * database) gets the points for the next place instead.
 * After this, no more early arrival points are given.
 *
 * The close time and the teams that had guests (and were full) at that moment are
 * saved together. The points are written after that, and `done` is saved last.
 * Safe to call more than once, also from two host devices at the same time: once
 * `done` is set it does nothing, and before that it finishes the close from the
 * saved lists, so a team whose first guest came after `closedAt` gets nothing.
 */
export async function closeEarlyArrival(
  db: Db,
  eventId: string = EVENT_ID,
  now: number = db.now(),
): Promise<CloseEarlyArrivalResult> {
  const base = eventBase(eventId);
  const path = earlyArrivalPath(eventId);
  let record = await db.get<EarlyArrivalCloseRecord>(path);
  if (earlyArrivalCloseDone(record)) {
    return { closed: true, alreadyClosed: true, awardedTeamIds: [] };
  }

  let firstClose = false;
  if (record == null || record.closedAt == null) {
    // Read the teams and guests before saving the close, so the lists match the close time.
    const [teams, guests, rawTeamSize] = await Promise.all([
      db.get<TeamMap>(base + '/teams').then((v) => v ?? {}),
      readGuests(db, eventId),
      db.get<unknown>(base + '/settings/teamSize'),
    ]);
    const teamSize = readTeamSize(rawTeamSize);
    // When this close happens after Game 1 started (the first close failed and this is
    // a retry), guests checked in after the start do not count.
    const startedAt = await db.get<number>(gameOneStartedPath(eventId));
    const late = typeof startedAt === 'number' && now > startedAt;
    const counts: Record<string, number> = {};
    for (const g of Object.values(guests)) {
      if (g == null || !g.teamId || teams[g.teamId] == null) continue;
      if (late && typeof g.checkedInAt === 'number' && g.checkedInAt > (startedAt as number)) continue;
      counts[g.teamId] = (counts[g.teamId] ?? 0) + 1;
    }
    const withGuests: Record<string, true> = {};
    const full: Record<string, true> = {};
    for (const [teamId, count] of Object.entries(counts)) {
      withGuests[teamId] = true;
      if (count >= teamSize) full[teamId] = true;
    }
    const closedTx = await db.runTransaction<EarlyArrivalCloseRecord>(path, (current) => {
      if (current != null && current.closedAt != null) return undefined;
      return { ...(current ?? {}), closedAt: now, snapshot: true, withGuests, full };
    });
    firstClose = closedTx.committed;
    record = (await db.get<EarlyArrivalCloseRecord>(path)) ?? closedTx.value;
    if (record == null || record.closedAt == null) throw new Error('Early arrival could not be closed.');
    if (earlyArrivalCloseDone(record)) {
      return { closed: true, alreadyClosed: true, awardedTeamIds: [] };
    }
  }

  const closedAt = record.closedAt as number;
  const startedAt = await db.get<number>(gameOneStartedPath(eventId));
  const [teams, guests, rawEarly] = await Promise.all([
    db.get<TeamMap>(base + '/teams').then((v) => v ?? {}),
    readGuests(db, eventId),
    db.get<unknown>(base + '/settings/earlyArrival'),
  ]);
  let withGuests: Set<string>;
  let full: Set<string>;
  if (record.snapshot === true) {
    withGuests = new Set(Object.keys(record.withGuests ?? {}));
    full = new Set(Object.keys(record.full ?? {}));
  } else {
    // Closed by an older version that saved only closedAt: use the guests checked in by then.
    withGuests = new Set();
    full = new Set();
    const cutoff = typeof startedAt === 'number' ? Math.min(startedAt, closedAt) : closedAt;
    for (const g of Object.values(guests)) {
      if (g != null && g.teamId && teams[g.teamId] != null && !(typeof g.checkedInAt === 'number' && g.checkedInAt > cutoff)) {
        withGuests.add(g.teamId);
      }
    }
  }
  const earlySettings = readEarlyArrival(rawEarly);
  const byTeamOrder = (a: string, b: string) =>
    teams[a] && teams[b] ? compareTeams(teams[a], teams[b]) : a.localeCompare(b);
  const fullOrdered = [...full].filter((id) => teams[id] != null).sort(byTeamOrder);
  const partialOrdered = [...withGuests].filter((id) => teams[id] != null && !full.has(id)).sort();

  let awarded: string[] = [];
  if (fullOrdered.length > 0 || partialOrdered.length > 0) {
    await db.runTransaction<Record<string, ScoreEntry>>(base + '/scoreLog', (current) => {
      awarded = [];
      const log = current ?? {};
      const next = { ...log };
      let placesGiven = 0;
      for (const [id, entry] of Object.entries(log)) {
        if (!entry || !id.startsWith(EARLY_ARRIVAL_PREFIX)) continue;
        if (parseEarlyArrivalPlace(entry.reason) != null) placesGiven++;
      }
      for (const teamId of fullOrdered) {
        const entryId = earlyArrivalEntryId(teamId);
        if (log[entryId] != null) continue;
        placesGiven++;
        next[entryId] = {
          teamId,
          points: earlyArrivalPointsFor(placesGiven, earlySettings),
          categoryId: GATHERING_CATEGORY_ID,
          activityId: EARLY_ARRIVAL_ACTIVITY_ID,
          reason: 'Early arrival: place ' + placesGiven,
          at: closedAt,
          byRole: 'system',
          undone: false,
          undoOf: null,
        };
        awarded.push(teamId);
      }
      for (const teamId of partialOrdered) {
        const entryId = earlyArrivalEntryId(teamId);
        if (log[entryId] != null) continue;
        next[entryId] = {
          teamId,
          points: 1,
          categoryId: GATHERING_CATEGORY_ID,
          activityId: EARLY_ARRIVAL_ACTIVITY_ID,
          reason: EARLY_ARRIVAL_NOT_FULL_REASON,
          at: closedAt,
          byRole: 'system',
          undone: false,
          undoOf: null,
        };
        awarded.push(teamId);
      }
      return awarded.length > 0 ? next : undefined;
    });
  }

  // Saved last: until this is written, the host page keeps finishing the close.
  await db.update(path, { done: true });

  return {
    closed: true,
    alreadyClosed: !firstClose,
    awardedTeamIds: awarded,
  };
}
