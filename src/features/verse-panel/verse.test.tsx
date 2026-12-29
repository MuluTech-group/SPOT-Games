import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { saveNickname, setNicknamesOn } from '../../lib/domain/nickname';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { defaultSettings } from '../../lib/domain/seed';
import { computeTotals } from '../../lib/domain/score';
import { PACKET_LOCKED_MESSAGE, setPacketNumber } from '../../lib/domain/teams';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import EmojiHostPage from '../emoji-host';
import { FAKE_EMOJI_QUESTIONS } from '../emoji-host/emojiData';
import { startGame, startPractice } from '../emoji-host/emojiGame';
import GameArea from '../team-page/GameArea';
import type { WithId } from '../team-page/teamPageData';
import VerseHostPage from '../verse-host';
import VersePanel from './index';
import VerseResult from './VerseResult';
import {
  FAKE_VERSES,
  VERSE_LOCKED_MESSAGE,
  gradeVerse,
  lockVerse,
  openVerse,
  overruleVerse,
  readVerses,
  saveVerseDraft,
  scoreVerse,
  submitVerse,
  verseDraftKey,
  verseForPacket,
  versePoints,
  type VerseItem,
} from './verseData';

const EVENT = 'verse-test';
const base = 'events/' + EVENT;
const [RUTH, PSALM] = FAKE_VERSES;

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

async function addTeams(count: number) {
  await db.set(base + '/teams', Object.fromEntries(Array.from({ length: count }, (_, i) => ['t' + (i + 1), makeTeam(i + 1)])));
}

function answerOf(verse: VerseItem, changes: Partial<VerseItem> = {}) {
  const { book, chapter, verse: number } = { ...verse, ...changes };
  return { book, chapter, verse: number };
}

async function log(): Promise<ScoreEntry[]> {
  return Object.values((await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {});
}
async function totals() {
  return computeTotals(await log());
}

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.clear();
  db = createMemoryDb();
  const hash = await hashPin('2468');
  await db.set(base + '/settings', { ...defaultSettings(), staffPinHash: hash });
  markUnlocked(hash);
  await db.set(base + '/content/verse', FAKE_VERSES);
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await addTeams(4);
});

describe('packets', () => {
  it('go around the list of verses', () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ ...RUTH, number: i + 1 }));
    expect([1, 10, 11, 30].map((packet) => verseForPacket(packet, ten)?.number)).toEqual([1, 10, 1, 10]);
    expect(verseForPacket(null, ten)).toBeNull();
    expect(verseForPacket(3, [])).toBeNull();
  });

  it('reads stored verses in number order, without broken ones', () => {
    expect(readVerses([PSALM, null, { ...RUTH, chapter: 40 }, RUTH]).map((v) => v.number)).toEqual([1, 2]);
    expect(readVerses({ 3: PSALM })).toHaveLength(1);
    // The shape of the first version of the game has no numbered verses.
    expect(readVerses({ reference: 'Fake 1:1', text: 'lorem' })).toEqual([]);
  });
});

