import { syncGamePoints } from '../../lib/domain/gamePoints';
import type { Db } from '../../lib/db/types';
import { canReplaceAnswer, phoneTag } from '../../lib/domain/leaderPhone';
import { EVENT_ID, eventPath } from '../../lib/db/event';
import { findBook, formatReference, referenceExists, sameReference, type BibleReference } from '../../lib/domain/bible';
import { scoreLogPath } from '../../lib/domain/score';
import { compareTeams } from '../../lib/domain/teams';
import type { ScoreEntry, ScoringSettings, Team } from '../../lib/domain/types';

/** Game id of "Unscramble the verse" (used in gamePanels.ts and games/verse). */
export const VERSE_GAME_ID = 'verse';
export const VERSE_GAME_NAME = 'Unscramble the verse';

const GAMES_CATEGORY_ID = 'games';
export const VERSE_CORRECT_ACTIVITY_ID = 'verse-correct';
export const VERSE_CLOSE_ACTIVITY_ID = 'verse-close';
export const VERSE_TRIED_ACTIVITY_ID = 'verse-tried';

/** Id of the Bible words that an import file for the verses may hold. */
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

/**
 * /events/{eventId}/submissions/verse/{teamId}: the team's one answer, the reference it found.
 * A new Submit replaces it.
 */
