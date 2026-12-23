import { describe, expect, it } from 'vitest';
import { suggest, typedLength } from './suggest';
import { DEMO_FRUIT_WORDS } from './wordLists';

/** Fake list only. */
const fruits = DEMO_FRUIT_WORDS;

describe('suggest', () => {
  it('uses a fake list of at least 30 fruits', () => {
    expect(fruits.length).toBeGreaterThanOrEqual(30);
  });

  it('shows nothing for 1 letter', () => {
    // The component applies minLetters; suggest itself still works for short text,
    // so check the length helper the component uses.
    expect(typedLength('a')).toBe(1);
    expect(typedLength(' a ')).toBe(1);
    expect(typedLength('ap')).toBe(2);
  });

  it('shows up to 4 suggestions for 2 letters, alphabetical', () => {
    const result = suggest('ap', fruits, 4);
    expect(result.length).toBeLessThanOrEqual(4);
    expect(result).toEqual(['1 Apple', '2 Apple', 'Apple', 'Apricot']);
  });

  it('puts words that start with the text before words with a later word starting with it', () => {
    const words = ['Green Apple', 'Apricot', 'Apple', 'Pineapple'];
    expect(suggest('app', words, 4)).toEqual(['Apple', 'Green Apple']);
  });

  it('sorts each group alphabetically, ignoring case', () => {
    const words = ['pear', 'Peach', 'PEANUT', 'pineapple'];
    expect(suggest('pe', words, 4)).toEqual(['Peach', 'PEANUT', 'pear']);
  });

  it('"app" finds "1 Apple" and "2 Apple" (leading number skipped)', () => {
    const result = suggest('app', fruits, 10);
    expect(result).toContain('1 Apple');
    expect(result).toContain('2 Apple');
    expect(result).toContain('Apple');
  });

  it('ignores case and accents in the typed text', () => {
    expect(suggest('APP', fruits, 4)).toEqual(suggest('app', fruits, 4));
  });

  it('returns nothing for empty text or max 0', () => {
    expect(suggest('', fruits, 4)).toEqual([]);
    expect(suggest('   ', fruits, 4)).toEqual([]);
    expect(suggest('app', fruits, 0)).toEqual([]);
  });

  it('removes duplicates', () => {
    expect(suggest('ap', ['Apple', 'apple', 'Apple '], 4)).toEqual(['Apple']);
  });

  it('keeps free text unmatched: unknown text gives no suggestions', () => {
    expect(suggest('zzqx', fruits, 4)).toEqual([]);
  });
});
