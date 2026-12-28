import { expect, it } from 'vitest';
import { verseWords } from './verseCheck';

it('treats every kind of apostrophe and hyphen the same', () => {
  expect(verseWords('God’s well\u2010beloved — amen')).toEqual(['gods', 'wellbeloved', 'amen']);
});
