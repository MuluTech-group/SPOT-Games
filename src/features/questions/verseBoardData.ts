import type { Db } from '../../lib/db/types';
import { findBook, formatReference, parseReference, referenceExists, type BibleReference } from '../../lib/domain/bible';
import { parseWordList, saveWordList } from '../../lib/domain/wordLists';
import {
  VERSE_WORD_LIST_ID,
  readVerses,
  verseContentPath,
  versePhaseOf,
  verseStatusPath,
  type VerseItem,
} from '../verse-panel/verseData';
import { verseWords } from '../verse-panel/verseCheck';
import type { Result } from './questionsData';

/** The verse tab of the question board: the numbered list that the packets go around. */

export const LIVE_VERSE_MESSAGE = 'Teams are answering now. Close the verse on its host page before changing the list.';

/** The edit form, as typed. */
export interface VerseForm {
  number: string;
  book: string;
  chapter: string;
  verse: string;
  text: string;
  /** Other references, separated by commas: "Psalms 37:23". */
  alsoAccept: string;
  translation: string;
}

export function verseForm(verse: VerseItem | null, nextNumber: number): VerseForm {
  if (!verse) {
    return { number: String(nextNumber), book: '', chapter: '', verse: '', text: '', alsoAccept: '', translation: '' };
  }
  return {
    number: String(verse.number),
    book: verse.book,
    chapter: String(verse.chapter),
    verse: String(verse.verse),
    text: verse.text,
    alsoAccept: verse.alsoAccept.map(formatReference).join(', '),
    translation: verse.translation,
  };
}

/** How long each verse is, in words, when they differ. Null when they are all the same. */
export function wordCountWarning(verses: readonly VerseItem[]): string | null {
  const counts = verses.map((v) => verseWords(v.text).length);
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  return verses.length > 1 && min !== max ? `The verses have different lengths: ${min} to ${max} words.` : null;
}

async function writeVerses(db: Db, eventId: string, verses: VerseItem[], done: string): Promise<Result> {
  if (versePhaseOf(await db.get<unknown>(verseStatusPath(eventId))) === 'open') {
    return { ok: false, error: LIVE_VERSE_MESSAGE };
  }
  const sorted = [...verses].sort((a, b) => a.number - b.number);
  await db.set(verseContentPath(eventId), sorted.length > 0 ? sorted : null);
  return { ok: true, message: done };
}

/** Checks one verse and returns it, or adds to `errors`. */
function checkVerse(raw: Record<string, unknown>, label: string, errors: string[]): VerseItem | null {
  const before = errors.length;
  const number = Number(raw.number);
  const book = typeof raw.book === 'string' ? findBook(raw.book) : null;
  const ref: BibleReference = { book: book?.name ?? '', chapter: Number(raw.chapter), verse: Number(raw.verse) };
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  if (!Number.isInteger(number) || number < 1) errors.push(label + ': the number must be a whole number of at least 1.');
  if (!book) errors.push(label + ': the book is not in the list of books.');
  else if (!referenceExists(ref)) errors.push(label + ': ' + formatReference(ref) + ' does not exist.');
  if (verseWords(text).length < 2) errors.push(label + ': the text is missing.');

  const alsoAccept: BibleReference[] = [];
  for (const other of Array.isArray(raw.alsoAccept) ? raw.alsoAccept : []) {
    const o = (other ?? {}) as Record<string, unknown>;
    const parsed =
      typeof other === 'string' ? parseReference(other) : parseReference(`${o.book} ${o.chapter}:${o.verse}`);
    if (parsed) alsoAccept.push(parsed);
    else errors.push(label + ': one of the other references does not exist.');
  }
  if (errors.length > before) return null;
  return { number, ...ref, text, alsoAccept, translation: typeof raw.translation === 'string' ? raw.translation.trim() : '' };
}

function repeatedNumbers(verses: readonly VerseItem[]): string[] {
  const seen = new Set<number>();
  return verses.filter((v) => seen.size === seen.add(v.number).size).map((v) => `Number ${v.number} is used twice.`);
}

/** Adds a verse, or replaces the one with `originalNumber`. */
export async function saveVerse(
  db: Db,
  eventId: string,
  form: VerseForm,
  originalNumber: number | null,
): Promise<Result> {
  const errors: string[] = [];
  const alsoAccept = form.alsoAccept.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  const verse = checkVerse({ ...form, alsoAccept }, 'This verse', errors);
  if (!verse) return { ok: false, error: errors.join(' ') };
  const others = readVerses(await db.get<unknown>(verseContentPath(eventId))).filter((v) => v.number !== originalNumber);
  const next = [...others, verse];
  const repeated = repeatedNumbers(next);
  if (repeated.length > 0) return { ok: false, error: repeated[0] };
  return writeVerses(db, eventId, next, originalNumber === null ? 'Verse added.' : 'Verse saved.');
}

export async function deleteVerse(db: Db, eventId: string, number: number): Promise<Result> {
  const verses = readVerses(await db.get<unknown>(verseContentPath(eventId)));
  return writeVerses(db, eventId, verses.filter((v) => v.number !== number), 'Verse deleted.');
}

/** Exports the list in the shape the import accepts. */
export function exportVerses(verses: readonly VerseItem[]): string {
  return JSON.stringify(verses, null, 2);
}

export interface VerseImport {
  ok: boolean;
  verses: VerseItem[];
  /** Words for the suggestions, when the file has them. */
  words: string[] | null;
  errors: string[];
}

/**
 * Parses [{ number, book, chapter, verse, alsoAccept, text, translation }], or
 * { "verses": [...], "wordLists": { "verse": { "words": [...] } } } to load the
 * suggestion words in the same step.
 */
export function parseVerseImport(text: string): VerseImport {
  const fail = (...errors: string[]): VerseImport => ({ ok: false, verses: [], words: null, errors });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail('The text is not valid JSON.');
  }
  const file = Array.isArray(parsed) ? { verses: parsed } : ((parsed ?? {}) as { verses?: unknown; wordLists?: unknown });
  if (!Array.isArray(file.verses) || file.verses.length === 0) return fail('Expected a list of verses.');
  const errors: string[] = [];
  const verses: VerseItem[] = [];
  file.verses.forEach((raw: unknown, i) => {
    const verse = checkVerse((raw ?? {}) as Record<string, unknown>, 'Verse ' + (i + 1), errors);
    if (verse) verses.push(verse);
  });
  errors.push(...repeatedNumbers(verses));
  const lists = (file as { wordLists?: Record<string, unknown> | null }).wordLists;
  const list = lists ? parseWordList(lists[VERSE_WORD_LIST_ID]) : null;
  if (lists && !list) errors.push('"wordLists" has no words for "' + VERSE_WORD_LIST_ID + '".');
  return errors.length > 0 ? fail(...errors) : { ok: true, verses, words: list?.words ?? null, errors: [] };
}

export async function importVerses(db: Db, eventId: string, data: VerseImport): Promise<Result> {
  const result = await writeVerses(db, eventId, data.verses, 'Imported ' + data.verses.length + ' verse(s).');
  if (!result.ok || !data.words) return result;
  await saveWordList(db, eventId, VERSE_WORD_LIST_ID, { label: 'Bible words', words: data.words });
  return { ok: true, message: 'Imported ' + data.verses.length + ' verse(s) and ' + data.words.length + ' words.' };
}
