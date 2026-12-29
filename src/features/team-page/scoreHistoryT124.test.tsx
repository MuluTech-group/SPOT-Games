import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { computeTotals } from '../../lib/domain/score';
import type { ScoreEntry } from '../../lib/domain/types';
import ScoreHistory from './ScoreHistory';
import { formatPoints, scoreCalculation } from './scoreCalculation';

const EVENT = 'e310';
const entry = (teamId: string, points: number, at: number, activityId: string, reason: string, more: Partial<ScoreEntry> = {}): ScoreEntry => ({
  teamId, points, at, activityId, reason, categoryId: 'games', byRole: 'host', undone: false, undoOf: null, ...more,
});

const log: Record<string, ScoreEntry> = {
  'early-a': entry('a', 5, 1, 'early-arrival', 'Early arrival: place 4'),
  'verse-a': entry('a', 7, 2, 'verse-close', 'Verse: close'),
  e1: entry('a', 2, 10, 'emoji-easy', 'Emoji easy [emoji:q1]'),
  e1s: entry('a', 3, 10, 'emoji-speed', 'Emoji speed bonus [emoji:q1]'),
  // Only the other team was right.
  e2: entry('b', 5, 20, 'emoji-hard', 'Emoji hard [emoji:q2]'),
  // Scored again by the host: 20 was undone, 34 counts.
  'feud-f1-a': entry('a', 20, 30, 'family-feud', 'Family Feud: Secret text [feud:f1]', { undone: true }),
  u1: entry('a', 20, 31, 'family-feud', 'Undo: Family Feud: Secret text [feud:f1]', { undone: true, undoOf: 'feud-f1-a' }),
  'feud-f1-a-r1': entry('a', 34, 31, 'family-feud', 'Family Feud: Secret text [feud:f1] (rescored)'),
  'feud-f2-a': entry('a', 0, 40, 'family-feud', 'Family Feud: Secret text two [feud:f2]'),
  m1: entry('a', -4, 50, 'manual', 'Late to the table'),
};

const calc = (teamId = 'a', more = {}) => scoreCalculation(log, teamId, { emojiPlayedAt: { q1: 10, q2: 20, q3: 25 }, verseMissed: true, ...more });

describe('score calculation (#310)', () => {
  it('has a row for every played question, also with 0, in the order they were played', () => {
    const emoji = calc().find((g) => g.id === 'emoji')!;
    expect(emoji.rows.map((r) => [r.label, r.points])).toEqual([['Question 1', 5], ['Question 2', 0], ['Question 3', 0]]);
    expect(emoji.rows[0].question).toMatchObject({ base: 2, bonus: 3 });
    expect(emoji.points).toBe(5);
  });

  it('crosses out undone entries, leaves out the undo entries, and never shows question texts', () => {
    const feud = calc().find((g) => g.id === 'family-feud')!;
    expect(feud.rows.map((r) => [r.label, r.points, Boolean(r.undone)])).toEqual([
      ['Question 1', 34, false],
      ['Question 1', 20, true],
      ['Question 2', 0, false],
    ]);
    expect(feud.points).toBe(34);
    expect(JSON.stringify(calc())).not.toContain('Secret');
  });

  it('adds up to the total of the leaderboard for every team', () => {
    const totals = computeTotals(log);
    for (const team of ['a', 'b', 'nobody']) {
      expect(calc(team).reduce((s, g) => s + g.points, 0)).toBe(totals[team] ?? 0);
    }
  });

  it('shows a missed verse as 0 only when the team missed it', () => {
    expect(calc('b').find((g) => g.id === 'verse')?.rows).toEqual([{ key: 'verse', label: 'No answer', points: 0 }]);
    expect(calc('b', { verseMissed: false }).find((g) => g.id === 'verse')).toBeUndefined();
  });

  it('has nothing before the first points', () => {
    expect(scoreCalculation(null, 'a')).toEqual([]);
  });

  it('writes a plus or a minus, and 0 alone', () => {
    expect([5, 0, -4].map(formatPoints)).toEqual(['+5', '0', '\u22124']);
  });
});

describe('score history on the phone (#310)', () => {
  it('shows how each question was scored, the total, and the bonus round apart', async () => {
    const db = createMemoryDb();
    await db.set('events/' + EVENT, {
      settings: { bonusPoints: { right: 3, wrong: 1 } },
      games: {
        emoji: { playedAt: { q1: 10, q2: 20, q3: 25 } },
        verse: { status: 'locked' },
        bonus: { status: 'done', roundId: 'r1', scores: { roundId: 'r1', teams: { a: { right: 4, wrong: 2, score: 10 } } } },
      },
      submissions: {
        emoji: { q2: { a: { choice: 'B', at: 15 } } },
        'family-feud': {
          f1: { a: { boxes: ['x', 'y'], result: { rows: [{ box: 0, result: 'match', points: 20 }, { box: 1, result: 'match', points: 14 }], total: 34 } } },
          f2: { a: { boxes: ['z'], result: { rows: [{ box: 0, result: 'none', points: 0 }], total: 0 } } },
        },
      },
    });
    render(<ScoreHistory db={db} eventId={EVENT} teamId="a" scoreLog={log} />);
    const emoji = await screen.findByTestId('score-group-emoji');
    const row = (group: HTMLElement, i: number) => within(group).getAllByRole('listitem', { hidden: true })[i];
    expect(row(emoji, 0)).toHaveTextContent('Question 1Correct +2, speed bonus +3+5');
    expect(row(emoji, 1)).toHaveTextContent('Question 2Wrong answer0');
    expect(row(emoji, 2)).toHaveTextContent('Question 3No answer0');
    const feud = screen.getByTestId('score-group-family-feud');
    expect(row(feud, 0)).toHaveTextContent('Question 120 + 14+34');
    expect(row(feud, 1)).toHaveTextContent('undone, not counted');
    expect(row(feud, 2)).toHaveTextContent('Question 2No right answers0');
    expect(screen.getByTestId('score-group-early-arrival')).toHaveTextContent('Place 4');
    expect(screen.getByTestId('score-group-other')).toHaveTextContent('Late to the table\u22124');
    expect(screen.getByTestId('score-history-total')).toHaveTextContent('Total47');
    const bonus = screen.getByTestId('score-group-bonus');
    expect(bonus).toHaveTextContent('Bonus round+10');
    expect(bonus).toHaveTextContent('2 × \u22121\u22122');
    expect(bonus).toHaveTextContent('not in your total');
  });
});
