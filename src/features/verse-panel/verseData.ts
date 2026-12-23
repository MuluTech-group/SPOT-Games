import type { Db } from '../../lib/db/types';
import { EVENT_ID, eventPath } from '../../lib/db/event';
import { scoreLogPath, undoScore } from '../../lib/domain/score';
import type { ScoreEntry, ScoringSettings } from '../../lib/domain/types';

/** Game id of the scrambled verse game (used in gamePanels.ts and games/verse). */
export const VERSE_GAME_ID = 'verse';

export const GAMES_CATEGORY_ID = 'games';
export const VERSE_FIRST_ACTIVITY_ID = 'verse-first';
export const VERSE_SECOND_ACTIVITY_ID = 'verse-second';
export const VERSE_PENALTY_ACTIVITY_ID = 'verse-wrong-order';

/** Defaults when scoring settings have no verse activities: first 10, second 5, wrong order -2. */
export const DEFAULT_VERSE_POINTS = { first: 10, second: 5, penalty: -2 };

/** Fake verse for tests and DEMO MODE. Never put the real verse here. */
export const FAKE_VERSE: VerseContent = { reference: 'Fake 1:1', text: 'lorem ipsum dolor sit amet' };

/** /events/{eventId}/content/verse: the secret answer, entered by staff at runtime. */
export interface VerseContent {
  reference: string;
  text: string;
}

export type VerseGameStatus = 'open' | 'closed';
export type SubmissionStatus = 'pending' | 'approved' | 'rejected';

/** /events/{eventId}/submissions/verse/{teamId}/{id} (outside games, so leaders can read only their own team's path). */
export interface VerseSubmission {
  teamId: string;
  reference: string;
  text: string;
  at: number;
  status: SubmissionStatus;
  awardedPoints: number;
  /** Id of the approval score entry (set on approval). */
  scoreEntryId?: string | null;
}

export type SubmissionMap = Record<string, VerseSubmission> | null | undefined;
export type WithId<T> = T & { id: string };

export function verseContentPath(eventId: string = EVENT_ID): string {
  return eventPath('content/verse', eventId);
}
export function verseGamePath(eventId: string = EVENT_ID): string {
  return eventPath('games/verse', eventId);
}
export function verseStatusPath(eventId: string = EVENT_ID): string {
  return eventPath('games/verse/status', eventId);
}
/** All verse submissions, keyed by team id then submission id. Staff read this. */
export function verseSubmissionsPath(eventId: string = EVENT_ID): string {
  return eventPath('submissions/verse', eventId);
}

/** One team's own verse submissions: submissions/verse/{teamId}. */
export function verseTeamSubmissionsPath(teamId: string, eventId: string = EVENT_ID): string {
  return verseSubmissionsPath(eventId) + '/' + teamId;
}

function isSubmission(value: unknown): value is VerseSubmission {
  return Boolean(value) && typeof value === 'object' && typeof (value as VerseSubmission).teamId === 'string';
}

/**
 * Flattens the stored submissions (teamId -> submissionId -> submission) into
 * submissionId -> submission. Also accepts the old flat shape.
 */
export function flattenSubmissions(map: unknown): Record<string, VerseSubmission> {
  const out: Record<string, VerseSubmission> = {};
  if (!map || typeof map !== 'object') return out;
  for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
    if (isSubmission(value)) {
      out[key] = value;
    } else if (value && typeof value === 'object') {
      for (const [id, sub] of Object.entries(value as Record<string, unknown>)) {
        if (isSubmission(sub)) out[id] = sub;
      }
    }
  }
  return out;
}