describe('scoring', () => {
  it('gives 10, 7, 2 or 0 points, and a team that edits is scored on its last answer', async () => {
    expect(versePoints(null)).toEqual({ correct: 10, close: 7, tried: 2 });
    await openVerse(db, EVENT);
    expect(await submitVerse(db, 't1', answerOf(RUTH, { verse: 2 }), EVENT)).toEqual({ ok: true });
    await submitVerse(db, 't1', answerOf(RUTH), EVENT);
    await submitVerse(db, 't2', answerOf(PSALM), EVENT);
    await submitVerse(db, 't2', answerOf(PSALM, { verse: 9 }), EVENT);
    // Packet 3 has the first verse again.
    await submitVerse(db, 't3', answerOf(RUTH, { verse: 6 }), EVENT);
    expect(await log()).toEqual([]);

    expect((await lockVerse(db, EVENT)).message).toBe('Verse scored: 1 of 3 answers correct, 1 close.');
    expect(await totals()).toEqual({ t1: 10, t2: 2, t3: 7 });
    // Scoring again, also after a change of the points, replaces the entry.
    await scoreVerse(db, EVENT);
    expect(await totals()).toEqual({ t1: 10, t2: 2, t3: 7 });
    expect(await log()).toHaveLength(3);
  });

  it('Game 1 locks and scores 30 teams once, also with two devices or a double tap', async () => {
    await addTeams(30);
    await openVerse(db, EVENT);
    for (let i = 1; i <= 30; i++) await submitVerse(db, 't' + i, answerOf(i % 2 ? RUTH : PSALM), EVENT);
    const now = db.now();
    const starts = await Promise.all([startGame(db, EVENT, now), startGame(db, EVENT, now), startGame(db, EVENT, now)]);
    expect(starts.filter((r) => r.ok)).toHaveLength(1);
    expect(starts.find((r) => r.ok)?.message).toContain('30 of 30 answers correct');
    await lockVerse(db, EVENT);
    expect(await db.get(base + '/games/verse')).toMatchObject({ status: 'locked', scored: true });
    expect(await log()).toHaveLength(30);
    expect(new Set(Object.values(await totals()))).toEqual(new Set([10]));
  });

  it('a practice question does not lock the verse', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH), EVENT);
    expect((await startPractice(db, EVENT)).ok).toBe(true);
    expect(await db.get(base + '/games/verse/status')).toBe('open');
    expect(await log()).toEqual([]);
  });

  it('does nothing when the verse was never opened, but scores one that was closed with answers', async () => {
    await lockVerse(db, EVENT);
    expect(await db.get(base + '/games/verse')).toBeNull();
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH), EVENT);
    await db.set(base + '/games/verse/status', 'closed');
    await lockVerse(db, EVENT);
    expect(await totals()).toEqual({ t1: 10 });
  });

  it('only the reference decides, in either numbering', async () => {
    const at = 1;
    expect(gradeVerse(answerOf(PSALM), PSALM)).toBe('correct');
    expect(gradeVerse({ ...answerOf(PSALM), chapter: 11 }, PSALM)).toBe('correct');
    expect(gradeVerse({ ...answerOf(PSALM), chapter: 17 }, PSALM)).toBe('wrong');
    expect(gradeVerse(answerOf(PSALM), null)).toBe('wrong');

    // Answers saved by an older version have other text, and an old setting made the words decide.
    await db.set(base + '/settings/verseReferenceRequired', false);
    await openVerse(db, EVENT);
    await db.set(base + '/submissions/verse/t1', { ...answerOf(RUTH), text: 'wrong words', at });
    await db.set(base + '/submissions/verse/t2', { ...answerOf(PSALM), chapter: 17, text: PSALM.text, at });
    await lockVerse(db, EVENT);
    expect(await totals()).toEqual({ t1: 10, t2: 2 });
  });

  it('close is the right book, with chapter and verse each at most 5 away', () => {
    const verse: VerseItem = { number: 1, book: 'Genesis', chapter: 20, verse: 9, text: 'x', alsoAccept: [], translation: 'Fake' };
    const grade = (chapter: number, v: number, book = 'Genesis') => gradeVerse({ book, chapter, verse: v }, verse);
    expect(grade(20, 9)).toBe('correct');
    for (const [c, v] of [[15, 9], [25, 9], [20, 4], [20, 14], [15, 4], [25, 14], [15, 14], [25, 4]]) expect(grade(c, v)).toBe('close');
    for (const [c, v] of [[14, 9], [26, 9], [20, 3], [20, 15], [26, 14], [25, 15]]) expect(grade(c, v)).toBe('wrong');
    expect(grade(20, 9, 'Exodus')).toBe('wrong');

    const low: VerseItem = { ...verse, chapter: 1, verse: 2 };
    expect(gradeVerse({ book: 'Genesis', chapter: 6, verse: 7 }, low)).toBe('close');
    expect(gradeVerse({ book: 'Genesis', chapter: 1, verse: 8 }, low)).toBe('wrong');

    // The second numbering of a Psalm counts too, and the best result wins.
    const psalm: VerseItem = { ...verse, book: 'Psalms', chapter: 40, verse: 3, alsoAccept: [{ book: 'Psalms', chapter: 41, verse: 4 }] };
    const inPsalms = (chapter: number, v: number) => gradeVerse({ book: 'Psalms', chapter, verse: v }, psalm);
    expect(inPsalms(41, 4)).toBe('correct');
    expect(inPsalms(46, 9)).toBe('close');
    expect(inPsalms(47, 4)).toBe('wrong');
  });

  it('saves the reference as the text, because the database rules need one', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH), EVENT);
    expect(await db.get(base + '/submissions/verse/t1')).toEqual({ ...answerOf(RUTH), text: 'Ruth 1:1', at: expect.any(Number) });
  });

  it('the host can overrule and unlock, and the total stays right', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH), EVENT);
    await submitVerse(db, 't2', answerOf(PSALM, { verse: 9 }), EVENT);
    expect((await overruleVerse(db, 't2', true, EVENT)).ok).toBe(false);
    await lockVerse(db, EVENT);
    await db.push(base + '/scoreLog', { teamId: 't1', points: 7, categoryId: 'games', activityId: 'emoji-extreme' });

    await overruleVerse(db, 't2', true, EVENT);
    await overruleVerse(db, 't2', true, EVENT);
    expect(await totals()).toEqual({ t1: 17, t2: 10 });
    await overruleVerse(db, 't2', false, EVENT);
    expect(await totals()).toEqual({ t1: 17, t2: 2 });
    await overruleVerse(db, 't2', true, EVENT);

    // Unlock: only the verse points go, the corrections too, and answers stay.
    await openVerse(db, EVENT);
    expect(await totals()).toEqual({ t1: 7 });
    expect((await submitVerse(db, 't2', answerOf(PSALM, { verse: 8 }), EVENT)).ok).toBe(true);
    await lockVerse(db, EVENT);
    expect(await totals()).toEqual({ t1: 17, t2: 2 });
  });

  it('the host can take a decision back, and a close answer gets its points again', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH, { verse: 3 }), EVENT);
    await lockVerse(db, EVENT);
    for (const [decision, points] of [[true, 10], [false, 2], [null, 7]] as const) {
      expect((await overruleVerse(db, 't1', decision, EVENT)).ok).toBe(true);
      expect(await totals()).toEqual({ t1: points });
    }
    expect(await log()).toHaveLength(1);
  });

  it('refuses an answer and a new packet number after the lock', async () => {
    expect((await submitVerse(db, 't1', answerOf(RUTH), EVENT)).ok).toBe(false);
    await openVerse(db, EVENT);
    await lockVerse(db, EVENT);
    expect(await submitVerse(db, 't1', answerOf(RUTH), EVENT)).toEqual({ ok: false, error: VERSE_LOCKED_MESSAGE });
    expect(await db.get(base + '/submissions/verse')).toBeNull();
    await expect(setPacketNumber(db, 't1', 9, EVENT)).rejects.toThrow(PACKET_LOCKED_MESSAGE);
  });

  it('says it came too late when the database refuses the write', async () => {
    await openVerse(db, EVENT);
    const set = db.set.bind(db);
    vi.spyOn(db, 'set').mockImplementationOnce(async () => {
      await set(base + '/games/verse/status', 'locked');
      throw new Error('PERMISSION_DENIED');
    });
    expect(await submitVerse(db, 't1', answerOf(RUTH), EVENT)).toEqual({ ok: false, error: VERSE_LOCKED_MESSAGE });
  });
});

