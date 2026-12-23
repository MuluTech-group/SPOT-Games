import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import { FAKE_EMOJI_QUESTIONS, playOrder, readStoredContent, type EmojiQuestion } from '../emoji-host/emojiData';
import { FAKE_VERSE, saveVerseContent } from '../verse-panel/verseData';
import QuestionBoardPage from './index';
import {
  exportEmoji,
  exportVerses,
  parseEmojiImport,
  parseVerseImport,
  readVerseList,
} from './questionsData';

const EVENT = 'questions-test';
const base = 'events/' + EVENT;

let db: Db;

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 2, eventId: EVENT });
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  const hash = await hashPin('2468');
  await db.set(base + '/settings/staffPinHash', hash);
  markUnlocked(hash);
});

function renderBoard() {
  return render(
    <MemoryRouter>
      <QuestionBoardPage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
}

async function emojiList(): Promise<EmojiQuestion[]> {
  return readStoredContent(await db.get<unknown>(base + '/content/emoji'));
}

async function openVerseTab(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('tab', { name: 'Scrambled verse' }));
  return screen.findByTestId('qb-verse-tab');
}

describe('question board', () => {
  it('is behind the staff PIN', async () => {
    sessionStorage.clear();
    renderBoard();
    expect(await screen.findByRole('heading', { name: 'Question board' })).toBeInTheDocument();
    expect(screen.queryByTestId('question-board')).toBeNull();
  });

  it('shows three tabs and Family Feud as coming soon', async () => {
    const user = userEvent.setup();
    renderBoard();
    expect(await screen.findByRole('tab', { name: 'Emoji' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Scrambled verse' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Family Feud' }));
    expect(await screen.findByTestId('qb-coming-soon')).toHaveTextContent('Coming soon');
  });
});

