import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { addGuest, createTeam, setLeader, setPacketNumber } from '../../lib/domain/teams';
import { DEFAULT_TEAM_COLORS } from '../../lib/domain/seed';
import type { Guest, Settings, Team, TeamColor } from '../../lib/domain/types';
import { isRehearsalAllowed, type RehearsalEnv } from './rehearsalGuard';

export const MIN_PRETEND_TEAMS = 1;
export const MAX_PRETEND_TEAMS = 30;
/** Made-up members per pretend team, the leader included. */
export const MEMBERS_PER_TEAM = 10;

/**
 * Every pretend guest name starts with this. "Test Team" is not used by the
 * demo seed ("Test Guest N"), so demo teams are never mistaken for pretend teams.
 */
export const PRETEND_NAME_PREFIX = 'Test Team';

export type TeamMap = Record<string, Team> | null | undefined;
export type GuestMap = Record<string, Guest> | null | undefined;

/** Leader name of pretend team number n (1 based), e.g. "Test Team 3 Leader". */
export function pretendLeaderName(n: number): string {
  return PRETEND_NAME_PREFIX + ' ' + n + ' Leader';
}

/** Member name of pretend team number n, member m (2..10). */
export function pretendMemberName(n: number, m: number): string {
  return PRETEND_NAME_PREFIX + ' ' + n + ' Member ' + m;
}

export function isPretendName(name: unknown): boolean {
  return typeof name === 'string' && name.trim().startsWith(PRETEND_NAME_PREFIX + ' ');
}

/**
 * Ids of the pretend teams: teams whose leader (or, without a leader, any
 * member) has a name starting with "Test Team ". Read from the database, so
 * teams added earlier are still found after a reload.
 */
export function findPretendTeamIds(teams: TeamMap, guests: GuestMap): string[] {
  const teamMap = teams ?? {};
  const guestMap = guests ?? {};
  return Object.keys(teamMap)
    .filter((teamId) => {
      const leaderId = teamMap[teamId]?.leaderGuestId;
      if (leaderId && guestMap[leaderId]) return isPretendName(guestMap[leaderId].fullName);
      return Object.values(guestMap).some((g) => g && g.teamId === teamId && isPretendName(g.fullName));
    })
    .sort((a, b) => (teamMap[a].createdAt ?? 0) - (teamMap[b].createdAt ?? 0) || a.localeCompare(b));
}

/** Highest pretend team number already used, so new pretend teams get new numbers. */
export function highestPretendNumber(guests: GuestMap): number {
  let max = 0;
  for (const g of Object.values(guests ?? {})) {
    const m = /^Test Team (\d+) /.exec(typeof g?.fullName === 'string' ? g.fullName.trim() : '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

export function clampTeamCount(value: unknown): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return MIN_PRETEND_TEAMS;
  return Math.max(MIN_PRETEND_TEAMS, Math.min(MAX_PRETEND_TEAMS, n));
}

/** Gives the team the lowest packet that is still free. Without a free packet it stays without one. */
async function giveFreePacket(db: Db, eventId: string, teamId: string): Promise<void> {
  const teams = Object.values((await db.get<Record<string, Team>>(eventPath('teams', eventId))) ?? {});
  const used = new Set(teams.map((t) => t?.packetNumber));
  let packet = 1;
  while (used.has(packet)) packet += 1;
  await setPacketNumber(db, teamId, packet, eventId).catch(() => undefined);
}

export interface AddPretendTeamsResult {
  ok: boolean;
  teamIds: string[];
  message: string;
}

export interface AddPretendTeamsOptions {
  env?: RehearsalEnv;
  membersPerTeam?: number;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Adds `count` (1 to 30) pretend teams through the normal domain functions:
 * createTeam, addGuest (about 10 made-up "Test Team ..." members), setLeader and setPacketNumber.
 * Refuses to write anything when rehearsal mode is not allowed.
 */
export async function addPretendTeams(
  db: Db,
  eventId: string,
  count: number,
  options: AddPretendTeamsOptions = {},
): Promise<AddPretendTeamsResult> {
  if (!isRehearsalAllowed(options.env)) {
    return { ok: false, teamIds: [], message: 'Not available' };
  }
  const total = clampTeamCount(count);
  const members = Math.max(1, options.membersPerTeam ?? MEMBERS_PER_TEAM);
  const settings = await db.get<Partial<Settings>>(eventPath('settings', eventId));
  const colors: TeamColor[] =
    Array.isArray(settings?.teamColors) && settings.teamColors.length > 0
      ? settings.teamColors
      : DEFAULT_TEAM_COLORS;
  let next = highestPretendNumber(await db.get<GuestMap>(eventPath('guests', eventId))) + 1;
  const teamIds: string[] = [];
  for (let i = 0; i < total; i++) {
    const n = next++;
    const color = colors[i % colors.length];
    const { teamId } = await createTeam(db, color, eventId);
    const leader = await addGuest(db, pretendLeaderName(n), teamId);
    // Members are independent writes; add them together to keep it fast.
    await Promise.all(
      Array.from({ length: members - 1 }, (_, k) => addGuest(db, pretendMemberName(n, k + 2), teamId)),
    );
    await setLeader(db, teamId, leader.guestId);
    await giveFreePacket(db, eventId, teamId);
    teamIds.push(teamId);
    options.onProgress?.(i + 1, total);
    // Let the page repaint between teams.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { ok: true, teamIds, message: 'Added ' + total + ' pretend team(s).' };
}
