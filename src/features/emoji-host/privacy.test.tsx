import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { FAKE_EMOJI_QUESTIONS } from './emojiData';
import { lockQuestion, nextQuestion, openQuestion, revealQuestion, submitAnswer } from './emojiGame';
import EmojiPanel from '../emoji-panel';

// T21: emoji answers stay off the leader phones. Fake data only.
const EVENT = 'emoji-privacy-test';
const base = 'events/' + EVENT;

let db: Db;
let teamIds: string[];

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await db.set(base + '/scoreLog', null);
});

const team = (i: number) => ({
  id: teamIds[i],
  color: 'blue',
  number: i + 1,
  name: 'Team ' + (i + 1),
  code: 'AAAAA' + i,
  leaderGuestId: null,
  createdAt: 0,
});

/** Wraps a db and records every path it reads (get, subscribe, runTransaction). */
function recordingDb(inner: Db): { db: Db; reads: string[] } {
  const reads: string[] = [];
  const wrapped: Db = {
    ...inner,
    get: (path) => {
      reads.push(path);
      return inner.get(path);
    },
    subscribe: (path, listener) => {
      reads.push(path);
      return inner.subscribe(path, listener);
    },
    runTransaction: (path, updater) => {
      reads.push(path);
      return inner.runTransaction(path, updater);
    },
    set: (path, value) => inner.set(path, value),
    update: (path, values) => inner.update(path, values),
    push: (path, value) => inner.push(path, value),
    subscribeConnection: (listener) => inner.subscribeConnection(listener),
    now: () => inner.now(),
  };
  return { db: wrapped, reads };
}

const underContent = (path: string) => /(^|\/)content(\/|$)/.test(path);

async function publicState(): Promise<Record<string, unknown>> {
  return (await db.get<Record<string, unknown>>(base + '/games/emoji')) ?? {};
}

describe('T21 leader panel never reads content/', () => {
  it('records no read under content/ while the panel loads, answers, locks and sees the reveal', async () => {
    const user = userEvent.setup();
    await openQuestion(db, EVENT, 'fake-1');
    const rec = recordingDb(db);
    render(<EmojiPanel team={team(0)} eventId={EVENT} db={rec.db} />);
    const group = await screen.findByRole('group', { name: 'Answers' });
    await user.click(within(group).getAllByRole('button')[0]);
    await user.click(screen.getByRole('button', { name: 'Submit answer A' }));
    expect(await screen.findByText('Your answer is in.')).toBeInTheDocument();
    await act(async () => {
      await lockQuestion(db, EVENT);
    });
    expect(await screen.findByTestId('emoji-panel-locked')).toHaveTextContent('Answers locked. Watch the big screen.');
    await act(async () => {
      await lockQuestion(db, EVENT);
      await revealQuestion(db, EVENT);
    });
    await screen.findByTestId('emoji-panel-result');

    expect(rec.reads.length).toBeGreaterThan(0);
    expect(rec.reads.filter(underContent)).toEqual([]);
  });

  it('reads only its own team answer, not the other teams answers', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[1], 'B')).toBe('saved');
    const rec = recordingDb(db);
    render(<EmojiPanel team={team(0)} eventId={EVENT} db={rec.db} />);
    await screen.findByRole('group', { name: 'Answers' });

    const own = base + '/submissions/emoji/fake-1/' + teamIds[0];
    const submissionReads = rec.reads.filter((p) => p.includes('/submissions/'));
    expect(submissionReads.length).toBeGreaterThan(0);
    for (const p of submissionReads) expect([own, base + '/submissions/emoji/_none/_none']).toContain(p);
    // The game state the panel subscribes to holds no team answers.
    const state = await publicState();
    expect(state).not.toHaveProperty('answers');
    expect(await db.get(base + '/submissions/emoji/fake-1/' + teamIds[1])).toMatchObject({ choice: 'B' });
  });
});

describe('T21 public game state', () => {
  it('has the public question without answer or reference before the reveal', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    let state = await publicState();
    expect(state.question).toEqual({
      id: 'fake-1',
      emojis: '1',
      level: 'easy',
      options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' },
    });
    const text = JSON.stringify(state);
    expect(text).not.toContain('"answer"');
    expect(text).not.toContain('"reference"');
    expect(text).not.toContain('Fake 1:1');

    await lockQuestion(db, EVENT);
    state = await publicState();
    expect(JSON.stringify(state)).not.toContain('"answer"');
    expect(JSON.stringify(state)).not.toContain('"reference"');
  });

  it('gets the answer and the reference on reveal', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    await lockQuestion(db, EVENT);
    await revealQuestion(db, EVENT);
    const state = await publicState();
    expect(state.question).toMatchObject({ id: 'fake-1', answer: 'A', reference: 'Fake 1:1' });
  });

  it('drops the previous answer and reference when the next question is opened', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    await lockQuestion(db, EVENT);
    await revealQuestion(db, EVENT);
    await nextQuestion(db, EVENT);
    await openQuestion(db, EVENT, 'fake-2');
    const text = JSON.stringify(await publicState());
    expect(text).toContain('fake-2');
    expect(text).not.toContain('"answer"');
    expect(text).not.toContain('"reference"');
  });

  it('the leader panel shows the answer only after the reveal', async () => {
    await openQuestion(db, EVENT, 'fake-2'); // answer B
    render(<EmojiPanel team={team(0)} eventId={EVENT} db={db} />);
    await screen.findByRole('group', { name: 'Answers' });
    expect(screen.queryByTestId('emoji-panel-result')).not.toBeInTheDocument();
    await act(async () => {
      await lockQuestion(db, EVENT);
      await revealQuestion(db, EVENT);
    });
    const result = await screen.findByTestId('emoji-panel-result');
    expect(result).toHaveTextContent('Answer: B. Fake B');
  });
});
