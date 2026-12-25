import { syncGamePoints } from '../../lib/domain/gamePoints';
import type { Db } from '../../lib/db/types';
import { EVENT_ID, eventPath } from '../../lib/db/event';
import { findBook, referenceExists, sameReference, type BibleReference } from '../../lib/domain/bible';
import { scoreLogPath } from '../../lib/domain/score';
import { compareTeams } from '../../lib/domain/teams';
import type { ScoreEntry, ScoringSettings, Team } from '../../lib/domain/types';
import { textMatches } from './verseCheck';

/** Game id of "Unscramble the verse" (used in gamePanels.ts and games/verse). */
export const VERSE_GAME_ID = 'verse';
export const VERSE_GAME_NAME = 'Unscramble the verse';

const GAMES_CATEGORY_ID = 'games';
export const VERSE_CORRECT_ACTIVITY_ID = 'verse-correct';
export const VERSE_TRIED_ACTIVITY_ID = 'verse-tried';

/** Id of the word list with common Bible words, for suggestions while typing. */
export const VERSE_WORD_LIST_ID = 'verse';

/** One verse of the night, entered by staff at runtime. */
export interface VerseItem extends BibleReference {
  /** Position in the list, from 1. Packets go around the list in this order. */
  number: number;
  text: string;
  /** Other references that count, for example the other way of numbering the Psalms. */
  alsoAccept: BibleReference[];
  translation: string;
}

/** Fake verses for tests and DEMO MODE. Never put a real one here. */
export const FAKE_VERSES: readonly VerseItem[] = [
  { number: 1, book: 'Ruth', chapter: 1, verse: 1, text: 'Lorem ipsum dolor sit amet, consectetur elit.', alsoAccept: [], translation: 'Fake' },
  {
    number: 2,
    book: 'Psalms',
    chapter: 10,
    verse: 1,
    text: 'Integer vitae magna sed sapien vitae magna.',
    alsoAccept: [{ book: 'Psalms', chapter: 11, verse: 1 }],
    translation: 'Fake',
  },
];

/** /events/{eventId}/submissions/verse/{teamId}: the team's one answer. A new Submit replaces it. */
export interface VerseSubmission extends BibleReference {
  text: string;
  at: number;
}

export type VerseSubmissions = Record<string, VerseSubmission>;

/** What the host decided after the lock, by team id: true is correct. */
export type VerseOverrules = Record<string, boolean>;

/** /events/{eventId}/content/verse: the secret verses. Only staff can read it. */
export function verseContentPath(eventId: string = EVENT_ID): string {
  return eventPath('content/verse', eventId);
}
/** /events/{eventId}/games/verse. Phones can read only its status. */
export function verseGamePath(eventId: string = EVENT_ID): string {
  return eventPath('games/verse', eventId);
}
export function verseStatusPath(eventId: string = EVENT_ID): string {
  return eventPath('games/verse/status', eventId);
}
export function verseSubmissionsPath(eventId: string = EVENT_ID): string {
  return eventPath('submissions/verse', eventId);
}
export function verseSubmissionPath(teamId: string, eventId: string = EVENT_ID): string {
  return verseSubmissionsPath(eventId) + '/' + teamId;
}
/** settings.verseReferenceRequired: missing means true. */
export function verseReferenceRequiredPath(eventId: string = EVENT_ID): string {
  return eventPath('settings/verseReferenceRequired', eventId);
}

// ---------------------------------------------------------------------------
// Verses and packets
// ---------------------------------------------------------------------------

/** Firebase returns a list with gaps as an object with number keys. */
function toList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  return raw && typeof raw === 'object' ? Object.values(raw) : [];
}

function toReference(raw: unknown): BibleReference | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const book = typeof r.book === 'string' ? findBook(r.book) : null;
  if (!book) return null;
  const ref = { book: book.name, chapter: Number(r.chapter), verse: Number(r.verse) };
  return referenceExists(ref) ? ref : null;
}

