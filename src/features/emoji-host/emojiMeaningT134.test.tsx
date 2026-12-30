import { beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import { checkStoredEmoji } from '../questions/questionLimits';
import { exportEmoji, parseEmojiImport, saveEmojiQuestion } from '../questions/questionsData';
import { FAKE_EMOJI_QUESTIONS, validateEmojiContent, type EmojiQuestion } from './emojiData';
import { lockQuestion, openQuestion, revealQuestion } from './emojiGame';
import EmojiHostPage, { EmojiProjectorView } from './index';

// T134 (#338): the green bar says what each emoji stands for. Fake data only.
const EVENT = 'emoji-meaning-test';
const base = 'events/' + EVENT;
const MEANING = '🍎 Fake one + 🍌 Fake two + 🍇 Fake three';
const Q: EmojiQuestion = {
  id: 'fake-meaning',
  level: 'easy',
  emojis: '🍎 🍌 🍇',
  options: { A: 'Fake choice A', B: 'Fake choice B', C: 'Fake choice C', D: 'Fake choice D' },
  answer: 'D',
  reference: 'Fake 9:9',
  selected: true,
};

let db: Db;
beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  await db.set(base + '/scoreLog', null);
  sessionStorage.clear();
  const pin = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: pin });
  markUnlocked(pin);
});

const check = (extra: Record<string, unknown> = {}) => validateEmojiContent(JSON.stringify([{ ...Q, ...extra }]));

describe('T134 emoji import with meaning', () => {
  it('stores a trimmed meaning', () => {
    const r = check({ meaning: '  ' + MEANING + ' \n' });
    expect(r.ok).toBe(true);
    expect(r.questions[0].meaning).toBe(MEANING);
  });

  it('imports files without a meaning as before', () => {
    const r = validateEmojiContent(JSON.stringify(FAKE_EMOJI_QUESTIONS));
    expect(r.ok).toBe(true);
    expect(r.questions).toEqual(FAKE_EMOJI_QUESTIONS);
    for (const q of r.questions) expect(q).not.toHaveProperty('meaning');
    for (const meaning of ['', '   ', null]) {
      const empty = check({ meaning });
      expect(empty.ok).toBe(true);
      expect(empty.questions[0]).toEqual(Q);
      expect(parseEmojiImport(JSON.stringify([{ ...Q, meaning }])).questions[0]).toEqual(Q);
    }
  });

  it('accepts 160 characters after trimming', () => {
    const r = check({ meaning: '   ' + 'x'.repeat(160) + '   ' });
    expect(r.ok).toBe(true);
    expect(r.questions[0].meaning).toHaveLength(160);
  });

  it('gives a clear error for a meaning longer than 160 characters', () => {
    const text = JSON.stringify([Q, { ...Q, id: 'fake-second', meaning: 'x'.repeat(161) }]);
    const r = validateEmojiContent(text);
    expect(r.ok).toBe(false);
    expect(r.questions).toEqual([]);
    expect(r.errors).toEqual(['Question 2: "meaning" can have at most 160 characters, this one has 161.']);
    expect(parseEmojiImport(text).errors).toEqual(r.errors);
    expect(checkStoredEmoji(JSON.parse(text))).not.toEqual([]);
  });

  it('refuses a meaning that is not text', () => {
    for (const meaning of [12, true, ['Fake'], { text: 'Fake' }]) {
      const r = check({ meaning });
      expect(r.ok).toBe(false);
      expect(r.errors).toEqual(['Question 1: "meaning" must be text.']);
    }
  });

  it('trims the meaning on the question board and keeps it on export and edit', async () => {
    const imported = parseEmojiImport(JSON.stringify({ questions: [{ ...Q, meaning: '  ' + MEANING + '  ' }] }));
    expect(imported.ok).toBe(true);
    expect(imported.questions[0].meaning).toBe(MEANING);
    expect(JSON.parse(exportEmoji(imported.questions))[0].meaning).toBe(MEANING);

    await db.set(base + '/content/emoji', imported.questions);
    expect((await saveEmojiQuestion(db, EVENT, { ...imported.questions[0], reference: 'Fake 8:8' }, Q.id)).ok).toBe(true);
    let stored = (await db.get<EmojiQuestion[]>(base + '/content/emoji'))!;
    expect(stored[0].meaning).toBe(MEANING);

    expect((await saveEmojiQuestion(db, EVENT, { ...stored[0], meaning: 'x'.repeat(161) }, Q.id)).ok).toBe(false);
    expect((await saveEmojiQuestion(db, EVENT, { ...stored[0], meaning: '  ' }, Q.id)).ok).toBe(true);
    stored = (await db.get<EmojiQuestion[]>(base + '/content/emoji'))!;
    expect(stored[0]).not.toHaveProperty('meaning');
  });
});

