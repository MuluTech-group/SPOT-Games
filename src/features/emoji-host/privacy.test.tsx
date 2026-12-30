import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { FAKE_EMOJI_QUESTIONS, publicQuestion, readPublicQuestion } from './emojiData';
import { lockQuestion, nextQuestion, openAfterCountdown, openQuestion, revealQuestion, startGame, submitAnswer } from './emojiGame';
import { EmojiProjectorView } from './index';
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

describe('T134 (#338) the meaning is private until the reveal', () => {
  const MEANING = '🍎 Fake private one + 🍌 Fake private two';

  async function outsideContent(): Promise<string> {
    const event = (await db.get<Record<string, unknown>>(base)) ?? {};
    const { content, ...rest } = event;
    expect(JSON.stringify(content)).toContain(MEANING);
    return JSON.stringify(rest);
  }

  it('is missing from the public data before the reveal and present after it', async () => {
    const first = { ...FAKE_EMOJI_QUESTIONS[0], meaning: MEANING };
    const second = { ...FAKE_EMOJI_QUESTIONS[1], meaning: MEANING + ' + 🍇 Fake private three' };
    await db.set(base + '/content/emoji', [first, second]);
    expect(publicQuestion(first)).not.toHaveProperty('meaning');
    expect(JSON.stringify(publicQuestion(first))).not.toContain('Fake private');

    const hidden = async () => {
      const text = await outsideContent();
      expect(text).not.toContain('Fake private');
      expect(text).not.toContain('"meaning"');
      expect(document.body.innerHTML).not.toContain('Fake private');
      const raw = await publicState();
      const read = readPublicQuestion(raw, String(raw.currentQuestionId ?? ''));
      if (read) expect(read).not.toHaveProperty('meaning');
    };

    const t0 = db.now();
    expect((await startGame(db, EVENT, t0)).ok).toBe(true);
    const rec = recordingDb(db);
    render(
      <>
        <EmojiPanel team={team(0)} eventId={EVENT} db={rec.db} />
        <EmojiProjectorView db={db} eventId={EVENT} />
      </>,
    );
    await hidden();

    expect((await openAfterCountdown(db, EVENT, t0 + 5000)).ok).toBe(true);
    await screen.findByTestId('emoji-screen-emojis');
    await hidden();

    await act(async () => {
      await lockQuestion(db, EVENT);
    });
    await hidden();

    await act(async () => {
      expect((await revealQuestion(db, EVENT)).ok).toBe(true);
    });
    const state = await publicState();
    expect(state.question).toMatchObject({ id: 'fake-1', answer: 'A', reference: 'Fake 1:1', meaning: MEANING });
    expect(readPublicQuestion(state, 'fake-1')?.meaning).toBe(MEANING);
    expect(await screen.findByTestId('emoji-screen-answer')).toHaveTextContent('Answer A - ' + MEANING);
    expect(rec.reads.filter(underContent)).toEqual([]);

    await act(async () => {
      expect((await nextQuestion(db, EVENT)).ok).toBe(true);
    });
    expect(JSON.stringify(await publicState())).toContain('fake-2');
    await act(async () => {});
    await hidden();
  });

  it('reveals a question without a meaning without adding the field', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    await lockQuestion(db, EVENT);
    await revealQuestion(db, EVENT);
    expect((await publicState()).question).not.toHaveProperty('meaning');
  });

  it('never reads a stored meaning into the phone before the reveal', () => {
    const q = { ...publicQuestion(FAKE_EMOJI_QUESTIONS[0]), meaning: MEANING };
    for (const status of ['countdown', 'shown', 'open', 'locked', 'closed']) {
      expect(readPublicQuestion({ status, question: q }, 'fake-1')).not.toHaveProperty('meaning');
    }
    expect(readPublicQuestion({ status: 'revealed', question: q }, 'fake-1')?.meaning).toBe(MEANING);
  });
});
