import type { Db } from '../db/types';
import { EVENT_ID } from '../db/event';
import type { Team, TeamColor } from './types';
import { displayTeamName } from './teams';

/** /events/{eventId}/nicknames/{teamId} */
export interface NicknameRecord {
  text: string;
  /** Milliseconds since epoch (shared clock). */
  at: number;
}

export type NicknameMap = Record<string, NicknameRecord | null | undefined> | null | undefined;
export type NicknameBlockMap = Record<string, unknown> | null | undefined;

export const NICKNAME_MIN = 2;
export const NICKNAME_MAX = 20;

export const NICKNAME_TAKEN_MESSAGE = 'Team name is already taken. Please pick another name.';
export const NICKNAME_LOOKS_LIKE_TEAM_MESSAGE =
  'That nickname looks like a team name (such as "Blue", "Blue-2" or "Team 7"). Please pick another name.';
export const NICKNAME_LENGTH_MESSAGE = 'Use 2 to 20 characters for the nickname.';
export const NICKNAME_CHARS_MESSAGE =
  'Use letters, numbers, spaces, simple punctuation or emojis, on one line.';
export const NICKNAME_LOCKED_MESSAGE = "This team already has a nickname. It can't be changed.";
export const NICKNAME_BLOCKED_MESSAGE =
  "The host removed this team's nickname, so it can't set a new one until the host allows it.";
/** The question in the pop-up after Save. Nothing is saved before "Yes, save" (#262). */
export function nicknameConfirmMessage(text: string): string {
  return `Save "${text}" as your team name? You can't change it later.`;
}
export const NICKNAME_NOT_SAVED_MESSAGE = 'Not saved yet. Tap Save, then "Yes, save".';
export const NICKNAME_OFFLINE_MESSAGE =
  'This phone is offline, so the nickname is not saved. Connect to the internet and try again.';
export const NICKNAME_PENDING_MESSAGE =
  'The connection was lost. The nickname is not saved yet. Keep this page open: it saves when the phone is online again.';
export const NICKNAMES_OFF_MESSAGE =
  'The host has turned nicknames off for now, so a nickname does not show on any page.';
export const NICKNAME_SAVE_FAILED_MESSAGE = 'Could not save the nickname. Please try again.';

export const DEFAULT_COLOR_NAMES = ['Red', 'Yellow', 'Blue', 'Black', 'Green', 'White'];

/** Trims the ends and turns runs of spaces into one space. */
export function cleanNickname(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/** Number of characters a person sees (emoji with skin tones or joiners count as one). */
export function nicknameLength(text: string): number {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)).length;
  }
  return Array.from(text).length;
}

