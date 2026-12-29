import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import type { WithId } from '../team-page/teamPageData';
import VerseResult from './VerseResult';
import { FAKE_VERSES, lockVerse, openVerse, overruleVerse, submitVerse, type VerseItem } from './verseData';

// T125 (#314): the verse result on the leader's phone. Fake verses only.
const EVENT = 'verse-result-test';
const base = 'events/' + EVENT;
const [RUTH] = FAKE_VERSES;

let db: Db;

function makeTeam(n: number): Team {
  return {
    color: 'red',
    number: n,
    teamNumber: n,
    packetNumber: n,
    name: 'Team ' + n + ' Red',
    code: 'CODE' + n,
    leaderGuestId: null,
    createdAt: n,
  };
}
const team1: WithId<Team> = { ...makeTeam(1), id: 't1' };

function answerOf(verse: VerseItem, changes: Partial<VerseItem> = {}) {
  const { book, chapter, verse: number } = { ...verse, ...changes };
  return { book, chapter, verse: number };
}

beforeEach(async () => {
  localStorage.clear();
  db = createMemoryDb();
  await db.set(base + '/content/verse', FAKE_VERSES);
  await db.set(base + '/teams', { t1: makeTeam(1) });
});

async function show() {
  render(<VerseResult team={team1} eventId={EVENT} db={db} />);
  return screen.findByTestId('verse-result');
}

function card() {
  const result = screen.getByTestId('verse-result');
  return {
    result,
    word: within(result).getByTestId('verse-result-word').textContent,
    points: within(result).queryByTestId('verse-result-points')?.textContent ?? null,
    yours: within(result).queryByTestId('verse-your-reference')?.textContent ?? null,
    correct: within(result).queryByTestId('verse-right-reference')?.textContent ?? null,
  };
}

describe('verse result card on the leader phone (T125)', () => {
  it('exact answer: green, "Correct!", the points, your answer and the correct answer', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH), EVENT);
    await lockVerse(db, EVENT);
    const result = await show();
    expect(result).toHaveClass('is-correct');
    expect(result).toHaveAttribute('role', 'status');
    expect(card()).toMatchObject({ word: 'Correct!', points: '+10 points', yours: 'Ruth 1:1', correct: 'Ruth 1:1' });
  });

  it('close answer: amber, "Close!" and 7 points', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH, { verse: 3 }), EVENT);
    await lockVerse(db, EVENT);
    const result = await show();
    expect(result).toHaveClass('is-close');
    expect(card()).toMatchObject({ word: 'Close!', points: '+7 points', yours: 'Ruth 1:3', correct: 'Ruth 1:1' });
  });

  it('wrong answer: neutral, never red, "Not correct" and 2 points', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH, { verse: 9 }), EVENT);
    await lockVerse(db, EVENT);
    const result = await show();
    expect(result).toHaveClass('is-neutral');
    expect(result.className).not.toMatch(/red/);
    expect(card()).toMatchObject({ word: 'Not correct', points: '+2 points', yours: 'Ruth 1:9', correct: 'Ruth 1:1' });
  });

  it('no answer: neutral, "No answer", 0 points, and no correct answer, as before', async () => {
    await openVerse(db, EVENT);
    await lockVerse(db, EVENT);
    const result = await show();
    expect(result).toHaveClass('is-neutral');
    expect(card()).toMatchObject({ word: 'No answer', points: '+0 points', yours: 'No answer', correct: null });
    expect(result).not.toHaveTextContent('Correct answer');
    expect(result).not.toHaveTextContent('Ruth');
  });

  it('has separate parts from top to bottom: title, result with points, then the labelled answers', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH, { verse: 3 }), EVENT);
    await lockVerse(db, EVENT);
    const result = await show();
    const title = within(result).getByText('Unscramble the verse');
    const outcome = result.querySelector('.verse-result-outcome')!;
    const answers = result.querySelector('.verse-result-answers')!;
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(title, outcome)).toBe(true);
    expect(after(outcome, answers)).toBe(true);
    const labels = [...answers.querySelectorAll('.verse-result-label')].map((el) => el.textContent);
    expect(labels).toEqual(['Your answer', 'Correct answer']);
    expect(answers.children).toHaveLength(2);
  });

  it('shows nothing of the correct answer before the verse is scored', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH, { verse: 3 }), EVENT);
    // Locked, but the scoring has not written the entry yet.
    await db.set(base + '/games/verse/status', 'locked');
    const result = await show();
    expect(card()).toMatchObject({ word: 'Checking the answers…', points: null, correct: null });
    expect(result).not.toHaveTextContent('Correct answer');
    expect(result).not.toHaveTextContent('Ruth 1:1');
    expect(result).toHaveClass('is-neutral');
  });

  it('follows a changed score by itself, with the right color', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH, { verse: 9 }), EVENT);
    await lockVerse(db, EVENT);
    const result = await show();
    expect(result).toHaveClass('is-neutral');

    await act(async () => void (await overruleVerse(db, 't1', true, EVENT)));
    await waitFor(() => expect(screen.getByTestId('verse-result')).toHaveClass('is-correct'));
    expect(card()).toMatchObject({ word: 'Correct!', points: '+10 points' });

    await act(async () => void (await overruleVerse(db, 't1', false, EVENT)));
    await waitFor(() => expect(screen.getByTestId('verse-result')).toHaveClass('is-neutral'));
    expect(card()).toMatchObject({ word: 'Not correct', points: '+2 points' });

    await act(async () => void (await overruleVerse(db, 't1', null, EVENT)));
    await waitFor(() => expect(screen.getByTestId('verse-result-word')).toHaveTextContent('Not correct'));
  });

  it('shows 0 points when the verse entry was undone', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH), EVENT);
    await lockVerse(db, EVENT);
    await show();
    const entry = (await db.get<ScoreEntry>(base + '/scoreLog/verse-t1'))!;
    await act(async () => void (await db.set(base + '/scoreLog/verse-t1', { ...entry, undone: true })));
    await waitFor(() => expect(screen.getByTestId('verse-result-points')).toHaveTextContent('+0 points'));
  });

  it('uses a short transition, and none with "reduce motion"', () => {
    const css = readFileSync('src/features/verse-panel/verse-panel.css', 'utf8');
    expect(css).toMatch(/\.verse-result-outcome \{[^}]*animation: verse-result-in/);
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(reduced).toMatch(/animation: none/);
    expect(css.slice(css.indexOf('.verse-result {'))).not.toMatch(/--red-/);
  });
});
