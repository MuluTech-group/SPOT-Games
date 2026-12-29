import { USE_EMULATOR } from '../db/emulator';
import { EVENT_ID, eventPath } from '../db/event';
import type { Db } from '../db/types';
import {
  claimLeaderPhone,
  getPhoneId,
  isRefused,
  readPhoneNote,
  writePhoneNote,
} from './leaderPhone';
import {
  effectiveLeaderId,
  isLeaderPhone,
  joinedStorageKey,
  leaderNamesMatch,
  leaderPhonePath,
  leadershipPath,
  passedAtStorageKey,
  type LeaderPhone,
  type LeadershipMap,
} from './leadership';
import type { Guest, Team } from './types';

/** The page where a leader who lost the team page signs in with the full name (#264). */
export const JOIN_PATH = '/join';
/** The address in the general QR code: the site it is open on. */
export function joinLink(origin = window.location.origin): string {
  // In an emulator build the link carries the test event, like the team link.
  return origin + JOIN_PATH + (USE_EMULATOR ? '?event=' + encodeURIComponent(EVENT_ID) : '');
}

export const JOIN_QR_TEXT = 'Team leaders: lost your page? Scan here';

export const JOIN_NOT_A_LEADER =
  'Only team leaders sign in here. Are you a leader? Check the spelling, or go to the check-in desk.';
export const JOIN_SAME_NAME = 'Please go to the check-in desk.';

/** Wrong names before this phone has to wait, and how long. */
export const JOIN_MAX_WRONG = 5;
export const JOIN_WAIT_MS = 30_000;

type TeamMap = Record<string, Team>;
type GuestMap = Record<string, Guest>;

export interface JoinData {
  teams: TeamMap | null;
  guests: GuestMap | null;
  leadership: LeadershipMap;
}

export interface JoinMatch {
  teamId: string;
  code: string;
  guestId: string;
}

/** The teams whose current leader has this full name. The same name check as "Pass leadership". */
export function teamsLedBy(typed: string, { teams, guests, leadership }: JoinData): JoinMatch[] {
  return Object.entries(teams ?? {}).flatMap(([teamId, team]) => {
    const guestId = effectiveLeaderId(team, leadership?.[teamId], guests, teamId);
    const leader = guestId ? guests?.[guestId] : null;
    if (!guestId || !leader || !team.code || !leaderNamesMatch(typed, leader.fullName ?? '')) return [];
    return [{ teamId, code: team.code, guestId }];
  });
}

export type JoinResult = { ok: true; code: string } | { ok: false; error: string };

/** Reads the teams once, and makes this phone the leader phone of the team that this leader has. */
export async function joinByName(db: Db, eventId: string, typed: string): Promise<JoinResult> {
  const [teams, guests, leadership] = await Promise.all([
    db.get<TeamMap>(eventPath('teams', eventId)),
    db.get<GuestMap>(eventPath('guests', eventId)),
    db.get<Exclude<LeadershipMap, undefined>>(leadershipPath(eventId)),
  ]);
  const matches = teamsLedBy(typed, { teams, guests, leadership });
  if (matches.length === 0) return { ok: false, error: JOIN_NOT_A_LEADER };
  // Old data can have two leaders with one name. Nobody gets in by guessing.
  if (matches.length > 1) return { ok: false, error: JOIN_SAME_NAME };
  const [{ teamId, code, guestId }] = matches;
  try {
    const claimed = await claimLeaderPhone(db, eventId, teamId, guestId, false);
    if (claimed.committed) writePhoneNote(eventId, teamId, { state: 'active', guestId });
  } catch (e) {
    // Before the new rules are published there is no leader phone, and the team page works without it.
    if (!isRefused(e)) throw e;
  }
  try {
    window.localStorage.setItem(joinedStorageKey(eventId, teamId), '1');
    window.localStorage.removeItem(passedAtStorageKey(eventId, teamId));
  } catch {
    // Without storage the team page decides with the record in the database.
  }
  return { ok: true, code };
}

/** The team code of the team that this phone already plays for, or null. */
export async function teamOfThisPhone(db: Db, eventId: string): Promise<string | null> {
  const prefix = joinedStorageKey(eventId, '');
  let teamIds: string[];
  try {
    teamIds = Object.keys(window.localStorage)
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length))
      .filter((teamId) => readPhoneNote(eventId, teamId)?.state === 'active');
  } catch {
    return null;
  }
  for (const teamId of teamIds) {
    const [record, team, leadership] = await Promise.all([
      db.get<LeaderPhone>(leaderPhonePath(eventId, teamId)),
      db.get<Team>(eventPath('teams/' + teamId, eventId)),
      db.get<NonNullable<LeadershipMap>[string]>(leadershipPath(eventId, teamId)),
    ]);
    if (!record || !team?.code) continue;
    const guest = await db.get<Guest>(eventPath('guests/' + record.guestId, eventId));
    const leaderId = effectiveLeaderId(team, leadership, { [record.guestId]: guest }, teamId);
    if (isLeaderPhone(record, getPhoneId(), leaderId)) return team.code;
  }
  return null;
}

const waitKey = (eventId: string) => 'spot-games:join-wait:' + eventId;

export interface JoinWait {
  /** Wrong names since the last wait. */
  wrong: number;
  /** Time of this phone's clock when it may try again, or 0. */
  until: number;
}

export function readJoinWait(eventId: string): JoinWait {
  try {
    const saved = JSON.parse(window.localStorage.getItem(waitKey(eventId)) ?? 'null') as Partial<JoinWait> | null;
    const wrong = Number(saved?.wrong) || 0;
    // A clock that was set back never makes the wait longer than it is.
    const until = Math.min(Number(saved?.until) || 0, Date.now() + JOIN_WAIT_MS);
    return { wrong, until };
  } catch {
    return { wrong: 0, until: 0 };
  }
}

export function writeJoinWait(eventId: string, wait: JoinWait): void {
  try {
    window.localStorage.setItem(waitKey(eventId), JSON.stringify(wait));
  } catch {
    // The page still counts until it is closed.
  }
}

/** Counts one more wrong name. */
export function afterWrongName(wait: JoinWait, now = Date.now()): JoinWait {
  const wrong = wait.wrong + 1;
  return wrong >= JOIN_MAX_WRONG ? { wrong: 0, until: now + JOIN_WAIT_MS } : { wrong, until: 0 };
}