describe('leader page', () => {
  const book = () => screen.getByRole('combobox', { name: 'Book' }) as HTMLInputElement;
  const chapter = () => screen.getByLabelText('Chapter') as HTMLSelectElement;
  const verse = () => screen.getByLabelText('Verse') as HTMLSelectElement;
  const shown = () => screen.getByTestId('verse-your-answer');
  const lastOption = (select: HTMLSelectElement) => select.options[select.options.length - 1].value;

  async function openPanel() {
    await openVerse(db, EVENT);
    const view = render(<VersePanel db={db} eventId={EVENT} team={team1} />);
    await screen.findByLabelText('Chapter');
    return view;
  }

  function fill(answer: { book: string; chapter: number; verse: number }) {
    fireEvent.change(book(), { target: { value: answer.book } });
    fireEvent.change(chapter(), { target: { value: String(answer.chapter) } });
    fireEvent.change(verse(), { target: { value: String(answer.verse) } });
  }

  it('asks for the packet number when the team has none', async () => {
    await openVerse(db, EVENT);
    render(<VersePanel db={db} eventId={EVENT} team={{ ...team1, packetNumber: null }} />);
    expect(screen.getByTestId('verse-no-packet')).toHaveTextContent('Ask check-in to add your packet number.');
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
  });

  it('the dropdowns follow the book and the chapter, at the limits too', async () => {
    await openPanel();
    expect(chapter()).toBeDisabled();
    fireEvent.change(book(), { target: { value: 'Obadiah' } });
    expect(lastOption(chapter())).toBe('1');
    fireEvent.change(chapter(), { target: { value: '1' } });
    fireEvent.change(verse(), { target: { value: '3' } });

    // A short form finds the book, and a new book clears the chapter and the verse.
    fireEvent.change(book(), { target: { value: 'Ps' } });
    expect(chapter().value).toBe('0');
    expect(verse()).toBeDisabled();
    expect(lastOption(chapter())).toBe('151');
    fireEvent.blur(book());
    expect(book().value).toBe('Psalms');
    fireEvent.change(chapter(), { target: { value: '119' } });
    expect(lastOption(verse())).toBe('176');
    fireEvent.change(verse(), { target: { value: '176' } });
    fireEvent.change(chapter(), { target: { value: '118' } });
    expect(verse().value).toBe('0');
  });

  it('submits, says it is saved, and can be edited', async () => {
    const user = userEvent.setup();
    await openPanel();
    expect(screen.getByText('This locks when Game 1 starts.')).toBeInTheDocument();
    fill({ ...answerOf(RUTH), chapter: 0 });
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the book, chapter and verse.');
    fill(answerOf(RUTH));
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(screen.getByTestId('verse-status')).toHaveTextContent('Saved. You can still edit until Game 1 starts.'));
    expect(await db.get(base + '/submissions/verse/t1')).toMatchObject(answerOf(RUTH));

    fireEvent.change(verse(), { target: { value: '2' } });
    expect(screen.getByTestId('verse-status')).toHaveTextContent('not submitted yet');
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(screen.getByTestId('verse-status')).toHaveTextContent('Saved.'));
    expect(await db.get(base + '/submissions/verse/t1')).toMatchObject({ verse: 2 });
  });

  it('keeps an unfinished answer on the phone through a reload', async () => {
    const first = await openPanel();
    fill(answerOf(RUTH));
    first.unmount();
    await openPanel();
    expect(book().value).toBe('Ruth');
    expect(verse().value).toBe('1');
    expect(shown()).toHaveTextContent('Ruth 1:1');
  });

  it('shows the chosen reference instead of a box to type the verse', async () => {
    await openPanel();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(shown()).toHaveTextContent('Choose the book, chapter and verse.');
    fireEvent.change(book(), { target: { value: 'Ruth' } });
    fireEvent.change(chapter(), { target: { value: '1' } });
    expect(shown()).toHaveTextContent('Choose the book, chapter and verse.');
    fireEvent.change(verse(), { target: { value: '4' } });
    expect(shown()).toHaveTextContent('Your answer for the unscrambled verse is Ruth 1:4');
    fireEvent.change(verse(), { target: { value: '5' } });
    expect(shown()).toHaveTextContent('Ruth 1:5');
  });

  it('opens a draft that an older version saved with text', async () => {
    localStorage.setItem(verseDraftKey('t1', EVENT), JSON.stringify({ book: '', chapter: 0, verse: 0, text: 'half done' }));
    await openPanel();
    expect(shown()).toHaveTextContent('Choose the book, chapter and verse.');
  });

  it('shows nothing about right or wrong before the lock, and the result after it', async () => {
    const entry = {
      id: 'verse',
      label: 'Verse',
      Panel: (p: { team: WithId<Team>; eventId: string }) => <VersePanel {...p} db={db} />,
      WhenClosed: (p: { team: WithId<Team>; eventId: string }) => <VerseResult {...p} db={db} />,
    };
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH), EVENT);
    render(<GameArea team={team1} eventId={EVENT} db={db} panels={[entry]} />);
    await waitFor(() => expect(screen.getByTestId('verse-status')).toHaveTextContent('Saved.'));
    expect(screen.queryByTestId('verse-result')).toBeNull();
    // The T61 boxes say "Points in this game" / "plus speed bonuses"; the rest of the page says nothing about points.
    const boxes = screen.getByTestId('game-points').textContent ?? '';
    expect((document.body.textContent ?? '').replace(boxes, '')).not.toMatch(/correct|wrong|points/i);

    await act(async () => void (await lockVerse(db, EVENT)));
    expect(await screen.findByTestId('verse-result-word')).toHaveTextContent('Correct!');
    expect(screen.getByTestId('verse-result-points')).toHaveTextContent('+10 points');
    expect(screen.queryByTestId('verse-panel')).toBeNull();
    expect(screen.queryByTestId('verse-too-late')).toBeNull();
  });

  it('says close with the points and the right reference', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH, { verse: 3 }), EVENT);
    await lockVerse(db, EVENT);
    render(<VerseResult team={team1} eventId={EVENT} db={db} />);
    expect(await screen.findByTestId('verse-result-word')).toHaveTextContent('Close!');
    expect(screen.getByTestId('verse-result-points')).toHaveTextContent('+7 points');
    expect(screen.getByTestId('verse-your-reference')).toHaveTextContent('Ruth 1:3');
    expect(screen.getByTestId('verse-right-reference')).toHaveTextContent('Ruth 1:1');
  });

  it('says so when changes on the phone were not submitted before the lock', async () => {
    await openVerse(db, EVENT);
    await lockVerse(db, EVENT);
    saveVerseDraft('t1', answerOf(RUTH), EVENT);
    render(<VerseResult team={team1} eventId={EVENT} db={db} />);
    expect(await screen.findByTestId('verse-result-word')).toHaveTextContent('No answer');
    expect(screen.getByTestId('verse-too-late')).toHaveTextContent('do not count');
  });
});

