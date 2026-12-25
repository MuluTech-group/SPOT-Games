import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import { FAKE_EMOJI_QUESTIONS, playOrder, readStoredContent, type EmojiQuestion } from '../emoji-host/emojiData';
import { FAKE_VERSES, readVerses } from '../verse-panel/verseData';
import QuestionBoardPage from './index';
import {
  exportEmoji,
  parseEmojiImport,
} from './questionsData';
import { deleteVerse, exportVerses, parseVerseImport } from './verseBoardData';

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
  await user.click(await screen.findByRole('tab', { name: 'Unscramble the verse' }));
  return screen.findByTestId('qb-verse-tab');
}

describe('question board', () => {
  it('is behind the staff PIN', async () => {
    sessionStorage.clear();
    renderBoard();
    expect(await screen.findByRole('heading', { name: 'Question board' })).toBeInTheDocument();
    expect(screen.queryByTestId('question-board')).toBeNull();
  });

  it('shows three tabs and the Family Feud tab', async () => {
    const user = userEvent.setup();
    renderBoard();
    expect(await screen.findByRole('tab', { name: 'Emoji' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Unscramble the verse' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Family Feud' }));
    expect(await screen.findByTestId('qb-feud-tab')).toBeInTheDocument();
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

describe('verse tab', () => {
  const items = () => screen.findAllByTestId('qb-verse-item');

  it('adds, edits and deletes verses, and keeps them in number order', async () => {
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    const add = async (number: string, book: string, text: string) => {
      await user.click(screen.getByRole('button', { name: 'Add verse' }));
      await user.clear(screen.getByLabelText('Number in the list'));
      await user.type(screen.getByLabelText('Number in the list'), number);
      await user.type(screen.getByLabelText('Book'), book);
      await user.type(screen.getByLabelText('Chapter'), '1');
      await user.type(screen.getByLabelText('Verse'), '1');
      await user.type(screen.getByLabelText('Verse text'), text);
      await user.click(screen.getByRole('button', { name: 'Save' }));
    };
    await add('2', 'Ruth', 'lorem ipsum');
    await screen.findByText('Verse added.');
    await add('1', 'ps', 'dolor sit amet');
    await waitFor(async () => expect(await items()).toHaveLength(2));
    expect((await items())[0]).toHaveTextContent('1. Psalms 1:1');
    expect((await items())[1]).toHaveTextContent('2. Ruth 1:1');
    expect(screen.getByTestId('qb-verse-lengths')).toHaveTextContent('2 to 3 words');

    await user.click(screen.getByRole('button', { name: 'Edit: verse 2' }));
    await user.clear(screen.getByLabelText('Verse'));
    await user.type(screen.getByLabelText('Verse'), '99');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ruth 1:99 does not exist');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Delete: verse 1' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete: verse 1' }));
    await waitFor(async () => expect(await items()).toHaveLength(1));
  });

  it('imports verses with the suggestion words, and exports what it imports', async () => {
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    const file = { verses: FAKE_VERSES, wordLists: { verse: { label: 'x', words: ['lorem', 'ipsum'] } } };
    fireEvent.change(screen.getByLabelText(/Paste JSON to import/), { target: { value: JSON.stringify(file) } });
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByTestId('qb-verse-preview')).toHaveTextContent('2 verse(s) and 2 words');
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText('Imported 2 verse(s) and 2 words.');
    expect(await db.get(base + '/wordLists/verse/words')).toEqual(['lorem', 'ipsum']);
    const stored = readVerses(await db.get(base + '/content/verse'));
    expect(stored).toEqual(FAKE_VERSES);
    expect(parseVerseImport(exportVerses(stored))).toMatchObject({ ok: true, verses: FAKE_VERSES });
  });

  it('refuses a broken import and says which verse is wrong', () => {
    const [good] = FAKE_VERSES;
    const errors = (list: unknown[]) => parseVerseImport(JSON.stringify(list)).errors.join(' ');
    expect(parseVerseImport('nope').ok).toBe(false);
    expect(errors([good, { ...good, number: 2, book: 'Hezekiah' }])).toContain('Verse 2: the book');
    expect(errors([{ ...good, chapter: 9 }])).toContain('Ruth 9:1 does not exist');
    expect(errors([good, good])).toContain('Number 1 is used twice');
    expect(errors([{ ...good, alsoAccept: [{ book: 'Ruth', chapter: 1, verse: 99 }] }])).toContain('other references');
  });

  it('blocks changes while teams are answering', async () => {
    await db.set(base + '/content/verse', FAKE_VERSES);
    await db.set(base + '/games/verse/status', 'open');
    const user = userEvent.setup();
    renderBoard();
    await openVerseTab(user);
    await items();
    expect(screen.getByRole('button', { name: 'Edit: verse 1' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add verse' })).toBeDisabled();
    expect((await deleteVerse(db, EVENT, 1)).ok).toBe(false);
    expect(readVerses(await db.get(base + '/content/verse'))).toHaveLength(2);
  });
});