/** Reads the stored verses in packet order. Entries that are not complete are left out. */
export function readVerses(raw: unknown): VerseItem[] {
  const out: VerseItem[] = [];
  for (const item of toList(raw)) {
    const ref = toReference(item);
    const r = item as { number?: unknown; text?: unknown; alsoAccept?: unknown; translation?: unknown };
    if (!ref || typeof r.text !== 'string' || !r.text.trim()) continue;
    out.push({
      ...ref,
      number: typeof r.number === 'number' ? r.number : out.length + 1,
      text: r.text.trim(),
      alsoAccept: toList(r.alsoAccept).map(toReference).filter((x) => x !== null),
      translation: typeof r.translation === 'string' ? r.translation : '',
    });
  }
  return out.sort((a, b) => a.number - b.number);
}

/** The verse in a packet: with 10 verses, packets 1, 11 and 21 have the first one. */
export function verseForPacket(packet: number | null | undefined, verses: readonly VerseItem[]): VerseItem | null {
  if (typeof packet !== 'number' || packet < 1 || verses.length === 0) return null;
  return verses[(packet - 1) % verses.length];
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

/**
 * closed: not opened yet. open: teams can submit and edit.
 * locked: Game 1 started, so answers are final and scored.
 */
export type VersePhase = 'closed' | 'open' | 'locked';

export function versePhaseOf(raw: unknown): VersePhase {
  return raw === 'open' || raw === 'locked' ? raw : 'closed';
}

// ---------------------------------------------------------------------------
// Submissions
// ---------------------------------------------------------------------------

export function readSubmission(raw: unknown): VerseSubmission | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<VerseSubmission>;
  if (typeof s.book !== 'string' || typeof s.text !== 'string') return null;
  return { book: s.book, chapter: Number(s.chapter), verse: Number(s.verse), text: s.text, at: Number(s.at) || 0 };
}