describe('emoji tab', () => {
  it('adds, edits, duplicates, reorders, toggles Ready and deletes with confirm', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByTestId('qb-emoji-list');
    expect(screen.getAllByTestId('qb-emoji-item')).toHaveLength(4);

    // add
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    const form = screen.getByRole('form', { name: 'New emoji question' });
    await user.type(within(form).getByLabelText('Emojis'), '5');
    for (const c of ['A', 'B', 'C', 'D']) await user.type(within(form).getByLabelText('Option ' + c), 'Fake ' + c);
    await user.selectOptions(within(form).getByLabelText('Correct answer'), 'B');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await screen.findByText('Question added.');
    let list = await emojiList();
    expect(list).toHaveLength(5);
    expect(list[4]).toMatchObject({ emojis: '5', answer: 'B', selected: true });
    const newId = list[4].id;

    // edit
    await user.click(screen.getByRole('button', { name: 'Edit: question 5' }));
    const edit = screen.getByRole('form', { name: 'Edit emoji question' });
    const emojis = within(edit).getByLabelText('Emojis');
    await user.clear(emojis);
    await user.type(emojis, '6');
    await user.click(within(edit).getByRole('button', { name: 'Save' }));
    await screen.findByText('Question saved.');
    expect((await emojiList())[4].emojis).toBe('6');

    // duplicate
    await user.click(screen.getByRole('button', { name: 'Duplicate: question 5' }));
    await screen.findByText('Question duplicated.');
    list = await emojiList();
    expect(list).toHaveLength(6);
    expect(list[5].emojis).toBe('6');
    expect(list[5].id).not.toBe(newId);

    // reorder
    await user.click(screen.getByRole('button', { name: 'Move up: question 6' }));
    await screen.findByText('Order saved.');
    list = await emojiList();
    expect(list[4].id).not.toBe(newId);
    expect(list[5].id).toBe(newId);

    // ready switch: the game's play order skips it
    await user.click(screen.getByRole('switch', { name: 'Ready: question 1' }));
    await screen.findByText('Question is not ready.');
    list = await emojiList();
    expect(list[0].selected).toBe(false);
    expect(playOrder(list).some((q) => q.id === 'fake-1')).toBe(false);

    // delete needs confirm
    await user.click(screen.getByRole('button', { name: 'Delete: question 6' }));
    expect(await emojiList()).toHaveLength(6);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await emojiList()).toHaveLength(6);
    await user.click(screen.getByRole('button', { name: 'Delete: question 6' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await screen.findByText('Question deleted.');
    list = await emojiList();
    expect(list).toHaveLength(5);
    expect(list.some((q) => q.id === newId)).toBe(false);
  });

  it('refuses an invalid question', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByTestId('qb-emoji-list');
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('emojis must not be empty');
    expect(await emojiList()).toHaveLength(4);
  });

  it('blocks changes to the question open in the live game', async () => {
    const user = userEvent.setup();
    await db.set(base + '/games/emoji', { status: 'open', currentQuestionId: 'fake-2', opensAt: 1, endsAt: 2 });
    renderBoard();
    await screen.findByTestId('qb-emoji-list');
    expect(screen.getByRole('button', { name: 'Edit: question 2' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete: question 2' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Ready: question 2' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit: question 1' })).toBeEnabled();

    // an import that would change the live question is refused
    const changed = FAKE_EMOJI_QUESTIONS.map((q) => (q.id === 'fake-2' ? { ...q, emojis: '9' } : q));
    await user.click(screen.getByLabelText('Paste JSON to import (replaces the list)'));
    await user.paste(JSON.stringify(changed));
    await user.click(screen.getByRole('button', { name: 'Check' }));
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('open in the live emoji game');
    expect((await emojiList())[1].emojis).toBe('2');
  });

  it('updates the list live when content changes elsewhere', async () => {
    renderBoard();
    await screen.findByTestId('qb-emoji-list');
    await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS.slice(0, 2));
    await screen.findByText('Emoji questions (2)');
  });

  it('import then export gives back the same data', async () => {
    const user = userEvent.setup();
    renderBoard();
    await screen.findByTestId('qb-emoji-list');
    const data = [
      { id: 'f-a', level: 'hard', emojis: '7', options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' }, answer: 'C', reference: 'Fake 2:1', selected: true },
      { id: 'f-b', level: 'easy', emojis: '8', options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' }, answer: 'A', reference: '', selected: false },
    ];
    await user.click(screen.getByLabelText('Paste JSON to import (replaces the list)'));
    await user.paste(JSON.stringify(data));
    await user.click(screen.getByRole('button', { name: 'Check' }));
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText('Imported 2 question(s).');
    expect(await emojiList()).toEqual(data);

    await user.click(screen.getByRole('button', { name: 'Export' }));
    const exported = (screen.getByLabelText('Exported JSON') as HTMLTextAreaElement).value;
    expect(JSON.parse(exported)).toEqual(data);
    const again = parseEmojiImport(exported);
    expect(again.ok).toBe(true);
    expect(JSON.parse(exportEmoji(again.questions))).toEqual(data);
  });
});

describe('scrambled verse tab', () => {
  it('shows a verse imported on the host page as one Ready verse', async () => {
    await db.set(base + '/content/verse', FAKE_VERSE);
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    const items = await screen.findAllByTestId('qb-verse-item');
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByRole('switch')).toBeChecked();
  });

  it('adds, edits, duplicates, reorders, switches Ready and deletes; the game reads the Ready verse', async () => {
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    const gameVerse = () => db.get<{ reference: string; text: string }>(base + '/content/verse');

    await user.click(screen.getByRole('button', { name: 'Add verse' }));
    await user.type(screen.getByLabelText('Reference'), 'Fake 1:1');
    await user.type(screen.getByLabelText('Verse text'), 'lorem ipsum');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Verse added.');
    expect(await gameVerse()).toMatchObject({ reference: 'Fake 1:1', text: 'lorem ipsum' });

    await user.click(screen.getByRole('button', { name: 'Add verse' }));
    await user.type(screen.getByLabelText('Reference'), 'Fake 2:2');
    await user.type(screen.getByLabelText('Verse text'), 'dolor sit amet');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Verse added.');
    expect(await screen.findAllByTestId('qb-verse-item')).toHaveLength(2);
    // second verse is not ready, so the game still reads the first
    expect(await gameVerse()).toMatchObject({ reference: 'Fake 1:1' });

    await user.click(screen.getByRole('switch', { name: 'Ready: verse 2' }));
    await screen.findByText('This verse is now the one the game uses.');
    expect(await gameVerse()).toMatchObject({ reference: 'Fake 2:2', text: 'dolor sit amet' });
    const items = screen.getAllByTestId('qb-verse-item');
    expect(within(items[0]).getByRole('switch')).not.toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Move up: verse 2' }));
    await screen.findByText('Order saved.');
    expect(readVerseList(await db.get(base + '/content/verse'), await db.get(base + '/content/verseQuestions')).map((q) => q.reference)).toEqual(['Fake 2:2', 'Fake 1:1']);

    await user.click(screen.getByRole('button', { name: 'Duplicate: verse 1' }));
    await screen.findByText('Verse duplicated.');
    expect(await screen.findAllByTestId('qb-verse-item')).toHaveLength(3);

    await user.click(screen.getByRole('button', { name: 'Edit: verse 1' }));
    const text = screen.getByLabelText('Verse text');
    await user.clear(text);
    await user.type(text, 'dolor sit amet edited');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Verse saved.');
    expect(await gameVerse()).toMatchObject({ reference: 'Fake 2:2', text: 'dolor sit amet edited' });

    await user.click(screen.getByRole('button', { name: 'Delete: verse 3' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await screen.findByText('Verse deleted.');
    expect(await screen.findAllByTestId('qb-verse-item')).toHaveLength(2);
  });

  it('blocks changing the Ready verse while the game is open', async () => {
    await db.set(base + '/content/verse', FAKE_VERSE);
    await db.set(base + '/games/verse/status', 'open');
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    await screen.findAllByTestId('qb-verse-item');
    expect(screen.getByRole('button', { name: 'Edit: verse 1' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Ready: verse 1' })).toBeDisabled();

    // adding a verse that is not ready is still allowed
    await user.click(screen.getByRole('button', { name: 'Add verse' }));
    await user.type(screen.getByLabelText('Reference'), 'Fake 3:3');
    await user.type(screen.getByLabelText('Verse text'), 'fake words');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Verse added.');

    // deleting the ready verse is blocked
    expect(screen.getByRole('button', { name: 'Delete: verse 1' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit: verse 2' })).toBeEnabled();
    expect(await db.get(base + '/content/verse')).toMatchObject(FAKE_VERSE);
  });

  it('import then export gives back the same data, and accepts the host page format', async () => {
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    const data = [
      { id: 'v1', reference: 'Fake 1:1', text: 'lorem ipsum', ready: false },
      { id: 'v2', reference: 'Fake 2:2', text: 'dolor sit amet', ready: true },
    ];
    await user.click(screen.getByLabelText('Paste JSON to import (replaces the list)'));
    await user.paste(JSON.stringify(data));
    await user.click(screen.getByRole('button', { name: 'Check' }));
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText('Imported 2 verse(s).');
    expect(await db.get(base + '/content/verse')).toMatchObject({ reference: 'Fake 2:2', text: 'dolor sit amet' });
    await user.click(screen.getByRole('button', { name: 'Export' }));
    const exported = (screen.getByLabelText('Exported JSON') as HTMLTextAreaElement).value;
    expect(JSON.parse(exported)).toEqual(data);
    expect(parseVerseImport(exported).questions).toEqual(data);
    expect(JSON.parse(exportVerses(readVerseList(await db.get(base + '/content/verse'), await db.get(base + '/content/verseQuestions'))))).toEqual(data);

    const single = parseVerseImport(JSON.stringify(FAKE_VERSE));
    expect(single.ok).toBe(true);
    expect(single.questions[0]).toMatchObject({ ...FAKE_VERSE, ready: true });
  });
});

describe('review fixes (PR #60)', () => {
  const verses = (rows: [string, string, string, boolean][]) =>
    rows.map(([id, reference, text, ready]) => ({ id, reference, text, ready }));

  async function importVerseList(user: ReturnType<typeof userEvent.setup>, data: unknown) {
    await user.click(screen.getByLabelText('Paste JSON to import (replaces the list)'));
    await user.paste(JSON.stringify(data));
    await user.click(screen.getByRole('button', { name: 'Check' }));
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText(/Imported \d+ verse/);
  }

  it('keeps the board verses when a verse is saved on /host/verse, and content/verse stays { reference, text }', async () => {
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    const data = verses([
      ['v1', 'Fake 1:1', 'lorem ipsum', true],
      ['v2', 'Fake 2:2', 'dolor sit amet', false],
      ['v3', 'Fake 3:3', 'consectetur', false],
    ]);
    await importVerseList(user, data);
    expect(await db.get(base + '/content/verse')).toEqual({ reference: 'Fake 1:1', text: 'lorem ipsum' });

    // the existing save on the host page replaces content/verse
    await saveVerseContent(db, { reference: 'Fake 7:7', text: 'fake saved verse' }, EVENT);
    await waitFor(() => expect(screen.getAllByTestId('qb-verse-item')).toHaveLength(4));
    const items = screen.getAllByTestId('qb-verse-item');
    expect(items.map((el) => el.getAttribute('data-id'))).toEqual(['v1', 'v2', 'v3', expect.any(String)]);
    const saved = items[3];
    expect(within(saved).getByRole('switch')).toBeChecked();
    expect(within(items[0]).getByRole('switch')).not.toBeChecked();

    // a later board change keeps all four and writes content/verse in the unchanged format
    await user.click(screen.getByRole('button', { name: 'Move up: verse 3' }));
    await screen.findByText('Order saved.');
    expect(await screen.findAllByTestId('qb-verse-item')).toHaveLength(4);
    expect(Object.keys((await db.get<Record<string, unknown>>(base + '/content/verse')) ?? {}).sort()).toEqual(['reference', 'text']);
    expect(await db.get(base + '/content/verse')).toEqual({ reference: 'Fake 7:7', text: 'fake saved verse' });
  });

  it('still reads a verse list saved inside content/verse by the earlier version', async () => {
    await db.set(base + '/content/verse', {
      reference: 'Fake 2:2',
      text: 'dolor sit amet',
      questions: verses([
        ['v1', 'Fake 1:1', 'lorem ipsum', false],
        ['v2', 'Fake 2:2', 'dolor sit amet', true],
      ]),
    });
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    expect(await screen.findAllByTestId('qb-verse-item')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Move up: verse 2' }));
    await screen.findByText('Order saved.');
    expect(await db.get(base + '/content/verse')).toEqual({ reference: 'Fake 2:2', text: 'dolor sit amet' });
    expect(await db.get(base + '/content/verseQuestions')).toHaveLength(2);
  });

  it('makes the next verse Ready when the Ready verse is deleted, so the game keeps a verse', async () => {
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    await importVerseList(
      user,
      verses([
        ['v1', 'Fake 1:1', 'lorem ipsum', true],
        ['v2', 'Fake 2:2', 'dolor sit amet', false],
      ]),
    );
    await user.click(screen.getByRole('button', { name: 'Delete: verse 1' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await screen.findByText('Verse deleted.');
    const items = await screen.findAllByTestId('qb-verse-item');
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByRole('switch')).toBeChecked();
    expect(await db.get(base + '/content/verse')).toEqual({ reference: 'Fake 2:2', text: 'dolor sit amet' });
    expect(screen.queryByTestId('qb-verse-none-ready')).toBeNull();
  });

  it('warns staff when no verse is Ready', async () => {
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    await importVerseList(
      user,
      verses([
        ['v1', 'Fake 1:1', 'lorem ipsum', true],
        ['v2', 'Fake 2:2', 'dolor sit amet', false],
      ]),
    );
    expect(screen.queryByTestId('qb-verse-none-ready')).toBeNull();
    await user.click(screen.getByRole('switch', { name: 'Ready: verse 1' }));
    await screen.findByText('No verse is ready.');
    expect(await screen.findByTestId('qb-verse-none-ready')).toHaveTextContent('No verse is Ready');
    await user.click(screen.getByRole('switch', { name: 'Ready: verse 2' }));
    await screen.findByText('This verse is now the one the game uses.');
    expect(screen.queryByTestId('qb-verse-none-ready')).toBeNull();
  });

  it('exports emoji options in the array shape they were imported in', async () => {
    const user = userEvent.setup();
    renderBoard();
    const data = [
      { id: 'fake-a', level: 'easy', emojis: '1', options: ['Fake A', 'Fake B', 'Fake C', 'Fake D'], answer: 'A', reference: 'Fake 1:1', selected: true },
      { id: 'fake-b', level: 'hard', emojis: '2', options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' }, answer: 'B', reference: 'Fake 1:2', selected: false },
    ];
    const text = JSON.stringify(data, null, 2);
    await user.click(screen.getByLabelText('Paste JSON to import (replaces the list)'));
    await user.paste(text);
    await user.click(screen.getByRole('button', { name: 'Check' }));
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText('Imported 2 question(s).');
    // stored as the A-D object the emoji game reads by letter
    const stored = await db.get<{ options: unknown }[]>(base + '/content/emoji');
    expect(stored?.[0].options).toEqual({ A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' });
    await user.click(screen.getByRole('button', { name: 'Export' }));
    const exported = (screen.getByLabelText('Exported JSON') as HTMLTextAreaElement).value;
    expect(exported).toBe(text);
    expect(exported).not.toContain('optionsArray');
  });
});