export interface VerseSubmission extends BibleReference {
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
  if (typeof s.book !== 'string') return null;
  return { book: s.book, chapter: Number(s.chapter), verse: Number(s.verse), at: Number(s.at) || 0 };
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
  answer: BibleReference,
  eventId: string = EVENT_ID,
): Promise<SubmitResult> {
  if (!referenceExists(answer)) return { ok: false, error: 'Choose the book, chapter and verse.' };
  const tag = phoneTag(db, eventId, teamId);
  const refusal = async (): Promise<string | null> => {
    const phase = versePhaseOf(await db.get<unknown>(verseStatusPath(eventId)));
    return phase === 'open' ? null : phase === 'locked' ? VERSE_LOCKED_MESSAGE : VERSE_NOT_OPEN_MESSAGE;
  };
  const early = await refusal();
  if (early) return { ok: false, error: early };
  try {
    const value: VerseSubmission & { text: string; leaderPhoneAt?: number } = {
      book: answer.book,
      chapter: answer.chapter,
      verse: answer.verse,
      // The database rules ask for a text. Teams only answer with the reference, so it is that.
      text: formatReference(answer),
      at: db.now(),
      ...tag,
    };
    if (tag.leaderPhoneAt === undefined) {
      await db.set(verseSubmissionPath(teamId, eventId), value);
    } else {
      const tx = await db.runTransaction<typeof value>(verseSubmissionPath(teamId, eventId), (current) =>
        canReplaceAnswer(current, tag) ? value : undefined,
      );
      if (!tx.committed) return { ok: false, error: 'Another phone saved a newer answer for the team.' };
    }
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
export const DEFAULT_VERSE_POINTS = { correct: 10, close: 7, tried: 2 };

/** A close answer has the right book, and a chapter and a verse at most this far away. */
export const VERSE_CLOSE_DISTANCE = 5;

/** Points for a right answer, for a close one, and for one that was submitted but is wrong. */
export function versePoints(scoring: Partial<ScoringSettings> | null | undefined): typeof DEFAULT_VERSE_POINTS {
  const activities = toList(scoring?.categories).flatMap((c) => toList((c as { activities?: unknown })?.activities));
  const find = (id: string, fallback: number) => {
    const points = (activities as ({ id?: unknown; points?: unknown } | null)[]).find((a) => a?.id === id)?.points;
    return typeof points === 'number' && Number.isFinite(points) ? points : fallback;
  };
  return {
    correct: find(VERSE_CORRECT_ACTIVITY_ID, DEFAULT_VERSE_POINTS.correct),
    close: find(VERSE_CLOSE_ACTIVITY_ID, DEFAULT_VERSE_POINTS.close),
    tried: find(VERSE_TRIED_ACTIVITY_ID, DEFAULT_VERSE_POINTS.tried),
  };
}

export type VerseGrade = 'correct' | 'close' | 'wrong';

/** Compares the team's reference with the verse of its packet, in either numbering. The best result counts. */
export function gradeVerse(submission: BibleReference, verse: VerseItem | null): VerseGrade {
  if (verse === null) return 'wrong';
  const accepted = [verse, ...verse.alsoAccept];
  if (accepted.some((ref) => sameReference(ref, submission))) return 'correct';
  const book = findBook(submission.book);
  const near = (a: number, b: number) => Math.abs(a - b) <= VERSE_CLOSE_DISTANCE;
  return accepted.some(
    (ref) => book !== null && findBook(ref.book) === book && near(ref.chapter, submission.chapter) && near(ref.verse, submission.verse),
  )
    ? 'close'
    : 'wrong';
}

/** How each result is scored: the points it gets, the activity it is saved under, and the reason in the log. */
const GRADES = {
  correct: { points: 'correct', activityId: VERSE_CORRECT_ACTIVITY_ID, reason: ': correct' },
  close: { points: 'close', activityId: VERSE_CLOSE_ACTIVITY_ID, reason: ': close' },
  wrong: { points: 'tried', activityId: VERSE_TRIED_ACTIVITY_ID, reason: ': submitted' },
} as const;

/** The result that a verse entry in the score log stands for. Null when it is not a verse entry. */
export function gradeOfEntry(entry: ScoreEntry | null | undefined): VerseGrade | null {
  const grades = Object.keys(GRADES) as VerseGrade[];
  return grades.find((g) => GRADES[g].activityId === entry?.activityId) ?? null;
}

/** Fixed score entry id, so a team can never get its verse points twice. */
export function verseEntryId(teamId: string): string {
  return 'verse-' + teamId;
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
    const rest = Object.entries(log).filter(([, entry]) => gradeOfEntry(entry) === null);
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
  const [content, rawSubmissions, teams, scoring, overrules] = await Promise.all([
    db.get<unknown>(verseContentPath(eventId)),
    db.get<unknown>(verseSubmissionsPath(eventId)),
    db.get<Record<string, Team>>(eventPath('teams', eventId)),
    db.get<ScoringSettings>(eventPath('settings/scoring', eventId)),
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
  const count = { correct: 0, close: 0, wrong: 0 };
  for (const [teamId, submission] of submissions) {
    const verse = verseForPacket(teams?.[teamId].packetNumber, verses);
    const decided = overrules?.[teamId];
    const grade = decided === undefined || decided === null ? gradeVerse(submission, verse) : decided ? 'correct' : 'wrong';
    count[grade] += 1;
    entries[verseEntryId(teamId)] = {
      teamId,
      points: points[GRADES[grade].points],
      categoryId: GAMES_CATEGORY_ID,
      activityId: GRADES[grade].activityId,
      reason: VERSE_GAME_NAME + GRADES[grade].reason,
      at,
      byRole: 'host',
      undone: false,
      undoOf: null,
      // Phones can't read the verses. After the lock the team may see what was right.
      ...(verse ? { reference: formatReference(verse) } : {}),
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
  return { ok: true, message: `Verse scored: ${count.correct} of ${submissions.length} answers correct, ${count.close} close.` };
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

/** The host decides that a team's answer is correct or wrong, or takes that back (null). The points follow at once. */
export async function overruleVerse(
  db: Db,
  teamId: string,
  correct: boolean | null,
  eventId: string = EVENT_ID,
): Promise<ActionResult> {
  if (versePhaseOf(await db.get<unknown>(verseStatusPath(eventId))) !== 'locked') {
    return { ok: false, message: 'This works after the verse is locked.' };
  }
  await db.set(verseGamePath(eventId) + '/overrules/' + teamId, correct);
  const result = await scoreVerse(db, eventId);
  if (!result.ok) return result;
  return { ok: true, message: correct === null ? 'Your decision was taken back.' : correct ? 'Marked as correct.' : 'Marked as wrong.' };
}

// ---------------------------------------------------------------------------
// Draft on the leader's phone, until the team submits
// ---------------------------------------------------------------------------

/** What the form holds. `book` is the text as typed; chapter and verse are 0 until chosen. */
export interface VerseDraft {
  book: string;
  chapter: number;
  verse: number;
}

/** Storage key for one team's answer that was not submitted yet. */
export function verseDraftKey(teamId: string, eventId: string = EVENT_ID): string {
  return `spot-games:verse-draft:${eventId}:${teamId}`;
}

function verseDraftOwnerKey(teamId: string, eventId: string): string {
  return verseDraftKey(teamId, eventId) + ':leader-phone';
}

export function loadVerseDraftOwner(teamId: string, eventId: string = EVENT_ID): number | null {
  try {
    const raw = localStorage.getItem(verseDraftOwnerKey(teamId, eventId));
    if (raw === null) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export function saveVerseDraftOwner(teamId: string, eventId: string, owner: number | null): void {
  try {
    const key = verseDraftOwnerKey(teamId, eventId);
    if (owner === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(owner));
  } catch {
    // Storage full or blocked.
  }
}

export function loadVerseDraft(teamId: string, eventId: string = EVENT_ID): VerseDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(verseDraftKey(teamId, eventId)) ?? 'null') as Partial<VerseDraft> | null;
    if (!d || typeof d.book !== 'string' || !d.book) return null;
    return {
      book: d.book,
      chapter: Number(d.chapter) || 0,
      verse: Number(d.verse) || 0,
    };
  } catch {
    return null;
  }
}

/** Keeps the draft on this phone. Null removes it. */
export function saveVerseDraft(teamId: string, draft: VerseDraft | null, eventId: string = EVENT_ID): void {
  try {
    const key = verseDraftKey(teamId, eventId);
    if (draft?.book) localStorage.setItem(key, JSON.stringify(draft));
    else localStorage.removeItem(key);
  } catch {
    // Storage full or blocked: the form still works, it only forgets on reload.
  }
}

/** #263: reads the unsent draft that the team's leader phone shared with the team. */
export function readSharedVerseDraft(raw: unknown): VerseDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = (raw as { draft?: unknown }).draft;
  if (typeof text !== 'string') return null;
  try {
    const d = JSON.parse(text) as Partial<VerseDraft>;
    if (!d || typeof d.book !== 'string' || !d.book) return null;
    return { book: d.book, chapter: Number(d.chapter) || 0, verse: Number(d.verse) || 0 };
  } catch {
    return null;
  }
}

/** #263: shares an unsent draft with the team without changing an answer already submitted. */
export async function shareVerseDraft(db: Db, teamId: string, draft: VerseDraft | null, eventId: string): Promise<void> {
  const tag = phoneTag(db, eventId, teamId);
  if (tag.leaderPhoneAt === undefined) return;
  await db.runTransaction<Record<string, unknown>>(verseSubmissionPath(teamId, eventId), (current) => {
    if (!canReplaceAnswer(current, tag)) return undefined;
    const next: Record<string, unknown> = { ...(current ?? {}) };
    delete next.draft;
    if (draft?.book) next.draft = JSON.stringify({ book: draft.book.slice(0, 100), chapter: draft.chapter, verse: draft.verse });
    if (!next.draft && typeof next.book !== 'string') {
      // No submitted answer and nothing typed. Nothing to keep.
      return current === null ? null as unknown as Record<string, unknown> : undefined;
    }
    next.leaderPhoneAt = tag.leaderPhoneAt;
    return next;
  });
}