async function open(q: EmojiQuestion) {
  await db.set(base + '/content/emoji', [q]);
  expect((await openQuestion(db, EVENT, q.id)).ok).toBe(true);
}

async function reveal() {
  await act(async () => {
    await lockQuestion(db, EVENT);
    expect((await revealQuestion(db, EVENT)).ok).toBe(true);
  });
  return screen.findByTestId('emoji-screen-answer');
}

describe('T134 green answer bar', () => {
  it('shows the answer letter and the meaning, one span per part', async () => {
    await open({ ...Q, meaning: MEANING });
    const view = render(<EmojiProjectorView db={db} eventId={EVENT} />);
    await screen.findByTestId('emoji-screen-emojis');
    expect(screen.queryByTestId('emoji-screen-answer')).not.toBeInTheDocument();
    expect(view.container.innerHTML).not.toContain('Fake one');

    const bar = await reveal();
    expect(bar.textContent).toBe('Answer D - 🍎 Fake one + 🍌 Fake two + 🍇 Fake three');
    expect(Array.from(bar.children).map((el) => [el.tagName, el.textContent])).toEqual([
      ['SPAN', 'Answer D - 🍎 Fake one +'],
      ['SPAN', '🍌 Fake two +'],
      ['SPAN', '🍇 Fake three'],
    ]);
    expect(bar).not.toHaveTextContent('Fake choice D');
    expect(bar).not.toHaveTextContent('Fake 9:9');
  });

  it('splits only on " + "', async () => {
    await open({ ...Q, meaning: 'Fake+one + Fake two' });
    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const bar = await reveal();
    expect(Array.from(bar.children).map((el) => el.textContent)).toEqual(['Answer D - Fake+one +', 'Fake two']);
  });

  it('shows the answer letter and the reference without a meaning', async () => {
    await open(Q);
    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const bar = await reveal();
    expect(bar.textContent).toBe('Answer D - Fake 9:9');
  });

  it('shows only the answer letter without a meaning or a reference', async () => {
    await open({ ...Q, reference: '' });
    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const bar = await reveal();
    expect(bar.textContent).toBe('Answer D');
  });

  it('shows a meaning when there is no reference', async () => {
    await open({ ...Q, reference: '', meaning: '🍎 Fake one' });
    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const bar = await reveal();
    expect(bar.textContent).toBe('Answer D - 🍎 Fake one');
  });
});

describe('T134 host page', () => {
  const renderHost = () =>
    render(
      <MemoryRouter initialEntries={['/host/emoji']}>
        <EmojiHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );

  it('shows the meaning and the reference with the question before and after the reveal', async () => {
    await open({ ...Q, meaning: MEANING });
    renderHost();
    expect(await screen.findByTestId('emoji-host-meaning')).toHaveTextContent('Meaning: ' + MEANING);
    const card = screen.getByRole('region', { name: 'Current question' });
    expect(within(card).getByText('Reference: Fake 9:9')).toBeInTheDocument();
    await act(async () => {
      await lockQuestion(db, EVENT);
      await revealQuestion(db, EVENT);
    });
    await waitFor(() => expect(screen.getByTestId('emoji-status')).toHaveTextContent('revealed'));
    expect(screen.getByTestId('emoji-host-meaning')).toHaveTextContent('Meaning: ' + MEANING);
  });

  it('shows no meaning line for a question without one', async () => {
    await open(Q);
    renderHost();
    await screen.findByText('Reference: Fake 9:9');
    expect(screen.queryByTestId('emoji-host-meaning')).not.toBeInTheDocument();
    cleanup();
  });

  it('shows the import error for a meaning that is too long', async () => {
    renderHost();
    const box = await screen.findByLabelText('Questions JSON');
    fireEvent.change(box, { target: { value: JSON.stringify([{ ...Q, meaning: 'x'.repeat(161) }]) } });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('"meaning" can have at most 160 characters');
  });
});
