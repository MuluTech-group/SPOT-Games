import { expect, it } from 'vitest';
import { BIBLE_BOOKS, chapterCount, findBook, parseReference, referenceExists, sameReference, verseCount } from './bible';

it('knows the books, chapters and verses', () => {
  expect(BIBLE_BOOKS).toHaveLength(76);
  expect(chapterCount('Psalms')).toBe(151);
  expect(chapterCount('Jude')).toBe(1);
  expect(verseCount('Psalms', 119)).toBe(176);
  expect(verseCount('Jude', 2)).toBe(0);
  expect(referenceExists({ book: 'Ruth', chapter: 1, verse: 22 })).toBe(true);
  expect(referenceExists({ book: 'Ruth', chapter: 1, verse: 23 })).toBe(false);
  expect(referenceExists({ book: 'Ruth', chapter: 0, verse: 1 })).toBe(false);
});

it('finds a book by its name or a short form', () => {
  const names = ['matt', 'PS.', '1 Cor', '1cor', 'song of songs', 'Sir', 'nope', ''].map((t) => findBook(t)?.name ?? null);
  expect(names).toEqual(['Matthew', 'Psalms', '1 Corinthians', '1 Corinthians', 'Song of Solomon', 'Sirach', null, null]);
});

it('reads and compares references', () => {
  expect(parseReference('Psalm 37:23')).toEqual({ book: 'Psalms', chapter: 37, verse: 23 });
  expect(parseReference('1 Cor. 13 4')).toEqual({ book: '1 Corinthians', chapter: 13, verse: 4 });
  expect(parseReference('Ruth 1:99')).toBeNull();
  expect(parseReference('Ruth')).toBeNull();
  const ref = { book: 'Psalms', chapter: 1, verse: 2 };
  expect(sameReference(ref, { ...ref })).toBe(true);
  expect(sameReference(ref, { ...ref, verse: 3 })).toBe(false);
});