export function readSubmissions(raw: unknown): VerseSubmissions {
  const out: VerseSubmissions = {};
  for (const [teamId, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    const submission = readSubmission(value);
    if (submission) out[teamId] = submission;
  }
  return out;
}

export const VERSE_LOCKED_MESSAGE = 'Game 1 has started, so this answer came too late and does not count.';
export const VERSE_NOT_OPEN_MESSAGE = 'The game is not open.';

export type SubmitResult = { ok: true } | { ok: false; error: string };

/** Saves the team's answer and replaces an earlier one. Refused once the verse is locked. */
export async function submitVerse(
  db: Db,
  teamId: string,
  answer: BibleReference & { text: string },
  eventId: string = EVENT_ID,
): Promise<SubmitResult> {
  const text = answer.text.trim();
  if (!referenceExists(answer)) return { ok: false, error: 'Choose the book, chapter and verse.' };
  if (!text) return { ok: false, error: 'Type the verse.' };
  const refusal = async (): Promise<string | null> => {
    const phase = versePhaseOf(await db.get<unknown>(verseStatusPath(eventId)));
    return phase === 'open' ? null : phase === 'locked' ? VERSE_LOCKED_MESSAGE : VERSE_NOT_OPEN_MESSAGE;
  };
  const early = await refusal();
  if (early) return { ok: false, error: early };
  try {
    await db.set<VerseSubmission>(verseSubmissionPath(teamId, eventId), {
      book: answer.book,
      chapter: answer.chapter,
      verse: answer.verse,
      text,
      at: db.now(),
    });
    return { ok: true };
  } catch {
    // The database refused the write, most likely because the verse locked in the meantime.
    return { ok: false, error: (await refusal().catch(() => null)) ?? 'Could not submit. Please try again.' };
  }
}

/** Teams without an answer, in team order. */
export function teamsWithoutAnswer(
  teams: Record<string, Team> | null | undefined,
  submissions: VerseSubmissions,
): (Team & { id: string })[] {
  return Object.entries(teams ?? {})
    .filter(([id, team]) => team != null && !submissions[id])
    .map(([id, team]) => ({ ...team, id }))
    .sort(compareTeams);
}

// ---------------------------------------------------------------------------
// Opening, locking and scoring
// ---------------------------------------------------------------------------

/** Defaults when the scoring settings have no verse activities. */
export const DEFAULT_VERSE_POINTS = { correct: 10, tried: 2 };

/** Points for a right answer, and for one that was submitted but is wrong. */
export function versePoints(scoring: Partial<ScoringSettings> | null | undefined): { correct: number; tried: number } {
  const activities = toList(scoring?.categories).flatMap((c) => toList((c as { activities?: unknown })?.activities));
  const find = (id: string, fallback: number) => {
    const points = (activities as ({ id?: unknown; points?: unknown } | null)[]).find((a) => a?.id === id)?.points;
    return typeof points === 'number' && Number.isFinite(points) ? points : fallback;
  };
  return {
    correct: find(VERSE_CORRECT_ACTIVITY_ID, DEFAULT_VERSE_POINTS.correct),
    tried: find(VERSE_TRIED_ACTIVITY_ID, DEFAULT_VERSE_POINTS.tried),
  };
}

/** True when the words are right, and the reference too when that is required. */
export function isVerseCorrect(
  submission: VerseSubmission,
  verse: VerseItem | null,
  referenceRequired: boolean,
): boolean {
  if (!verse || !textMatches(submission.text, verse.text)) return false;
  return !referenceRequired || [verse, ...verse.alsoAccept].some((ref) => sameReference(ref, submission));
}

/** Fixed score entry id, so a team can never get its verse points twice. */
export function verseEntryId(teamId: string): string {
  return 'verse-' + teamId;
}

function isVerseEntry(entry: ScoreEntry | null | undefined): boolean {
  return entry?.activityId === VERSE_CORRECT_ACTIVITY_ID || entry?.activityId === VERSE_TRIED_ACTIVITY_ID;
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

/**
 * Opens the verse for every team. After a lock this undoes it: the verse points
 * and the host's corrections go away, and teams can edit their answers again.
 */
export async function openVerse(db: Db, eventId: string = EVENT_ID): Promise<ActionResult> {
  await db.update(verseGamePath(eventId), { status: 'open', scored: null, overrules: null });
  await db.runTransaction<Record<string, ScoreEntry>>(scoreLogPath(eventId), (log) => {
    // Null makes Firebase load the log and call again.
    if (log === null) return log as unknown as Record<string, ScoreEntry>;
    const rest = Object.entries(log).filter(([, entry]) => !isVerseEntry(entry));
    return rest.length === Object.keys(log).length ? undefined : Object.fromEntries(rest);
  });
  await syncGamePoints(db, eventId, 'verse');
  return { ok: true, message: 'The verse is open. Teams can submit and edit until Game 1 starts.' };
}

/** Closes the verse without scoring it, for one that was opened too early. */
export async function closeVerse(db: Db, eventId: string = EVENT_ID): Promise<ActionResult> {
  await db.set(verseStatusPath(eventId), 'closed');
  await syncGamePoints(db, eventId, 'verse');
  return { ok: true, message: 'The verse is closed. Nothing was scored.' };
}

/**
 * Gives every team its verse points in one transaction, with one fixed entry per
 * team. Running it again, also from a second device, gives the same result.
 */
export async function scoreVerse(db: Db, eventId: string = EVENT_ID): Promise<ActionResult> {
  const [content, rawSubmissions, teams, scoring, required, overrules] = await Promise.all([
    db.get<unknown>(verseContentPath(eventId)),
    db.get<unknown>(verseSubmissionsPath(eventId)),
    db.get<Record<string, Team>>(eventPath('teams', eventId)),
    db.get<ScoringSettings>(eventPath('settings/scoring', eventId)),
    db.get<unknown>(verseReferenceRequiredPath(eventId)),
    db.get<VerseOverrules>(verseGamePath(eventId) + '/overrules'),
  ]);
  const verses = readVerses(content);
  const submissions = Object.entries(readSubmissions(rawSubmissions)).filter(([teamId]) => teams?.[teamId]);
  if (verses.length === 0 && submissions.length > 0) {
    return { ok: false, message: 'No verses are saved, so the answers can not be checked. Import the verses first.' };
  }
  const points = versePoints(scoring);
  const at = db.now();
  const entries: Record<string, ScoreEntry> = {};
  let right = 0;
  for (const [teamId, submission] of submissions) {
    const verse = verseForPacket(teams?.[teamId].packetNumber, verses);
    const correct = overrules?.[teamId] ?? isVerseCorrect(submission, verse, required !== false);
    if (correct) right += 1;
    entries[verseEntryId(teamId)] = {
      teamId,
      points: correct ? points.correct : points.tried,
      categoryId: GAMES_CATEGORY_ID,
      activityId: correct ? VERSE_CORRECT_ACTIVITY_ID : VERSE_TRIED_ACTIVITY_ID,
      reason: VERSE_GAME_NAME + (correct ? ': correct' : ': submitted'),
      at,
      byRole: 'host',
      undone: false,
      undoOf: null,
    };
  }
  if (submissions.length > 0) {
    await db.runTransaction<Record<string, ScoreEntry>>(scoreLogPath(eventId), (log) => {
      const next = { ...(log ?? {}) };
      for (const [id, entry] of Object.entries(entries)) next[id] = { ...entry, at: next[id]?.at ?? entry.at };
      return next;
    });
  }
  await db.set(verseGamePath(eventId) + '/scored', true);
  // The verse points are given now: "Still to win" drops to 0.
  await syncGamePoints(db, eventId, 'verse');
  return { ok: true, message: `Verse scored: ${right} of ${submissions.length} answers correct.` };
}

/**
 * Locks the verse and scores every team. Called when Game 1 starts. Does nothing
 * when it is already locked, or was never opened and has no answers.
 */
export async function lockVerse(db: Db, eventId: string = EVENT_ID): Promise<ActionResult> {
  const status = versePhaseOf(await db.get<unknown>(verseStatusPath(eventId)));
  if (status === 'locked') return { ok: true, message: '' };
  if (status === 'closed' && (await db.get<unknown>(verseSubmissionsPath(eventId))) === null) {
    return { ok: true, message: '' };
  }
  // Lock first: from here the database refuses answers, so the ones read below are final.
  await db.set(verseStatusPath(eventId), 'locked');
  return scoreVerse(db, eventId);
}

/** The host decides that a team's answer is correct or wrong. The points follow at once. */
export async function overruleVerse(
  db: Db,
  teamId: string,
  correct: boolean,
  eventId: string = EVENT_ID,
): Promise<ActionResult> {
  if (versePhaseOf(await db.get<unknown>(verseStatusPath(eventId))) !== 'locked') {
    return { ok: false, message: 'This works after the verse is locked.' };
  }
  await db.set(verseGamePath(eventId) + '/overrules/' + teamId, correct);
  const result = await scoreVerse(db, eventId);
  return result.ok ? { ok: true, message: correct ? 'Marked as correct.' : 'Marked as wrong.' } : result;
}

// ---------------------------------------------------------------------------
// Draft on the leader's phone, until the team submits
// ---------------------------------------------------------------------------

/** What the form holds. `book` is the text as typed; chapter and verse are 0 until chosen. */
export interface VerseDraft {
  book: string;
  chapter: number;
  verse: number;
  text: string;
}

/** Storage key for one team's answer that was not submitted yet. */
export function verseDraftKey(teamId: string, eventId: string = EVENT_ID): string {
  return `spot-games:verse-draft:${eventId}:${teamId}`;
}

export function loadVerseDraft(teamId: string, eventId: string = EVENT_ID): VerseDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(verseDraftKey(teamId, eventId)) ?? 'null') as Partial<VerseDraft> | null;
    if (!d) return null;
    return {
      book: typeof d.book === 'string' ? d.book : '',
      chapter: Number(d.chapter) || 0,
      verse: Number(d.verse) || 0,
      text: typeof d.text === 'string' ? d.text : '',
    };
  } catch {
    return null;
  }
}

/** Keeps the draft on this phone. Null removes it. */
export function saveVerseDraft(teamId: string, draft: VerseDraft | null, eventId: string = EVENT_ID): void {
  try {
    const key = verseDraftKey(teamId, eventId);
    if (draft && (draft.book || draft.text)) localStorage.setItem(key, JSON.stringify(draft));
    else localStorage.removeItem(key);
  } catch {
    // Storage full or blocked: the form still works, it only forgets on reload.
  }
}
