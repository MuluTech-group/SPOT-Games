import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { db as appDb, EVENT_ID as APP_EVENT_ID } from '../../lib/db';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { FAKE_EMOJI_QUESTIONS, PRACTICE_EMOJI_QUESTION, PRACTICE_ID, PRACTICE_LABEL } from './emojiData';
import {
  endPractice,
  lockQuestion,
  nextQuestion,
  openQuestion,
  revealQuestion,
  startAnswers,
  startGame,
  startPractice,
  submitAnswer,
} from './emojiGame';
import EmojiHostPage, { EmojiProjectorView } from './index';
import EmojiPanel from '../emoji-panel';

const EVENT = 'emoji-practice-test';
const base = 'events/' + EVENT;
const practiceAnswers = base + '/submissions/emoji/' + PRACTICE_ID;

let db: Db;
let teamIds: string[];

async function setup() {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await db.set(base + '/scoreLog', null);
}

async function log(): Promise<Record<string, ScoreEntry>> {
  return (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
}

async function game(): Promise<Record<string, unknown>> {
  return (await db.get<Record<string, unknown>>(base + '/games/emoji')) ?? {};
}

async function unlockStaff() {
  const hash = await hashPin('2468');
  await appDb.update('events/' + APP_EVENT_ID + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

beforeEach(setup);

describe('emoji practice question', () => {
  it('a full practice round writes no score entry and does not mark anything revealed', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A');
    await lockQuestion(db, EVENT);
    await revealQuestion(db, EVENT);
    await nextQuestion(db, EVENT);
    await db.update(base + '/games/emoji', { status: 'closed' });
    const before = await log();
    expect(Object.keys(before).length).toBeGreaterThan(0);
    const contentBefore = await db.get(base + '/content/emoji');

    const t0 = db.now();
    expect((await startPractice(db, EVENT, t0)).ok).toBe(true);
    expect((await game()).currentQuestionId).toBe(PRACTICE_ID);
    expect((await startAnswers(db, EVENT, t0 + 5000)).ok).toBe(true);
    await submitAnswer(db, EVENT, PRACTICE_ID, teamIds[0], PRACTICE_EMOJI_QUESTION.answer, () => t0 + 6000);
    await submitAnswer(db, EVENT, PRACTICE_ID, teamIds[1], 'A', () => t0 + 6500);
    expect(await db.get(practiceAnswers + '/' + teamIds[0])).not.toBeNull();
    await lockQuestion(db, EVENT, t0 + 7000);
    const r = await revealQuestion(db, EVENT, t0 + 8000);
    expect(r.ok).toBe(true);
    expect((await game()).status).toEqual({ status: 'revealed', state: 'open' });

    expect(await log()).toEqual(before);
    expect(await db.get(base + '/games/emoji/revealed/' + PRACTICE_ID)).toBeNull();
    expect(await db.get(base + '/content/emoji')).toEqual(contentBefore);
  });

  it('after practice, Start game continues with the first unplayed real question', async () => {
    const t0 = db.now();
    await openQuestion(db, EVENT, 'fake-1', t0);
    await lockQuestion(db, EVENT, t0 + 1000);
    await revealQuestion(db, EVENT, t0 + 2000);
    await db.update(base + '/games/emoji', { status: 'closed' });

    await startPractice(db, EVENT, t0 + 3000);
    await startAnswers(db, EVENT, t0 + 8000);
    await lockQuestion(db, EVENT, t0 + 9000);
    await revealQuestion(db, EVENT, t0 + 10000);
    await nextQuestion(db, EVENT, t0 + 11000);
    let g = await game();
    expect(g.status).toBe('closed');
    expect(g.currentQuestionId).toBe('fake-2');
    expect(g.practice ?? null).toBeNull();
    await startGame(db, EVENT, t0 + 12000);
    g = await game();
    expect(g.status).toEqual({ status: 'countdown', state: 'open' });
    expect(g.currentQuestionId).toBe('fake-2');

    // Play fake-2 and then Start game straight from revealed practice moves to fake-3.
    await startAnswers(db, EVENT, t0 + 17000);
    await lockQuestion(db, EVENT, t0 + 18000);
    await revealQuestion(db, EVENT, t0 + 19000);
    await db.update(base + '/games/emoji', { status: 'closed' });
    await startPractice(db, EVENT, t0 + 20000);
    await startAnswers(db, EVENT, t0 + 25000);
    await lockQuestion(db, EVENT, t0 + 26000);
    await revealQuestion(db, EVENT, t0 + 27000);
    await startGame(db, EVENT, t0 + 28000);
    g = await game();
    expect(g.status).toEqual({ status: 'countdown', state: 'open' });
    expect(g.currentQuestionId).toBe('fake-3');
  });

  it('practice can run twice in a row and starts empty each time', async () => {
    const t0 = db.now();
    await startPractice(db, EVENT, t0);
    await startAnswers(db, EVENT, t0 + 5000);
    await submitAnswer(db, EVENT, PRACTICE_ID, teamIds[0], 'C', () => t0 + 6000);
    await lockQuestion(db, EVENT, t0 + 7000);
    await revealQuestion(db, EVENT, t0 + 8000);
    await endPractice(db, EVENT, t0 + 9000);
    expect(await db.get(practiceAnswers + '/' + teamIds[0])).not.toBeNull();

    await startPractice(db, EVENT, t0 + 10000);
    expect(await db.get(practiceAnswers)).toBeNull();
    expect((await game()).status).toEqual({ status: 'countdown', state: 'open' });
    // Straight from a revealed practice into a new practice also starts empty.
    await startAnswers(db, EVENT, t0 + 15000);
    await submitAnswer(db, EVENT, PRACTICE_ID, teamIds[1], 'D', () => t0 + 16000);
    await lockQuestion(db, EVENT, t0 + 17000);
    await revealQuestion(db, EVENT, t0 + 18000);
    await startPractice(db, EVENT, t0 + 19000);
    expect(await db.get(practiceAnswers)).toBeNull();
    expect(await log()).toEqual({});
  });

  it('Start practice is refused while a question is open', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    expect((await startPractice(db, EVENT)).ok).toBe(false);
    expect((await game()).currentQuestionId).toBe('fake-1');
  });

  it('the practice label shows on the leader page and the projector view', async () => {
    const t0 = db.now() - 6000;
    await startPractice(db, EVENT, t0);
    await startAnswers(db, EVENT, db.now());
    const team = { id: teamIds[0], ...(await db.get<Team>(base + '/teams/' + teamIds[0]))! };
    const panel = render(<EmojiPanel team={team} eventId={EVENT} db={db} />);
    expect(await screen.findByTestId('emoji-panel-practice')).toHaveTextContent(PRACTICE_LABEL);
    const user = userEvent.setup();
    await user.click(within(panel.container).getByRole('button', { name: /B Fake practice B/ }));
    expect(await db.get(practiceAnswers + '/' + teamIds[0])).not.toBeNull();
    await act(async () => {
      await lockQuestion(db, EVENT);
      await revealQuestion(db, EVENT);
    });
    expect(await screen.findByText('Correct! Practice, no points.')).toBeInTheDocument();
    panel.unmount();

    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    expect(await screen.findByTestId('emoji-screen-practice')).toHaveTextContent(PRACTICE_LABEL);
    expect(screen.getByTestId('emoji-screen-emojis')).toHaveTextContent(PRACTICE_EMOJI_QUESTION.emojis);
  });

  it('the host page shows Start practice while no question is open', async () => {
    const realDb = appDb;
    await realDb.set('events/' + APP_EVENT_ID + '/content/emoji', FAKE_EMOJI_QUESTIONS);
    await unlockStaff();
    render(
      <MemoryRouter>
        <EmojiHostPage db={realDb} eventId={APP_EVENT_ID} />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByTestId('emoji-start-practice'));
    expect(await screen.findByTestId('emoji-practice-label')).toHaveTextContent(PRACTICE_LABEL);
    expect(screen.queryByTestId('emoji-start-practice')).toBeNull();
  });
});
