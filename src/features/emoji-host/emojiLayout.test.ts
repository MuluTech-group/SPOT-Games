import { describe, expect, it } from 'vitest';
import { emojiLine, emojiWeight } from './emojiLayout';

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
    expect(emojiWeight('👨‍👩‍👧🍎')).toBe(2);
    expect(emojiWeight('👍🏽👍🏽')).toBe(2);
    expect(emojiWeight(plain(3))).toBe(3);
    expect(emojiWeight(spaced(3))).toBe(3.5);
  });

  it('gives one line in the order it was typed, with the spaces kept, for 1 to 12 emojis', () => {
    for (const make of [plain, spaced, grouped]) {
      for (let n = 1; n <= 12; n++) expect(emojiLine(make(n)).line).toBe(make(n));
    }
    expect(emojiLine('🍎 ➕ 🍌  ➡️  🍇 ➕ 🥝').line).toBe('🍎 ➕ 🍌  ➡️  🍇 ➕ 🥝');
    expect(emojiLine(' 🍎\n🍌 ').line).toBe('🍎 🍌');
    expect(emojiLine(spaced(6)).count).toBe(7.25);
    expect(emojiLine(grouped(6)).count).toBe(6.25);
    expect(emojiLine(plain(11)).count).toBe(11);
  });

  it('never returns a count below 1', () => {
    expect(emojiLine('').count).toBe(1);
    expect(emojiLine('   ').count).toBe(1);
  });
});
