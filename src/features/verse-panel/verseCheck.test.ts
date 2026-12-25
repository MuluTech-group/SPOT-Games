import { describe, expect, it } from 'vitest';
import { compareVerse, textMatches, verseWords } from './verseCheck';

const VERSE = 'Lorem ipsum, dolor sit; amet to-morrow the lorem of ages.';

describe('textMatches', () => {
  it.each([
    ['the verse itself', VERSE],
    ['other case, no punctuation, extra spaces and line breaks', '  LOREM ipsum dolor\nsit amet  tomorrow the lorem of ages '],
    ['one wrong letter', VERSE.replace('ipsum', 'ipsam')],
    ['one missing letter', VERSE.replace('dolor', 'dolr')],
    ['one extra letter', VERSE.replace('Lorem', 'Loreem')],
    ['a hyphenated word written as two', VERSE.replace('to-morrow', 'to morrow')],
  ])('accepts %s', (_, typed) => {
    expect(textMatches(typed, VERSE)).toBe(true);
  });

  it.each([
    ['two swapped words', VERSE.replace('dolor sit', 'sit dolor')],
    ['a missing word', VERSE.replace('sit', '')],
    ['a repeated word typed once', VERSE.replace('the lorem', 'the')],
    ['an extra word', VERSE + ' amen'],
    ['a typo in a short word', VERSE.replace('amet', 'amot')],
    ['two wrong letters', VERSE.replace('ipsum', 'apsam')],
    ['nothing', ''],
  ])('refuses %s', (_, typed) => {
    expect(textMatches(typed, VERSE)).toBe(false);
  });

  it('works for any number of words, and never matches an empty verse', () => {
    for (const count of [16, 23]) {
      const verse = Array.from({ length: count }, (_, i) => 'word' + 'abcdefghijklmnopqrstuvw'[i].repeat(3)).join(' ');
      expect(textMatches(verse, verse)).toBe(true);
    }
    expect(textMatches('', '')).toBe(false);
  });
});

it('treats every kind of apostrophe and hyphen the same', () => {
  expect(verseWords('God’s well\u2010beloved — amen')).toEqual(['gods', 'wellbeloved', 'amen']);
});

describe('compareVerse', () => {
  it('marks moved, extra and missing words', () => {
    const swapped = compareVerse('one three two four', 'one two three four');
    expect(swapped.label).toBe('Same words, different order');
    expect(swapped.words.filter((w) => w.state === 'moved')).toHaveLength(1);
    const wrong = compareVerse('one, banana three', 'one two three four');
    expect(wrong.label).toBe('Different words: 2 missing, 1 extra');
    expect(wrong.words.map((w) => w.state)).toEqual(['ok', 'extra', 'ok']);
    expect(wrong.missing).toEqual(['two', 'four']);
    expect(compareVerse('One two', 'one two').label).toBe('All words right');
  });
});
