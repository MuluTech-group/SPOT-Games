import { describe, expect, it } from 'vitest';
import { repeatedBoxes, repeatKey, repeatsMessage } from './feudRepeats';

describe('repeated answers (#259)', () => {
  it('ignores upper case, spaces, accents and punctuation, but not numbers or letters', () => {
    expect(repeatKey(' Fáke-Apple! ')).toBe(repeatKey('fake apple'));
    expect(repeatKey('1 Fake')).not.toBe(repeatKey('2 Fake'));
    expect(repeatKey('ሰላም')).not.toBe(repeatKey('ሰላ'));
    expect(repeatKey(' ?! ')).toBe('');
  });

  it('groups the boxes and never counts empty ones', () => {
    expect(repeatedBoxes(['', ' ', 'a', 'B', 'A', 'b.', 'a'])).toEqual([[2, 4, 6], [3, 5]]);
    expect(repeatedBoxes(['a', 'b', '', ''])).toEqual([]);
    expect(repeatsMessage([[2, 4, 6], [3, 5]])).toContain('Boxes 3, 5 and 7 have the same answer. Boxes 4 and 6 have');
  });
});
