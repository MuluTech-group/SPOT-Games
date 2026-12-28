import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { FAKE_EMOJI_QUESTIONS } from '../emoji-host/emojiData';
import {
  endGame as endEmoji,
  endPractice as endEmojiPractice,
  endTimeEarly as lockEmoji,
  nextQuestion as nextEmoji,
  revealQuestion as revealEmoji,
  startAnswers as startEmojiAnswers,
  startGame as startEmoji,
  startPractice as startEmojiPractice,
} from '../emoji-host/emojiGame';
import { FAKE_FEUD_QUESTIONS } from '../family-feud-host/feudData';
import {
  endPractice as endFeudPractice,
  endTimeEarly as lockFeud,
  nextQuestion as nextFeud,
  revealAllRemaining,
  revealAnswer,
  startAnswers as startFeudAnswers,
  startGame as startFeud,
  startPractice as startFeudPractice,
} from '../family-feud-host/feudGame';
import { closeVerse, lockVerse, openVerse } from '../verse-panel/verseData';
import { EmojiProjectorView } from '../emoji-host';
import EmojiPanel from '../emoji-panel';
import { GamePointsBoxes } from '../../components/GamePointsBoxes';
import { findNextGame } from '../../lib/domain/gamePoints';
import { NextGameLine } from './NextGameLine';
import type { Team } from '../../lib/domain/types';

const EVENT = 'points-t61-test';
const base = 'events/' + EVENT;

let db: Db;
/** After the 5-second countdown. */
const LATER = Date.now() + 60_000;

async function points(gameId: string): Promise<unknown> {
  return db.get(base + '/games/' + gameId + '/points');
}

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
  await db.set(base + '/scoreLog', null);
});

describe('T61 emoji: points in this game and still to win', () => {
  it('are right at the start, do not drop when a question opens, drop after each reveal, and are 0 at the end', async () => {
    // Selected: easy 2, medium 3, hard 5. The extreme question is not selected.
    expect((await startEmoji(db, EVENT)).ok).toBe(true);
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 10 });

    await startEmojiAnswers(db, EVENT, LATER);
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 10 });
    await lockEmoji(db, EVENT, LATER);
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 10 });
    await revealEmoji(db, EVENT, LATER);
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 8 });

    await nextEmoji(db, EVENT, LATER);
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 8 });
    await startEmojiAnswers(db, EVENT, LATER);
    await lockEmoji(db, EVENT, LATER);
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 8 });
    await revealEmoji(db, EVENT, LATER);
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 5 });

    await nextEmoji(db, EVENT, LATER);
    await startEmojiAnswers(db, EVENT, LATER);
    await lockEmoji(db, EVENT, LATER);
    await revealEmoji(db, EVENT, LATER);
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 0 });

    await nextEmoji(db, EVENT, LATER); // last question: ends the game
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 0 });
    expect((await db.get<unknown>(base + '/games/emoji/status'))).toBe('closed');
  });

  it('stores only the two numbers', async () => {
    await startEmoji(db, EVENT);
    const stored = (await points('emoji')) as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(['inGame', 'stillToWin']);
  });

  it('a refresh or a second host device does not change them', async () => {
    await startEmoji(db, EVENT);
    await startEmojiAnswers(db, EVENT, LATER);
    await lockEmoji(db, EVENT, LATER);
    await revealEmoji(db, EVENT, LATER);
    const before = await points('emoji');
    // Second host device taps the same step again, and the first device "refreshes" (reads only).
    await revealEmoji(db, EVENT, LATER);
    await startEmoji(db, EVENT);
    const secondHost = db;
    expect(await secondHost.get(base + '/games/emoji/points')).toEqual(before);
    expect(before).toEqual({ inGame: 10, stillToWin: 8 });
  });

  it('practice does not change them', async () => {
    await startEmoji(db, EVENT);
    await startEmojiAnswers(db, EVENT, LATER);
    await lockEmoji(db, EVENT, LATER);
    await revealEmoji(db, EVENT, LATER);
    const before = await points('emoji');
    expect(before).toEqual({ inGame: 10, stillToWin: 8 });
    // Practice between two questions (after a reveal).
    expect((await startEmojiPractice(db, EVENT)).ok).toBe(true);
    await startEmojiAnswers(db, EVENT, LATER);
    await lockEmoji(db, EVENT, LATER);
    await revealEmoji(db, EVENT, LATER);
    expect(await points('emoji')).toEqual(before);
    await endEmojiPractice(db, EVENT);
    expect(await points('emoji')).toEqual(before);
  });

  it('follow a changed question list at the next step', async () => {
    await startEmoji(db, EVENT);
    await startEmojiAnswers(db, EVENT, LATER);
    const changed = FAKE_EMOJI_QUESTIONS.map((q) => (q.id === 'fake-4' ? { ...q, selected: true } : q));
    await db.set(base + '/content/emoji', changed);
    // Not yet: the list change shows at the next step.
    expect(await points('emoji')).toEqual({ inGame: 10, stillToWin: 10 });
    await lockEmoji(db, EVENT, LATER);
    expect(await points('emoji')).toEqual({ inGame: 17, stillToWin: 17 });
  });
});