describe('host pages', () => {
  function show(page: React.ReactNode) {
    return render(<MemoryRouter>{page}</MemoryRouter>);
  }

  it('opens the verse, lists missing teams and the packet table, and corrects a decision', async () => {
    const user = userEvent.setup();
    show(<VerseHostPage db={db} eventId={EVENT} />);
    await user.click(await screen.findByRole('button', { name: 'Open the verse' }));
    await waitFor(() => expect(screen.getByTestId('verse-game-status')).toHaveTextContent('Open'));
    await act(async () => void (await submitVerse(db, 't2', answerOf(PSALM, { verse: 9 }), EVENT)));
    await waitFor(() => expect(screen.getByTestId('verse-missing')).toHaveTextContent('Not submitted (3)'));
    expect(screen.getByTestId('verse-missing')).not.toHaveTextContent('Red-2');
    expect(screen.getByTestId('verse-answer')).toHaveTextContent(/^Red-2 submitted$/);

    const rows = within(screen.getByTestId('verse-packets')).getAllByRole('row');
    expect(rows).toHaveLength(31);
    expect(rows[3]).toHaveTextContent(/^3(Free|\S+-\d+)1•{5}$/);

    await act(async () => void (await lockVerse(db, EVENT)));
    await waitFor(() => expect(screen.getByTestId('verse-decision')).toHaveTextContent('Wrong, 2 points'));
    expect(screen.getByTestId('verse-answer')).toHaveTextContent('Psalms 10:9 Reference is wrong, it is Psalms 10:1');
    await user.click(screen.getByRole('button', { name: 'Mark as correct' }));
    await waitFor(() => expect(screen.getByTestId('verse-decision')).toHaveTextContent('Correct, 10 points (your decision)'));
    await user.click(screen.getByRole('button', { name: 'Take back your decision' }));
    await waitFor(() => expect(screen.getByTestId('verse-decision')).toHaveTextContent(/^Wrong, 2 points$/));
    expect(screen.getByTestId('verse-missing')).toHaveTextContent('Red-1: No answer, 0 points');

    await user.click(screen.getByRole('button', { name: 'Unlock the verse' }));
    await user.click(screen.getByRole('button', { name: 'Yes, unlock it' }));
    await waitFor(() => expect(screen.getByTestId('verse-game-status')).toHaveTextContent('Open'));
    expect(await totals()).toEqual({});
  });

  it('hides the references of the packets, and shows one only while its button is held', async () => {
    show(<VerseHostPage db={db} eventId={EVENT} />);
    const button = await screen.findByRole('button', { name: 'Hold to show the reference of packet 3' });
    const table = screen.getByTestId('verse-packets');
    const secret = () => /Ruth|Psalms/.test(document.body.innerHTML);
    expect(secret()).toBe(false);

    const ends: [string, () => void][] = [
      ['release', () => fireEvent.pointerUp(button)],
      ['leave', () => fireEvent.pointerLeave(button)],
      ['cancel', () => fireEvent.pointerCancel(button)],
      ['blur', () => fireEvent.blur(button)],
      ['other window', () => fireEvent.blur(window)],
      ['other tab', () => fireEvent(document, new Event('visibilitychange'))],
    ];
    for (const [name, end] of ends) {
      fireEvent.pointerDown(button, { button: 0 });
      expect(within(table).getAllByText('Ruth 1:1'), name).toHaveLength(1);
      end();
      expect(secret(), name).toBe(false);
    }
    for (const key of [' ', 'Enter']) {
      fireEvent.keyDown(button, { key });
      expect(within(table).getByText('Ruth 1:1')).toBeInTheDocument();
      fireEvent.keyUp(button, { key });
      expect(secret()).toBe(false);
    }
    fireEvent.pointerDown(button, { button: 2 });
    expect(secret()).toBe(false);
    // No browser menu on a long press.
    expect(fireEvent.contextMenu(button)).toBe(false);
  });

  it('shows which team has each packet, and follows every change', async () => {
    show(<VerseHostPage db={db} eventId={EVENT} />);
    const table = await screen.findByTestId('verse-packets');
    const team = (packet: number) => within(table).getAllByRole('row')[packet].children[1];
    await act(async () => void (await setPacketNumber(db, 't1', 20, EVENT)));
    await waitFor(() => expect(team(20)).toHaveTextContent('Red-1'));
    await act(async () => void (await setPacketNumber(db, 't1', 21, EVENT)));
    await waitFor(() => expect(team(21)).toHaveTextContent('Red-1'));
    expect(team(20)).toHaveTextContent('Free');

    await act(async () => void (await saveNickname(db, 't1', 'Happy Lions', EVENT)));
    await waitFor(() => expect(team(21)).toHaveTextContent(/^Happy Lions$/));
    await act(async () => void (await setNicknamesOn(db, EVENT, false)));
    await waitFor(() => expect(team(21)).toHaveTextContent(/^Red-1$/));
    await act(async () => void (await setPacketNumber(db, 't1', null, EVENT)));
    await waitFor(() => expect(team(21)).toHaveTextContent('Free'));
  });

  it('prints the references after a warning, and hides them again', async () => {
    const user = userEvent.setup();
    let printed = '';
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      printed = screen.getByTestId('verse-packets').textContent ?? '';
    });
    show(<VerseHostPage db={db} eventId={EVENT} />);
    await user.click(await screen.findByRole('button', { name: 'Print this table' }));
    expect(screen.getByText('The printed page shows the answers.')).toBeInTheDocument();
    expect(print).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Yes, print it' }));
    expect(printed).toMatch(/3(Free|\S+-\d+)1Ruth 1:1/);
    fireEvent(window, new Event('afterprint'));
    expect(document.body.innerHTML).not.toMatch(/Ruth|Psalms/);
    print.mockRestore();
  });

  it('finishes the scoring when the first device stopped halfway', async () => {
    await openVerse(db, EVENT);
    await submitVerse(db, 't1', answerOf(RUTH), EVENT);
    await db.set(base + '/games/verse/status', 'locked');
    show(<EmojiHostPage db={db} eventId={EVENT} />);
    await waitFor(async () => expect(await totals()).toEqual({ t1: 10 }));
  });

  it('starting Game 1 first shows the teams that have not submitted', async () => {
    const user = userEvent.setup();
    await openVerse(db, EVENT);
    for (const id of ['t1', 't3', 't4']) await submitVerse(db, id, answerOf(RUTH), EVENT);
    show(<EmojiHostPage db={db} eventId={EVENT} />);
    const start = await screen.findByRole('button', { name: 'Start game' });
    await waitFor(() => expect(start).toBeEnabled());
    await user.click(start);
    const check = await screen.findByTestId('emoji-start-check');
    expect(check).toHaveTextContent('1 team has not submitted the verse');
    expect(within(check).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Red-2']);
    await user.click(within(check).getByRole('button', { name: 'Wait' }));
    expect(await db.get(base + '/games/verse/status')).toBe('open');
    expect(await db.get(base + '/games/emoji/status')).toBeNull();

    await user.click(start);
    await user.click(await screen.findByRole('button', { name: 'Start anyway' }));
    await waitFor(async () => expect(await db.get(base + '/games/verse/status')).toBe('locked'));
    await waitFor(() => expect(screen.getByTestId('emoji-status')).toHaveTextContent('countdown'));
  });
});
