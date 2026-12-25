import { describe, expect, it } from 'vitest';
import { editDistance, matchOne, scoreTeam, stem, tokens, type FeudQuestion } from './feudMatch';

/** Fake data only. */
const fruit: FeudQuestion = {
  answers: [
    { text: 'Apple', aliases: ['red apple'] },
    { text: 'Banana', aliases: [] },
    { text: 'Orange', aliases: [] },
    { text: 'Strawberry', aliases: ['strawberries'] },
    { text: 'Grapes', aliases: [] },
    { text: '2 Peaches', aliases: [] },
    { text: 'Watermelon', aliases: [] },
  ],
  offBoard: ['Pear', 'Cherry'],
};

describe('cleaning', () => {
  it('ignores case, accents, punctuation and filler words', () => {
    expect(tokens('  The  BANANA!! ')).toEqual(['banana']);
    expect(tokens('Café')).toEqual(['cafe']);
    expect(matchOne('the Apple.', fruit)).toBe(0);
  });
  it('handles plurals and stems', () => {
    expect(stem('feet')).toBe('foot');
    expect(stem('oranges')).toBe(stem('orange'));
    expect(matchOne('oranges', fruit)).toBe(2);
  });
  it('turns leading ordinals into numbers', () => {
    expect(tokens('first apple')).toEqual(['1', stem('apple')]);
    expect(tokens('2nd apple')).toEqual(['2', stem('apple')]);
    expect(tokens('III apple')).toEqual(['3', stem('apple')]);
  });
});

describe('spelling tolerance', () => {
  it('counts a swapped neighbour as one edit', () => {
    expect(editDistance('abcd', 'abdc')).toBe(1);
  });
  it('is exact for 3 letters or fewer', () => {
    const q: FeudQuestion = { answers: [{ text: 'Cat', aliases: [] }], offBoard: [] };
    expect(matchOne('cat', q)).toBe(0);
    expect(matchOne('cut', q)).toBeNull();
  });
  it('allows one edit for 4 to 7 letters', () => {
    expect(matchOne('banan', fruit)).toBe(1);
    expect(matchOne('bnnn', fruit)).toBeNull();
    expect(matchOne('orange', fruit)).toBe(2);
  });
  it('allows two edits for 8 or more letters', () => {
    expect(matchOne('watermelno', fruit)).toBe(6);
    expect(matchOne('wotermalon', fruit)).toBe(6);
    expect(matchOne('strawbery', fruit)).toBe(3);
  });
  it('needs the same first letter on short words', () => {
    // A missing first letter is allowed on a 5-letter word.
    expect(matchOne('pple', fruit)).toBe(0);
    // A different first letter is not allowed on a 4-letter word.
    const q: FeudQuestion = { answers: [{ text: 'Rose', aliases: [] }], offBoard: [] };
    expect(matchOne('rose', q)).toBe(0);
    expect(matchOne('hose', q)).toBeNull();
  });
});

describe('aliases', () => {
  it('matches any alias', () => {
    expect(matchOne('red apple', fruit)).toBe(0);
    expect(matchOne('strawberries', fruit)).toBe(3);
  });
});

describe('numbers', () => {
  it('requires equal numbers', () => {
    expect(matchOne('2 peaches', fruit)).toBe(5);
    expect(matchOne('3 peaches', fruit)).toBeNull();
    expect(matchOne('two peaches', fruit)).toBe(5);
  });
  it('matches a bare name to a numbered answer only when unique', () => {
    expect(matchOne('peach', fruit)).toBe(5);
    const two: FeudQuestion = {
      answers: [
        { text: '1 Plum', aliases: [] },
        { text: '2 Plum', aliases: [] },
      ],
      offBoard: [],
    };
    expect(matchOne('plum', two)).toBeNull();
  });
});

describe('off-board look-alikes', () => {
  it('is no match when closer to an off-board word', () => {
    const q: FeudQuestion = {
      answers: [{ text: 'Lion', aliases: [] }],
      offBoard: ['Lions den'],
    };
    expect(matchOne('lion', q)).toBe(0);
    const q2: FeudQuestion = {
      answers: [{ text: 'Grapes', aliases: [] }],
      offBoard: ['Grapefruit', 'Grape'],
    };
    expect(matchOne('grape', q2)).toBeNull();
  });
});

describe('scoreTeam', () => {
  it('scores by real rank, whatever box was used', () => {
    const a = scoreTeam(['apple', 'banana'], fruit);
    const b = scoreTeam(['banana', 'apple'], fruit);
    expect(a.total).toBe(36);
    expect(b.total).toBe(36);
    expect(a.rows[0]).toMatchObject({ result: 'Apple', rank: 1, points: 20 });
    expect(b.rows[1]).toMatchObject({ result: 'Apple', rank: 1, points: 20 });
  });
  it('marks repeats as duplicate and scores them 0', () => {
    const s = scoreTeam(['apple', 'red apple', 'APPLE'], fruit);
    expect(s.total).toBe(20);
    expect(s.rows.map((r) => r.result)).toEqual(['Apple', 'duplicate', 'duplicate']);
    expect(s.rows[1].points).toBe(0);
  });
  it('handles blank and symbol-only boxes', () => {
    const s = scoreTeam(['', '   ', '!!!', '???', 'banana'], fruit);
    expect(s.rows.slice(0, 4).every((r) => r.result === 'no match' && r.points === 0)).toBe(true);
    expect(s.total).toBe(16);
  });
  it('accepts a custom points scale', () => {
    expect(scoreTeam(['apple'], fruit, [100, 50]).total).toBe(100);
  });
  it('scores 30 teams x 10 boxes in under 500 ms', () => {
    const boxes = ['apple', 'banan', 'oranges', 'strawbery', 'grap', '2 peach', 'watermelno', 'pear', 'xyz', 'apple'];
    const start = performance.now();
    for (let t = 0; t < 30; t++) scoreTeam(boxes, fruit);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