describe('T61 Family Feud', () => {
  it('counts the full board of every ready question with its multiplier, drops after the full reveal only', async () => {
    // 5 answers: 20+16+14+12+10 = 72. 8 answers: (20+16+14+12+10+8+6+4) x2 = 180.
    await startFeud(db, EVENT);
    expect(await points('family-feud')).toEqual({ inGame: 252, stillToWin: 252 });
    await startFeudAnswers(db, EVENT, LATER);
    await lockFeud(db, EVENT, LATER);
    await revealAnswer(db, EVENT, 3);
    expect(await points('family-feud')).toEqual({ inGame: 252, stillToWin: 252 });
    await revealAllRemaining(db, EVENT, LATER);
    expect(await points('family-feud')).toEqual({ inGame: 252, stillToWin: 180 });
    await nextFeud(db, EVENT, LATER);
    await startFeudAnswers(db, EVENT, LATER);
    await lockFeud(db, EVENT, LATER);
    await revealAllRemaining(db, EVENT, LATER);
    expect(await points('family-feud')).toEqual({ inGame: 252, stillToWin: 0 });
    await nextFeud(db, EVENT, LATER);
    expect(await points('family-feud')).toEqual({ inGame: 252, stillToWin: 0 });
  });

  it('practice does not change them, and a second reveal does not change them', async () => {
    await startFeud(db, EVENT);
    await startFeudAnswers(db, EVENT, LATER);
    await lockFeud(db, EVENT, LATER);
    await revealAllRemaining(db, EVENT, LATER);
    const before = await points('family-feud');
    expect(before).toEqual({ inGame: 252, stillToWin: 180 });
    await revealAllRemaining(db, EVENT, LATER);
    expect(await points('family-feud')).toEqual(before);
    expect((await startFeudPractice(db, EVENT)).ok).toBe(true);
    await startFeudAnswers(db, EVENT, LATER);
    await lockFeud(db, EVENT, LATER);
    await revealAnswer(db, EVENT, 1);
    await revealAllRemaining(db, EVENT, LATER);
    expect(await points('family-feud')).toEqual(before);
    await endFeudPractice(db, EVENT);
    expect(await points('family-feud')).toEqual(before);
  });

  it('speed bonuses are not included', async () => {
    await startFeud(db, EVENT);
    await db.set(base + '/scoreLog/speed-1', {
      teamId: 'x', points: 3, categoryId: 'games', activityId: 'family-feud-speed', reason: 'speed', at: 1, byRole: 'host', undone: false, undoOf: null,
    });
    await startFeudAnswers(db, EVENT, LATER);
    expect(await points('family-feud')).toEqual({ inGame: 252, stillToWin: 252 });
  });
});

describe('T61 verse', () => {
  it('is 10 while open and 0 once the points are given', async () => {
    await openVerse(db, EVENT);
    expect(await points('verse')).toEqual({ inGame: 10, stillToWin: 10 });
    await lockVerse(db, EVENT);
    expect(await points('verse')).toEqual({ inGame: 10, stillToWin: 0 });
    await openVerse(db, EVENT);
    expect(await points('verse')).toEqual({ inGame: 10, stillToWin: 10 });
    await closeVerse(db, EVENT);
    expect(await points('verse')).toEqual({ inGame: 10, stillToWin: 0 });
  });
});

describe('T61 display', () => {
  it('shows the two boxes and "plus speed bonuses" on the big screen and the phone', async () => {
    await startEmoji(db, EVENT);
    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    await waitFor(() => expect(screen.getByTestId('game-points-in-game')).toHaveTextContent('10'));
    expect(screen.getByTestId('game-points-still')).toHaveTextContent('Still to win10');
    expect(screen.getByTestId('game-points-note')).toHaveTextContent('plus speed bonuses');
  });

  it('shows the boxes on a team phone', async () => {
    await startEmoji(db, EVENT);
    const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
    const id = Object.keys(teams)[0];
    render(<EmojiPanel team={{ ...teams[id], id }} eventId={EVENT} db={db} />);
    await waitFor(() => expect(screen.getByTestId('game-points')).toBeInTheDocument());
    expect(screen.getByTestId('game-points-in-game')).toHaveTextContent('Points in this game10');
  });

  it('renders nothing before the host wrote the numbers', async () => {
    const { container } = render(<GamePointsBoxes db={db} eventId={EVENT} gameId="emoji" place="phone" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelector('[data-testid="game-points"]')).toBeNull();
  });
});

