import type { Guest, LeadershipCurrent, LeadershipTransfer, Team, TeamLeadership } from './types';

/** How long a pending leadership pass stays valid (10 minutes). */
export const LEADERSHIP_TRANSFER_TTL_MS = 10 * 60 * 1000;

export type LeadershipMap = Record<string, TeamLeadership | null | undefined> | null | undefined;
export type GuestLookup = Record<string, Guest | null | undefined> | null | undefined;

/** Path to /events/{eventId}/leadership or /events/{eventId}/leadership/{teamId}. */
export function leadershipPath(eventId: string, teamId?: string): string {
  return 'events/' + eventId + '/leadership' + (teamId ? '/' + teamId : '');
}

/**
 * Returns the effective leader guest id for a team:
 * current.guestId if that guest is still on the team, otherwise team.leaderGuestId.
 */
export function effectiveLeaderId(
  team: (Pick<Team, 'leaderGuestId'> & { id?: string }) | null | undefined,
  leadership: TeamLeadership | null | undefined,
  guests: GuestLookup,
  teamId?: string,
): string | null {
  if (!team) return null;
  const resolvedTeamId = teamId ?? team.id;
  const currentId = leadership?.current?.guestId;
  if (typeof currentId === 'string' && currentId !== '') {
    const guest = guests?.[currentId];
    if (guest && (resolvedTeamId == null || guest.teamId === resolvedTeamId)) {
      return currentId;
    }
  }
  return team.leaderGuestId ?? null;
}

/** True when a transfer exists, is under 10 minutes old, and targets a guest still on this team. */
export function isPendingTransfer(
  transfer: LeadershipTransfer | null | undefined,
  guests: GuestLookup,
  teamId: string,
  now: number,
): transfer is LeadershipTransfer {
  if (!transfer || typeof transfer.toGuestId !== 'string' || !transfer.toGuestId) return false;
  if (typeof transfer.at !== 'number' || !Number.isFinite(transfer.at)) return false;
  if (now - transfer.at >= LEADERSHIP_TRANSFER_TTL_MS) return false;
  const target = guests?.[transfer.toGuestId];
  return Boolean(target && target.teamId === teamId);
}

/** True when the phone that passed at passedAt is still view-only (current.at matches that pass). */
export function isPassedViewOnly(
  current: LeadershipCurrent | null | undefined,
  passedAt: number | null | undefined,
): boolean {
  return (
    typeof passedAt === 'number' &&
    Number.isFinite(passedAt) &&
    typeof current?.at === 'number' &&
    current.at === passedAt
  );
}

function normalizeNameWith(name: string, punctuationReplacement: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, punctuationReplacement)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalizes a full name for comparison: lowercase, collapsed spaces, no accents or punctuation. */
export function normalizeLeaderName(name: string): string {
  return normalizeNameWith(name, ' ');
}

/**
 * Checks whether the typed name matches the chosen member's full name.
 * Ignores case, extra spaces, accents, and punctuation; refuses first-name-only or different names.
 */
export function leaderNamesMatch(typed: string, expected: string): boolean {
  const expectedKeys = nameKeys(expected);
  return nameKeys(typed).some((key) => expectedKeys.includes(key));
}

/**
 * Two full names are the same when they share a key: with punctuation read as a space
 * ("Anne-Marie" is "Anne Marie"), or left out ("O'Neil" is "ONeil"). Case, accents and extra
 * spaces never matter. A name without letters or digits has no keys.
 */
export function nameKeys(name: string): string[] {
  const spaced = normalizeLeaderName(name);
  return spaced ? ['spaced:' + spaced, 'joined:' + normalizeNameWith(name, '')] : [];
}

export const PASS_LEADERSHIP_LABEL = 'Pass leadership';
export const SCAN_QR_PROMPT = 'Ask the new leader to scan this';
export const NAME_FORM_PROMPT = 'Type your full name to become the team leader.';
export const NAME_MISMATCH_ERROR = 'That name does not match. Check with your team leader.';

export function joinedStorageKey(eventId: string, teamId: string): string {
  return 'spot-games:joined:' + eventId + ':' + teamId;
}

export function passedAtStorageKey(eventId: string, teamId: string): string {
  return 'spot-games:passed-at:' + eventId + ':' + teamId;
}
