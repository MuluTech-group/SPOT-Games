import books from './bibleBooks.json';

/** One book with the number of verses in each chapter (index 0 is chapter 1). */
export interface BibleBook {
  name: string;
  verses: readonly number[];
}

/** A place in the Bible. `book` is a name from BIBLE_BOOKS. */
export interface BibleReference {
  book: string;
  chapter: number;
  verse: number;
}

/** Orthodox Old Testament books and the New Testament, in Bible order. */
export const BIBLE_BOOKS: readonly BibleBook[] = books;

export const BIBLE_BOOK_NAMES: readonly string[] = BIBLE_BOOKS.map((b) => b.name);

/** Short forms people type, in lower case without spaces or punctuation. */
const SHORT_FORMS: Record<string, readonly string[]> = {
  Genesis: ['gen', 'ge', 'gn'],
  Exodus: ['exod', 'exo', 'ex'],
  Leviticus: ['lev', 'le', 'lv'],
  Numbers: ['num', 'nu', 'nm', 'nb'],
  Deuteronomy: ['deut', 'deu', 'dt'],
  Joshua: ['josh', 'jos', 'jsh'],
  Judges: ['judg', 'jdg', 'jg', 'jdgs'],
  Ruth: ['rth', 'ru'],
  '1 Samuel': ['1sam', '1sm', 'isamuel', '1sa'],
  '2 Samuel': ['2sam', '2sm', 'iisamuel', '2sa'],
  '1 Kings': ['1kgs', '1ki', 'ikings'],
  '2 Kings': ['2kgs', '2ki', 'iikings'],
  '1 Chronicles': ['1chron', '1chr', '1ch', 'ichronicles'],
  '2 Chronicles': ['2chron', '2chr', '2ch', 'iichronicles'],
  '1 Esdras': ['1esd'],
  Ezra: ['ezr'],
  Nehemiah: ['neh', 'ne'],
  Tobit: ['tob', 'tb'],
  Judith: ['jdt', 'jdth'],
  Esther: ['esth', 'est', 'es'],
  '1 Maccabees': ['1macc', '1mac', '1ma'],
  '2 Maccabees': ['2macc', '2mac', '2ma'],
  '3 Maccabees': ['3macc', '3mac', '3ma'],
  Psalms: ['psalm', 'psa', 'ps', 'pss', 'pslm'],
  Job: ['jb'],
  Proverbs: ['prov', 'pro', 'prv', 'pr'],
  Ecclesiastes: ['eccles', 'eccle', 'ecc', 'ec', 'qoh'],
  'Song of Solomon': ['songofsongs', 'song', 'sos', 'canticles', 'cant'],
  'Wisdom of Solomon': ['wisdom', 'wis', 'ws'],
  Sirach: ['sir', 'ecclesiasticus', 'ecclus'],
  Hosea: ['hos', 'ho'],
  Amos: ['am'],
  Micah: ['mic', 'mc'],
  Joel: ['jl'],
  Obadiah: ['obad', 'ob'],
  Jonah: ['jnh', 'jon'],
  Nahum: ['nah', 'na'],
  Habakkuk: ['hab', 'hb'],
  Zephaniah: ['zeph', 'zep', 'zp'],
  Haggai: ['hag', 'hg'],
  Zechariah: ['zech', 'zec', 'zc'],
  Malachi: ['mal', 'ml'],
  Isaiah: ['isa', 'is'],
  Jeremiah: ['jer', 'je', 'jr'],
  Baruch: ['bar'],
  Lamentations: ['lam', 'la'],
  'Letter of Jeremiah': ['epistleofjeremiah', 'epjer', 'letjer'],
  Ezekiel: ['ezek', 'eze', 'ezk'],
  Daniel: ['dan', 'da', 'dn'],
  Matthew: ['matt', 'mat', 'mt'],
  Mark: ['mrk', 'mk', 'mr'],
  Luke: ['luk', 'lk'],
  John: ['joh', 'jhn', 'jn'],
  Acts: ['act', 'ac'],
  Romans: ['rom', 'ro', 'rm'],
  '1 Corinthians': ['1cor', '1co', 'icorinthians'],
  '2 Corinthians': ['2cor', '2co', 'iicorinthians'],
  Galatians: ['gal', 'ga'],
  Ephesians: ['eph', 'ephes'],
  Philippians: ['phil', 'php', 'pp'],
  Colossians: ['col', 'co'],
  '1 Thessalonians': ['1thess', '1thes', '1th', 'ithessalonians'],
  '2 Thessalonians': ['2thess', '2thes', '2th', 'iithessalonians'],
  '1 Timothy': ['1tim', '1ti', 'itimothy'],
  '2 Timothy': ['2tim', '2ti', 'iitimothy'],
  Titus: ['tit', 'ti'],
  Philemon: ['philem', 'phlm', 'phm', 'pm'],
  Hebrews: ['heb', 'he'],
  James: ['jas', 'jm'],
  '1 Peter': ['1pet', '1pt', '1pe', 'ipeter'],
  '2 Peter': ['2pet', '2pt', '2pe', 'iipeter'],
  '1 John': ['1jn', '1jhn', '1jo', 'ijohn'],
  '2 John': ['2jn', '2jhn', '2jo', 'iijohn'],
  '3 John': ['3jn', '3jhn', '3jo', 'iiijohn'],
  Jude: ['jud', 'jd'],
  Revelation: ['rev', 're', 'rv', 'revelations', 'apocalypse'],
};

/** Lower case, letters and digits only: "1 Cor." becomes "1cor". */
function bookKey(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

const BOOK_BY_KEY = new Map<string, BibleBook>();
for (const book of BIBLE_BOOKS) {
  for (const form of [book.name, ...(SHORT_FORMS[book.name] ?? [])]) BOOK_BY_KEY.set(bookKey(form), book);
}

/** The book for a full name or a common short form ("Matt", "ps", "1 Cor."), or null. */
export function findBook(text: string): BibleBook | null {
  return BOOK_BY_KEY.get(bookKey(text)) ?? null;
}

/** How many chapters the book has (0 for an unknown book). */
export function chapterCount(book: string): number {
  return findBook(book)?.verses.length ?? 0;
}

/** How many verses the chapter has (0 when there is no such chapter). */
export function verseCount(book: string, chapter: number): number {
  return findBook(book)?.verses[chapter - 1] ?? 0;
}

/** True when the book has this chapter and verse. */
export function referenceExists(ref: BibleReference): boolean {
  return (
    Number.isInteger(ref.chapter) &&
    Number.isInteger(ref.verse) &&
    ref.verse >= 1 &&
    ref.verse <= verseCount(ref.book, ref.chapter)
  );
}

export function sameReference(a: BibleReference, b: BibleReference): boolean {
  const book = findBook(a.book);
  return book !== null && book === findBook(b.book) && a.chapter === b.chapter && a.verse === b.verse;
}

export function formatReference(ref: BibleReference): string {
  return `${ref.book} ${ref.chapter}:${ref.verse}`;
}

/** Reads "Psalms 37:23" or "1 Cor. 13 4". Returns null when it is not a place in the Bible. */
export function parseReference(text: string): BibleReference | null {
  const match = /^\s*(.+?)[\s.]*(\d+)\s*[:.,\s]\s*(\d+)\s*$/.exec(text);
  const book = match ? findBook(match[1]) : null;
  if (!match || !book) return null;
  const ref = { book: book.name, chapter: Number(match[2]), verse: Number(match[3]) };
  return referenceExists(ref) ? ref : null;
}