describe('T61 next game between games', () => {
  it('names the next game that is not finished, in night plan order', async () => {
    expect(await findNextGame(db, EVENT)).toEqual({ id: 'verse', name: 'Unscramble the verse', total: 10 });
    await openVerse(db, EVENT);
    await lockVerse(db, EVENT);
    expect(await findNextGame(db, EVENT)).toEqual({ id: 'emoji', name: 'Emoji Bible Puzzles', total: 10 });
    await startEmoji(db, EVENT);
    await startEmojiAnswers(db, EVENT, LATER);
    await lockEmoji(db, EVENT, LATER);
    await revealEmoji(db, EVENT, LATER);
    await endEmoji(db, EVENT, LATER);
    expect(await findNextGame(db, EVENT)).toEqual({ id: 'family-feud', name: 'Family Feud', total: 252 });
  });

  // #217: "Next" never goes back to a game that was skipped.
  const FEUD = { id: 'family-feud', name: 'Family Feud', total: 252 };
  const ended = { status: 'closed', points: { inGame: 10, stillToWin: 0 } };
  const score = (activityId: string, more = {}) => ({ teamId: 'team-01', points: 3, activityId, reason: 'Fake', at: 1, ...more });

  it('skips a verse that was never opened, or that the host closed again', async () => {
    await db.set(base + '/games/emoji', ended);
    expect(await findNextGame(db, EVENT)).toEqual(FEUD);
    await openVerse(db, EVENT);
    await closeVerse(db, EVENT);
    expect(await findNextGame(db, EVENT)).toEqual(FEUD);
    await db.set(base + '/games/family-feud', ended);
    expect(await findNextGame(db, EVENT)).toBeNull();
  });

  it('an old event with scores but no stored points counts those games as played', async () => {
    await db.set(base + '/scoreLog', { a: score('emoji-easy') });
    expect(await findNextGame(db, EVENT)).toEqual(FEUD);
    await db.set(base + '/scoreLog/b', score('family-feud'));
    expect(await findNextGame(db, EVENT)).toBeNull();
    // Undone and manual scores do not count.
    await db.set(base + '/scoreLog', { a: score('emoji-easy', { undone: true }), b: score('manual') });
    expect((await findNextGame(db, EVENT))?.id).toBe('verse');
  });

  it('a game closed early stays next, until a later game was started', async () => {
    // The verse was never opened, and the emoji game was closed before any points were given.
    await db.set(base + '/games/emoji', { status: 'closed', points: { inGame: 10, stillToWin: 5 } });
    expect((await findNextGame(db, EVENT))?.id).toBe('emoji');
    await db.set(base + '/scoreLog', { a: score('emoji-easy') });
    expect((await findNextGame(db, EVENT))?.id).toBe('emoji');
    await db.set(base + '/scoreLog/b', score('family-feud'));
    expect(await findNextGame(db, EVENT)).toBeNull();
  });

  it('practice does not count as started, and another night plan order works', async () => {
    await startFeudPractice(db, EVENT);
    expect((await findNextGame(db, EVENT))?.id).toBe('verse');
    await endFeudPractice(db, EVENT);
    expect((await findNextGame(db, EVENT))?.id).toBe('verse');

    await db.set(base + '/settings/nightPlan', [
      { id: 'family-feud', name: 'Family Feud', path: '/host/family-feud' },
      { id: 'verse', name: 'Verse', path: '/host/verse' },
      { id: 'emoji', name: 'Emoji', path: '/host/emoji' },
    ]);
    expect((await findNextGame(db, EVENT))?.id).toBe('family-feud');
    await db.set(base + '/games/verse/status', 'locked');
    expect((await findNextGame(db, EVENT))?.id).toBe('emoji');
  });

  it('the line shows only when there are teams, and follows the scores', async () => {
    const teams = await db.get(base + '/teams');
    await db.set(base + '/teams', null);
    render(<NextGameLine db={db} eventId={EVENT} />);
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    expect(screen.queryByTestId('screen-next-game')).not.toBeInTheDocument();
    await act(async () => void (await db.set(base + '/teams', teams)));
    expect(await screen.findByTestId('screen-next-game')).toHaveTextContent('Next: Unscramble the verse, up to 10 points');
    await act(async () => void (await db.set(base + '/scoreLog', { a: score('emoji-easy') })));
    await waitFor(() => expect(screen.getByTestId('screen-next-game')).toHaveTextContent('Next: Family Feud'));
    await act(async () => void (await db.set(base + '/scoreLog/b', score('family-feud'))));
    await waitFor(() => expect(screen.queryByTestId('screen-next-game')).not.toBeInTheDocument());
  });
});