// Letters and marks of any language, numbers, spaces, simple punctuation and emoji parts.
const ALLOWED_CHARS =
  // eslint-disable-next-line no-misleading-character-class
  /^(?:[\p{L}\p{M}\p{N}\p{Zs}.,!?'"\u2018\u2019\u201C\u201D\-:;&()_+\u2010-\u2015\u00B7\p{Extended_Pictographic}\u200D\u20E3\u{E0020}-\u{E007F}])+$/u;

/** True when every character is allowed and the text is on one line. */
export function nicknameCharsOk(text: string): boolean {
  return ALLOWED_CHARS.test(text);
}

/**
 * The key used to compare nicknames: ignores upper and lower case, spaces and accents.
 * "Lions", "li ons" and "LÍONS" all become "lions".
 */
export function normalizeNickname(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/\s+/g, '')
    .toLowerCase()
    .normalize('NFC');
}

/**
 * Encodes a normalized name so it can be a Firebase Realtime Database key.
 * ".", "$", "#", "[", "]", "/", "%", control characters and other characters that
 * are awkward in keys or URLs become "~" plus the hex code point.
 */
export function encodeNicknameKey(normalized: string): string {
  let out = '';
  for (const ch of normalized) {
    const code = ch.codePointAt(0) ?? 0;
    const bad =
      ch === '.' || ch === '$' || ch === '#' || ch === '[' || ch === ']' || ch === '/' || ch === '~' || ch === '%' ||
      code < 0x20 || code === 0x7f || /\s/.test(ch);
    if (!bad) {
      out += ch;
      continue;
    }
    for (let i = 0; i < ch.length; i++) {
      out += '~' + ch.charCodeAt(i).toString(16).padStart(4, '0');
    }
  }
  return out;
}

/** Index key for a nickname. */
export function nicknameIndexKey(text: string): string {
  return encodeNicknameKey(normalizeNickname(text));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when the nickname looks like a team name: a color, "Blue-2", "Team 7", an old saved name ("Team" + number + color), or an existing team name. */
export function looksLikeTeamName(
  text: string,
  colors?: readonly Pick<TeamColor, 'name'>[] | null,
  teams?: Record<string, Pick<Team, 'name'>> | null,
): boolean {
  const n = normalizeNickname(text);
  if (!n) return false;
  if (/^team\d+/.test(n)) return true;
  const names = new Set<string>(DEFAULT_COLOR_NAMES.map(normalizeNickname));
  for (const c of colors ?? []) if (c && typeof c.name === 'string') names.add(normalizeNickname(c.name));
  for (const t of Object.values(teams ?? {})) if (t && typeof t.name === 'string') names.add(normalizeNickname(t.name));
  for (const color of names) {
    if (!color) continue;
    if (n === color) return true;
    if (new RegExp('^' + escapeRegExp(color) + '-?\\d+$').test(n)) return true;
  }
  return false;
}

export type NicknameCheck = { ok: true; text: string } | { ok: false; error: string };

/** Checks the text a leader typed. Does not check whether it is taken. */
export function checkNickname(
  raw: string,
  colors?: readonly Pick<TeamColor, 'name'>[] | null,
  teams?: Record<string, Pick<Team, 'name'>> | null,
): NicknameCheck {
  if (/[\r\n\u2028\u2029]/.test(raw.trim())) return { ok: false, error: NICKNAME_CHARS_MESSAGE };
  const text = cleanNickname(raw);
  const length = nicknameLength(text);
  if (length < NICKNAME_MIN || length > NICKNAME_MAX) return { ok: false, error: NICKNAME_LENGTH_MESSAGE };
  if (!nicknameCharsOk(text)) return { ok: false, error: NICKNAME_CHARS_MESSAGE };
  if (!normalizeNickname(text)) return { ok: false, error: NICKNAME_CHARS_MESSAGE };
  if (looksLikeTeamName(text, colors, teams)) return { ok: false, error: NICKNAME_LOOKS_LIKE_TEAM_MESSAGE };
  return { ok: true, text };
}

/** The saved nickname text of a team, or null. */
export function nicknameOf(nicknames: NicknameMap, teamId: string): string | null {
  const rec = nicknames?.[teamId];
  if (!rec || typeof rec !== 'object' || typeof rec.text !== 'string') return null;
  const text = rec.text.trim();
  return text ? text : null;
}

/** settings/nicknamesOn: on unless it is exactly false. */
export function nicknamesOn(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object') return true;
  return (settings as { nicknamesOn?: unknown }).nicknamesOn !== false;
}

export function isNicknameBlocked(blocks: NicknameBlockMap, teamId: string): boolean {
  return blocks?.[teamId] === true;
}

export interface TeamLabelParts {
  /** The label to show: the nickname ("Lions") when nicknames are on and one is set, otherwise "Blue-7". */
  base: string;
  /** The nickname shown, or null when there is none or nicknames are hidden. */
  nickname: string | null;
}

/**
 * What to show for a team on every page (guests and staff):
 * only the nickname, "Lions", or "Blue-7" when there is no nickname or nicknames are switched off.
 */
export function teamLabelParts(
  team: Pick<Team, 'name' | 'teamNumber'> | null | undefined,
  nickname: string | null | undefined,
  options: { on?: boolean } = {},
): TeamLabelParts {
  const base = displayTeamName(team);
  const nick = typeof nickname === 'string' ? nickname.trim() : '';
  if (!team || !nick || options.on === false) return { base, nickname: null };
  return { base: nick, nickname: nick };
}

/** Plain-text label for a team (see {@link teamLabelParts}). */
export function formatTeamLabel(
  team: Pick<Team, 'name' | 'teamNumber'> | null | undefined,
  nickname: string | null | undefined,
  options: { on?: boolean } = {},
): string {
  return teamLabelParts(team, nickname, options).base;
}

function isPermissionDenied(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  const message = e instanceof Error ? e.message : String(e);
  return code === 'PERMISSION_DENIED' || /permission[_ ]denied/i.test(message);
}

export class NicknameError extends Error {}

/**
 * Saves a team's nickname once. Writes the nickname and its index entry in one
 * atomic multi-path update, so two teams saving the same name at the same moment
 * cannot both get it (the rules refuse an index key that is already there).
 * Throws a {@link NicknameError} with a message the leader can read.
 */
export async function saveNickname(
  db: Db,
  teamId: string,
  raw: string,
  eventId: string = EVENT_ID,
): Promise<string> {
  const base = 'events/' + eventId;
  const [team, settings, teams] = await Promise.all([
    db.get<Team>(base + '/teams/' + teamId),
    db.get<{ teamColors?: TeamColor[] }>(base + '/settings'),
    db.get<Record<string, Team>>(base + '/teams'),
  ]);
  if (!team) throw new NicknameError('Team not found - ask check-in');
  const checked = checkNickname(raw, settings?.teamColors, teams);
  if (!checked.ok) throw new NicknameError(checked.error);
  const text = checked.text;
  const key = nicknameIndexKey(text);

  const [existing, blocked, index] = await Promise.all([
    db.get<NicknameRecord>(base + '/nicknames/' + teamId),
    db.get<unknown>(base + '/nicknameBlocks/' + teamId),
    db.get<Record<string, string>>(base + '/nicknameIndex'),
  ]);
  if (blocked === true) throw new NicknameError(NICKNAME_BLOCKED_MESSAGE);
  if (existing && typeof existing.text === 'string') throw new NicknameError(NICKNAME_LOCKED_MESSAGE);
  const holder = index?.[key];
  if (typeof holder === 'string' && holder !== teamId) throw new NicknameError(NICKNAME_TAKEN_MESSAGE);
  // Also compare with saved nicknames directly, in case an index entry is missing.
  const all = (await db.get<Record<string, NicknameRecord>>(base + '/nicknames')) ?? {};
  const wanted = normalizeNickname(text);
  for (const [id, rec] of Object.entries(all)) {
    if (id !== teamId && rec && typeof rec.text === 'string' && normalizeNickname(rec.text) === wanted) {
      throw new NicknameError(NICKNAME_TAKEN_MESSAGE);
    }
  }

  try {
    // Claim the index key first, in a transaction, so two teams saving the same
    // name at the same moment cannot both keep it even where rules are not enforced
    // (demo mode). On Firebase the multi-path update below is also refused by the
    // rules when the key is already claimed.
    const claim = await db.runTransaction<string>(base + '/nicknameIndex/' + key, (holder) => {
      // Firebase may call this first with nothing loaded. Returning null makes it load and call again.
      if (typeof holder === 'string' && holder !== teamId) return undefined;
      return teamId;
    });
    if (!claim.committed) throw new NicknameError(NICKNAME_TAKEN_MESSAGE);
    try {
      await db.update(base, {
        ['nicknames/' + teamId]: { text, at: db.now() },
        ['nicknameIndex/' + key]: teamId,
      });
    } catch (inner) {
      // Firebase refuses to rewrite an index key that is already there, even with
      // the same team. The claim above already stored it, so write the nickname alone.
      if (!isPermissionDenied(inner)) throw inner;
      const holder = await db.get<string>(base + '/nicknameIndex/' + key);
      if (holder !== teamId) throw inner;
      await db.set(base + '/nicknames/' + teamId, { text, at: db.now() });
    }
  } catch (e) {
    if (e instanceof NicknameError) throw e;
    if (isPermissionDenied(e)) {
      // Another team may have claimed the name a moment ago, or the host blocked this team.
      const [nowBlocked, nowExisting, nowHolder] = await Promise.all([
        db.get<unknown>(base + '/nicknameBlocks/' + teamId),
        db.get<NicknameRecord>(base + '/nicknames/' + teamId),
        db.get<string>(base + '/nicknameIndex/' + key),
      ]);
      if (nowBlocked === true) throw new NicknameError(NICKNAME_BLOCKED_MESSAGE);
      if (nowExisting && typeof nowExisting.text === 'string' && normalizeNickname(nowExisting.text) === wanted) {
        return nowExisting.text;
      }
      if (nowExisting && typeof nowExisting.text === 'string') throw new NicknameError(NICKNAME_LOCKED_MESSAGE);
      if (typeof nowHolder === 'string' && nowHolder !== teamId) throw new NicknameError(NICKNAME_TAKEN_MESSAGE);
    }
    throw new NicknameError(NICKNAME_SAVE_FAILED_MESSAGE);
  }
  return text;
}

/** Host: removes a team's nickname, frees the name, and stops the team from setting a new one. */
export async function removeNickname(db: Db, teamId: string, eventId: string = EVENT_ID): Promise<void> {
  const base = 'events/' + eventId;
  const [rec, index] = await Promise.all([
    db.get<NicknameRecord>(base + '/nicknames/' + teamId),
    db.get<Record<string, string>>(base + '/nicknameIndex'),
  ]);
  const updates: Record<string, unknown> = {
    ['nicknames/' + teamId]: null,
    ['nicknameBlocks/' + teamId]: true,
  };
  if (rec && typeof rec.text === 'string') updates['nicknameIndex/' + nicknameIndexKey(rec.text)] = null;
  for (const [key, holder] of Object.entries(index ?? {})) {
    if (holder === teamId) updates['nicknameIndex/' + key] = null;
  }
  await db.update(base, updates);
}

/** Host: lets a team whose nickname was removed set a new one. */
export async function allowNicknameAgain(db: Db, teamId: string, eventId: string = EVENT_ID): Promise<void> {
  await db.set('events/' + eventId + '/nicknameBlocks/' + teamId, null);
}

/** Host: shows or hides all nicknames on every page. */
export async function setNicknamesOn(db: Db, eventId: string, on: boolean): Promise<void> {
  await db.set('events/' + eventId + '/settings/nicknamesOn', on);
}