/** Finds which team a submission id belongs to in the stored (nested) map. */
function findTeamOf(map: unknown, submissionId: string): string | null {
  if (!map || typeof map !== 'object') return null;
  for (const [teamId, value] of Object.entries(map as Record<string, unknown>)) {
    if (value && typeof value === 'object' && !isSubmission(value) && submissionId in (value as object)) return teamId;
    if (isSubmission(value) && teamId === submissionId) return value.teamId;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Reference matching
// ---------------------------------------------------------------------------

/** Protestant Bible books with common abbreviations (lower case, no punctuation). */
const BOOKS: { name: string; aliases: string[] }[] = [
  { name: 'genesis', aliases: ['gen', 'ge', 'gn'] },
  { name: 'exodus', aliases: ['exod', 'exo', 'ex'] },
  { name: 'leviticus', aliases: ['lev', 'le', 'lv'] },
  { name: 'numbers', aliases: ['num', 'nu', 'nm', 'nb'] },
  { name: 'deuteronomy', aliases: ['deut', 'deu', 'dt'] },
  { name: 'joshua', aliases: ['josh', 'jos', 'jsh'] },
  { name: 'judges', aliases: ['judg', 'jdg', 'jg', 'jdgs'] },
  { name: 'ruth', aliases: ['rth', 'ru'] },
  { name: '1 samuel', aliases: ['1 sam', '1samuel', '1sam', '1 sm', '1sm', 'i samuel', 'isamuel', '1 sa', '1sa'] },
  { name: '2 samuel', aliases: ['2 sam', '2samuel', '2sam', '2 sm', '2sm', 'ii samuel', 'iisamuel', '2 sa', '2sa'] },
  { name: '1 kings', aliases: ['1 kgs', '1kings', '1kgs', '1 ki', '1ki', 'i kings', 'ikings'] },
  { name: '2 kings', aliases: ['2 kgs', '2kings', '2kgs', '2 ki', '2ki', 'ii kings', 'iikings'] },
  { name: '1 chronicles', aliases: ['1 chron', '1 chr', '1chronicles', '1chron', '1chr', '1 ch', '1ch', 'i chronicles'] },
  { name: '2 chronicles', aliases: ['2 chron', '2 chr', '2chronicles', '2chron', '2chr', '2 ch', '2ch', 'ii chronicles'] },
  { name: 'ezra', aliases: ['ezr'] },
  { name: 'nehemiah', aliases: ['neh', 'ne'] },
  { name: 'esther', aliases: ['esth', 'est', 'es'] },
  { name: 'job', aliases: ['jb'] },
  { name: 'psalms', aliases: ['psalm', 'psa', 'ps', 'pss', 'pslm'] },
  { name: 'proverbs', aliases: ['prov', 'pro', 'prv', 'pr'] },
  { name: 'ecclesiastes', aliases: ['eccles', 'eccle', 'ecc', 'ec', 'qoh'] },
  { name: 'song of solomon', aliases: ['song of songs', 'song', 'sos', 'canticles', 'cant'] },
  { name: 'isaiah', aliases: ['isa', 'is'] },
  { name: 'jeremiah', aliases: ['jer', 'je', 'jr'] },
  { name: 'lamentations', aliases: ['lam', 'la'] },
  { name: 'ezekiel', aliases: ['ezek', 'eze', 'ezk'] },
  { name: 'daniel', aliases: ['dan', 'da', 'dn'] },
  { name: 'hosea', aliases: ['hos', 'ho'] },
  { name: 'joel', aliases: ['jl'] },
  { name: 'amos', aliases: ['am'] },
  { name: 'obadiah', aliases: ['obad', 'ob'] },
  { name: 'jonah', aliases: ['jnh', 'jon'] },
  { name: 'micah', aliases: ['mic', 'mc'] },
  { name: 'nahum', aliases: ['nah', 'na'] },
  { name: 'habakkuk', aliases: ['hab', 'hb'] },
  { name: 'zephaniah', aliases: ['zeph', 'zep', 'zp'] },
  { name: 'haggai', aliases: ['hag', 'hg'] },
  { name: 'zechariah', aliases: ['zech', 'zec', 'zc'] },
  { name: 'malachi', aliases: ['mal', 'ml'] },
  { name: 'matthew', aliases: ['matt', 'mat', 'mt'] },
  { name: 'mark', aliases: ['mrk', 'mk', 'mr'] },
  { name: 'luke', aliases: ['luk', 'lk'] },
  { name: 'john', aliases: ['joh', 'jhn', 'jn'] },
  { name: 'acts', aliases: ['act', 'ac'] },
  { name: 'romans', aliases: ['rom', 'ro', 'rm'] },
  { name: '1 corinthians', aliases: ['1 cor', '1corinthians', '1cor', '1 co', '1co', 'i corinthians', 'icorinthians'] },
  { name: '2 corinthians', aliases: ['2 cor', '2corinthians', '2cor', '2 co', '2co', 'ii corinthians', 'iicorinthians'] },
  { name: 'galatians', aliases: ['gal', 'ga'] },
  { name: 'ephesians', aliases: ['eph', 'ephes'] },
  { name: 'philippians', aliases: ['phil', 'php', 'pp'] },
  { name: 'colossians', aliases: ['col', 'co'] },
  { name: '1 thessalonians', aliases: ['1 thess', '1 thes', '1thessalonians', '1thess', '1thes', '1 th', '1th', 'i thessalonians'] },
  { name: '2 thessalonians', aliases: ['2 thess', '2 thes', '2thessalonians', '2thess', '2thes', '2 th', '2th', 'ii thessalonians'] },
  { name: '1 timothy', aliases: ['1 tim', '1timothy', '1tim', '1 ti', '1ti', 'i timothy', 'itimothy'] },
  { name: '2 timothy', aliases: ['2 tim', '2timothy', '2tim', '2 ti', '2ti', 'ii timothy', 'iitimothy'] },
  { name: 'titus', aliases: ['tit', 'ti'] },
  { name: 'philemon', aliases: ['philem', 'phlm', 'phm', 'pm'] },
  { name: 'hebrews', aliases: ['heb', 'he'] },
  { name: 'james', aliases: ['jas', 'jm'] },
  { name: '1 peter', aliases: ['1 pet', '1pet', '1peter', '1 pt', '1pt', '1 pe', '1pe', 'i peter', 'ipeter'] },
  { name: '2 peter', aliases: ['2 pet', '2pet', '2peter', '2 pt', '2pt', '2 pe', '2pe', 'ii peter', 'iipeter'] },
  { name: '1 john', aliases: ['1 jn', '1john', '1jn', '1 jhn', '1jhn', '1 jo', '1jo', 'i john', 'ijohn'] },
  { name: '2 john', aliases: ['2 jn', '2john', '2jn', '2 jhn', '2jhn', '2 jo', '2jo', 'ii john', 'iijohn'] },
  { name: '3 john', aliases: ['3 jn', '3john', '3jn', '3 jhn', '3jhn', '3 jo', '3jo', 'iii john', 'iiijohn'] },
  { name: 'jude', aliases: ['jud', 'jd'] },
  { name: 'revelation', aliases: ['rev', 're', 'rv', 'revelations', 'apocalypse'] },
];

const ALIAS_TO_BOOK = new Map<string, string>();
for (const b of BOOKS) {
  ALIAS_TO_BOOK.set(b.name, b.name);
  ALIAS_TO_BOOK.set(b.name.replace(/ /g, ''), b.name);
  for (const a of b.aliases) {
    ALIAS_TO_BOOK.set(a, b.name);
    ALIAS_TO_BOOK.set(a.replace(/ /g, ''), b.name);
  }
}

export interface ParsedReference {
  /** Canonical book name when known, otherwise the normalized book text. */
  book: string;
  chapter: number | null;
  verse: number | null;
}

/** Lower-cases and replaces punctuation with spaces. */
function normalizeText(s: string): string {
  return s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Parses a verse reference; returns null when it is empty. */
export function parseReference(input: string | null | undefined): ParsedReference | null {
  const norm = normalizeText(input ?? '');
  if (!norm) return null;
  const tokens = norm.split(' ');
  const numbers: number[] = [];
  while (tokens.length > 0 && /^\d+$/.test(tokens[tokens.length - 1]) && numbers.length < 2) {
    numbers.unshift(Number(tokens.pop()));
  }
  // A leading number belongs to the book ("1 john"), not to the chapter.
  const bookRaw = tokens.join(' ');
  const book = ALIAS_TO_BOOK.get(bookRaw) ?? ALIAS_TO_BOOK.get(bookRaw.replace(/ /g, '')) ?? bookRaw;
  // One trailing number: treat it as the chapter (verse unknown).
  const chapter = numbers.length >= 1 ? numbers[0] : null;
  const verse = numbers.length === 2 ? numbers[1] : null;
  return { book, chapter, verse };
}

/**
 * True when two references name the same book, chapter and verse.
 * Ignores case, punctuation and common abbreviations ("Gen 1:1", "gen 1 1", "Genesis 1:1").
 */
export function referencesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const pa = parseReference(a);
  const pb = parseReference(b);
  if (!pa || !pb) return false;
  if (!pa.book || !pb.book || pa.book !== pb.book) return false;
  if (pa.chapter === null || pb.chapter === null || pa.chapter !== pb.chapter) return false;
  if (pa.verse === null || pb.verse === null || pa.verse !== pb.verse) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------

/** Parses pasted JSON content. Throws a readable error when invalid. */
export function parseContentJson(raw: string): VerseContent {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('That is not valid JSON.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Expected an object like { "reference": "...", "text": "..." }.');
  }
  const obj = data as Record<string, unknown>;
  const reference = typeof obj.reference === 'string' ? obj.reference.trim() : '';
  const text = typeof obj.text === 'string' ? obj.text.trim() : '';
  if (!reference || !text) throw new Error('Both "reference" and "text" are required.');
  return { reference, text };
}

export async function saveVerseContent(db: Db, content: VerseContent, eventId: string = EVENT_ID): Promise<void> {
  await db.set(verseContentPath(eventId), { reference: content.reference, text: content.text });
}

export async function setVerseStatus(db: Db, status: VerseGameStatus, eventId: string = EVENT_ID): Promise<void> {
  await db.set(verseStatusPath(eventId), status);
}

// ---------------------------------------------------------------------------
// Submissions
// ---------------------------------------------------------------------------

export function listSubmissions(map: SubmissionMap): WithId<VerseSubmission>[] {
  if (!map) return [];
  return Object.entries(flattenSubmissions(map))
    .filter(([, s]) => s != null)
    .map(([id, s]) => ({ ...s, id }))
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

/** The team's latest submission (by time), or null. */
export function latestSubmissionForTeam(map: SubmissionMap, teamId: string): WithId<VerseSubmission> | null {
  const mine = listSubmissions(map).filter((s) => s.teamId === teamId);
  return mine.length ? mine[mine.length - 1] : null;
}

export type SubmitResult = { ok: true; id: string } | { ok: false; error: string };

/**
 * Adds a pending submission for a team. Refused when the game is not open,
 * when the team already has a pending submission, or when it is already approved.
 */
export async function submitVerse(
  db: Db,
  input: { teamId: string; reference: string; text: string; at?: number; eventId?: string },
): Promise<SubmitResult> {
  const eventId = input.eventId ?? EVENT_ID;
  const reference = input.reference.trim();
  const text = input.text.trim();
  if (!reference) return { ok: false, error: 'Enter the verse reference.' };
  if (!text) return { ok: false, error: 'Enter the verse in order.' };
  const status = await db.get<unknown>(verseStatusPath(eventId));
  if (status !== 'open') return { ok: false, error: 'The game is not open.' };

  const id = 'sub-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  let error: string | null = null;
  const tx = await db.runTransaction<Record<string, VerseSubmission>>(verseTeamSubmissionsPath(input.teamId, eventId), (current) => {
    error = null;
    const mine = Object.values(flattenSubmissions(current));
    if (mine.some((s) => s.status === 'pending')) {
      error = 'Your team already has a submission waiting for a host.';
      return undefined;
    }
    if (mine.some((s) => s.status === 'approved')) {
      error = 'Your team was already approved.';
      return undefined;
    }
    const stored = current && typeof current === 'object' ? current : {};
    return {
      ...stored,
      [id]: { teamId: input.teamId, reference, text, at: input.at ?? db.now(), status: 'pending', awardedPoints: 0 },
    };
  });
  if (!tx.committed) return { ok: false, error: error ?? 'Could not submit. Please try again.' };
  return { ok: true, id };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export interface VersePoints {
  first: number;
  second: number;
  penalty: number;
}

/** Verse point values from scoring settings (Games category), with defaults. */
export function versePoints(scoring: Partial<ScoringSettings> | null | undefined): VersePoints {
  const cats = scoring?.categories;
  type Cat = { activities?: unknown };
  const list: Cat[] = Array.isArray(cats) ? cats : cats && typeof cats === 'object' ? (Object.values(cats) as Cat[]) : [];
  const activities = list.flatMap((c) => {
    const a = c?.activities;
    return Array.isArray(a) ? a : a && typeof a === 'object' ? Object.values(a) : [];
  }) as { id?: string; points?: number }[];
  const find = (id: string, fallback: number) => {
    const a = activities.find((x) => x && x.id === id);
    const n = Number(a?.points);
    return a && a.points !== undefined && Number.isFinite(n) ? n : fallback;
  };
  return {
    first: find(VERSE_FIRST_ACTIVITY_ID, DEFAULT_VERSE_POINTS.first),
    second: find(VERSE_SECOND_ACTIVITY_ID, DEFAULT_VERSE_POINTS.second),
    penalty: find(VERSE_PENALTY_ACTIVITY_ID, DEFAULT_VERSE_POINTS.penalty),
  };
}

/** Number of approved submissions (their order decides first / second). */
export function approvedCount(map: SubmissionMap): number {
  return listSubmissions(map).filter((s) => s.status === 'approved').length;
}

/** Suggested points for the next approval: first approved gets "first", later ones "second". */
export function suggestedPoints(map: SubmissionMap, points: VersePoints): number {
  return approvedCount(map) === 0 ? points.first : points.second;
}

let keyCounter = 0;
function newKey(): string {
  keyCounter = (keyCounter + 1) % 4096;
  return '-v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + keyCounter.toString(36);
}

export type ActionResult = { ok: true; scoreEntryId?: string } | { ok: false; error: string };

/**
 * Approves a pending submission and writes one score entry (category Games).
 * The submission is claimed first in a transaction on all submissions, so a second
 * approval of the same submission is refused and approval order is serialized.
 */
export async function approveSubmission(
  db: Db,
  submissionId: string,
  points: number,
  eventId: string = EVENT_ID,
): Promise<ActionResult> {
  if (typeof points !== 'number' || !Number.isFinite(points)) return { ok: false, error: 'Points must be a number.' };
  let claimed: VerseSubmission | null = null;
  let reason = '';
  let firstApproval = false;
  let teamOf: string | null = null;
  const tx = await db.runTransaction<Record<string, Record<string, VerseSubmission>>>(verseSubmissionsPath(eventId), (current) => {
    claimed = null;
    const flat = flattenSubmissions(current);
    const sub = flat[submissionId];
    teamOf = findTeamOf(current, submissionId);
    if (!sub || !teamOf) return undefined;
    if (sub.status !== 'pending') return undefined;
    const rankIndex = Object.values(flat).filter((s) => s && s.status === 'approved').length;
    firstApproval = rankIndex === 0;
    reason = firstApproval ? 'Scrambled verse: first correct' : 'Scrambled verse: correct';
    claimed = sub;
    const stored = current as Record<string, Record<string, VerseSubmission>>;
    return { ...stored, [teamOf]: { ...(stored[teamOf] ?? {}), [submissionId]: { ...sub, status: 'approved', awardedPoints: points } } };
  });
  const sub = claimed as VerseSubmission | null;
  if (!tx.committed || !sub) {
    const all = await db.get<unknown>(verseSubmissionsPath(eventId));
    const existing = flattenSubmissions(all)[submissionId] ?? null;
    if (!existing) return { ok: false, error: 'Submission not found.' };
    return { ok: false, error: 'This submission was already reviewed.' };
  }
  const entry: ScoreEntry = {
    teamId: sub.teamId,
    points,
    categoryId: GAMES_CATEGORY_ID,
    activityId: firstApproval ? VERSE_FIRST_ACTIVITY_ID : VERSE_SECOND_ACTIVITY_ID,
    reason,
    at: Date.now(),
    byRole: 'host',
    undone: false,
    undoOf: null,
  };
  const scoreEntryId = newKey();
  await db.set(scoreLogPath(eventId) + '/' + scoreEntryId, entry);
  await db.update(verseTeamSubmissionsPath(sub.teamId, eventId) + '/' + submissionId, { scoreEntryId });
  return { ok: true, scoreEntryId };
}

/** Rejects a pending submission. The team may then submit again. */
export async function rejectSubmission(db: Db, submissionId: string, eventId: string = EVENT_ID): Promise<ActionResult> {
  const teamId = findTeamOf(await db.get<unknown>(verseSubmissionsPath(eventId)), submissionId);
  if (!teamId) return { ok: false, error: 'Submission not found.' };
  const tx = await db.runTransaction<VerseSubmission>(verseTeamSubmissionsPath(teamId, eventId) + '/' + submissionId, (current) => {
    if (!current || current.status !== 'pending') return undefined;
    return { ...current, status: 'rejected', awardedPoints: 0 };
  });
  if (!tx.committed) return { ok: false, error: 'This submission was already reviewed.' };
  return { ok: true };
}

/** Writes a "wrong order" penalty entry for a team (category Games). */
export async function applyPenalty(
  db: Db,
  teamId: string,
  points: number,
  eventId: string = EVENT_ID,
): Promise<ActionResult> {
  const value = points > 0 ? -points : points;
  const entry: ScoreEntry = {
    teamId,
    points: value,
    categoryId: GAMES_CATEGORY_ID,
    activityId: VERSE_PENALTY_ACTIVITY_ID,
    reason: 'Scrambled verse: wrong order',
    at: Date.now(),
    byRole: 'host',
    undone: false,
    undoOf: null,
  };
  const id = newKey();
  await db.set(scoreLogPath(eventId) + '/' + id, entry);
  return { ok: true, scoreEntryId: id };
}

/** Undoes a penalty entry (marks it undone and adds the audit entry). */
export async function undoPenalty(db: Db, scoreEntryId: string, eventId: string = EVENT_ID): Promise<void> {
  await undoScore(db, scoreEntryId, { byRole: 'host', eventId });
}

/** Penalty entries written by this game, newest first. */
export function penaltyEntries(log: Record<string, ScoreEntry> | null | undefined): WithId<ScoreEntry>[] {
  if (!log) return [];
  return Object.entries(log)
    .filter(([, e]) => e && e.activityId === VERSE_PENALTY_ACTIVITY_ID && !e.undoOf)
    .map(([id, e]) => ({ ...e, id }))
    .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
}
