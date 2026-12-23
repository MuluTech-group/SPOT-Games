import { describe, expect, it } from 'vitest';
import { emojiCount, emojiWeight, layoutEmojis } from './emojiLayout';

// Made-up emoji rows only.
const E = ['🍎', '🍌', '🍇', '🍓', '🍍', '🍉', '🥝', '🍒', '🍋', '🍊', '🍑', '🥥'];
const plain = (n: number) => E.slice(0, n).join('');
const spaced = (n: number) => E.slice(0, n).join(' ');
const grouped = (n: number) => {
  const out: string[] = [];
  for (let i = 0; i < n; i += 3) out.push(E.slice(i, Math.min(i + 3, n)).join(''));
  return out.join(' ');
};

describe('emoji projector layout (T43)', () => {
  it('counts graphemes, not code units, and counts a space as about a quarter', () => {
    expect(emojiCount('👨‍👩‍👧🍎')).toBe(2);
    expect(emojiCount('👍🏽👍🏽')).toBe(2);
    expect(emojiWeight(plain(3))).toBe(3);
    expect(emojiWeight(spaced(3))).toBe(3.5);
  });

  it('keeps rows of up to 8 emojis on one line', () => {
    for (const make of [plain, spaced, grouped]) {
      for (const n of [3, 6, 8]) {
        const l = layoutEmojis(make(n));
        expect(l.rows).toEqual([make(n)]);
      }
    }
    expect(layoutEmojis(spaced(6)).count).toBe(7.25);
    expect(layoutEmojis(grouped(6)).count).toBe(6.25);
  });

  it('splits rows of more than 8 emojis into two balanced lines', () => {
    for (const make of [plain, spaced, grouped]) {
      const l = layoutEmojis(make(12));
      expect(l.rows).toHaveLength(2);
      expect(l.rows.map(emojiCount).reduce((a, b) => a + b, 0)).toBe(12);
      expect(l.count).toBeLessThanOrEqual(7.25);
      expect(l.rows.join('').replace(/\s/g, '')).toBe(plain(12));
    }
    // Groups stay together when the row has spaces.
    expect(layoutEmojis(grouped(12)).rows).toEqual([grouped(12).split(' ').slice(0, 2).join(' '), grouped(12).split(' ').slice(2).join(' ')]);
    expect(layoutEmojis(plain(9)).rows).toHaveLength(2);
  });

  it('never returns a count below 1', () => {
    expect(layoutEmojis('').count).toBe(1);
    expect(layoutEmojis('   ').count).toBe(1);
  });
});
