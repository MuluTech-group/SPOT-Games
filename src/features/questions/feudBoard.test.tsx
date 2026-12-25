import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import type { Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import { readStoredQuestions, type FeudContentQuestion } from '../family-feud-host/feudData';
import { openQuestion, scoreAllTeams } from '../family-feud-host/feudGame';
import FamilyFeudPanel from '../family-feud-panel';
import QuestionBoardPage from './index';
import {
  applyListWords,
  exportFeud,
  feudWarnings,
  importFeud,
  parseFeudImport,
  parseWordListsImport,
  planListWords,
  readWordLists,
  tryAnswer,
  saveFeudQuestion,
  type WordListMap,
} from './feudBoardData';

// All content below is generated fake data.
const EVENT = 'feud-board-test';
const base = 'events/' + EVENT;
const RANK_POINTS = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

let db: Db;

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 2, eventId: EVENT });
  await setSimplePoints(db, EVENT);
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

async function openFeudTab(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('tab', { name: 'Family Feud' }));
  return screen.findByTestId('qb-feud-tab');
}

async function questions(): Promise<FeudContentQuestion[]> {
  return readStoredQuestions(await db.get<unknown>(base + '/content/feud'));
}

async function lists(): Promise<WordListMap> {
  return readWordLists(await db.get<unknown>(base + '/wordLists'));
}

function fakeQuestion(n: number, answers = 5, extra: Partial<FeudContentQuestion> = {}): FeudContentQuestion {
  return {
    id: 'fq' + n,
    text: 'Fake question ' + n,
    order: n,
    ready: true,
    multiplier: 1,
    wordList: null,
    answers: Array.from({ length: answers }, (_, i) => ({ text: 'Fake thing ' + n + '-' + (i + 1), aliases: ['alias ' + n + '-' + (i + 1)] })),
    offBoard: [],
    ...extra,
  };
}

async function storeQuestions(qs: FeudContentQuestion[]) {
  const map: Record<string, unknown> = {};
  for (const q of qs) {
    const { id, ...rest } = q;
    map[id] = rest;
  }
  await db.set(base + '/content/feud', map);
}

describe('Family Feud tab: rows and leader boxes', () => {
  it('removing two of the 10 starting rows makes the leader panel show 8 boxes', async () => {
    const user = userEvent.setup();
    const board = renderBoard();
    await openFeudTab(user);
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    const form = await screen.findByRole('form', { name: 'New Family Feud question' });
    expect(within(form).getAllByRole('button', { name: /^Remove answer/ })).toHaveLength(10);
    // Points prefill from the points-by-rank setting.
    expect(within(form).getByLabelText('Points 1')).toHaveValue(10);
    expect(within(form).getByLabelText('Points 10')).toHaveValue(1);

    await user.type(within(form).getByLabelText('Question'), 'Name a fake colour');
    for (let i = 1; i <= 10; i++) {
      await user.type(within(form).getByLabelText('Answer ' + i), 'Fake colour ' + i);
      await user.type(within(form).getByLabelText('Also accept ' + i + ' (comma separated)'), 'shade ' + i);
    }
    await user.click(within(form).getByRole('button', { name: 'Remove answer 10' }));
    await user.click(within(form).getByRole('button', { name: 'Remove answer 9' }));
    expect(within(form).getAllByRole('button', { name: /^Remove answer/ })).toHaveLength(8);
    await user.click(within(form).getByRole('button', { name: 'Save question' }));
    await waitFor(async () => expect(await questions()).toHaveLength(1));
    board.unmount();
    const [q] = await questions();
    expect(q.answers).toHaveLength(8);
    expect(q.answers[0]).toMatchObject({ text: 'Fake colour 1', aliases: ['shade 1'] });
    expect(q.wordList).toBeNull();
    expect(q.multiplier).toBe(1);

    await openQuestion(db, EVENT, q.id, db.now());
    const teamsMap = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
    const teamId = Object.keys(teamsMap)[0];
    const team = { ...teamsMap[teamId], id: teamId };
    render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    await screen.findByTestId('feud-panel');
    await waitFor(() => expect(screen.getAllByRole('textbox')).toHaveLength(8));
  });
});

describe('Family Feud tab: Try it', () => {
  it('gives the same result and points as the live game', async () => {
    await db.set(base + '/settings/feudRankPoints', [20, 18, 16, 14, 12, 10, 8, 6, 4, 2]);
    const q = fakeQuestion(1, 5, { multiplier: 2, offBoard: ['Fake thing 1-9'] });
    await storeQuestions([q]);
    const user = userEvent.setup();
    renderBoard();
    await openFeudTab(user);
    const item = await screen.findByTestId('qb-feud-item');
    const input = within(item).getByLabelText('Try it');
    const rankPoints = [20, 18, 16, 14, 12, 10, 8, 6, 4, 2];
    for (const typed of ['Fake thing 1-3', 'alias 1-2', 'fake thing 1 4', 'Fake thing 1-9', 'nothing alike zzz', 'Fake thing 1-1']) {
      await user.clear(input);
      await user.type(input, typed);
      const live = scoreAllTeams(q, ['t1'], { t1: { boxes: [typed], updatedAt: 0 } }, rankPoints, [])[0].rows[0];
      const mine = tryAnswer(typed, q, rankPoints);
      expect(mine.points).toBe(live.points);
      expect(mine.rank).toBe(live.rank ?? null);
      const shown = await within(item).findByTestId('qb-feud-try-result-fq1');
      if (typeof live.rank === 'number') {
        expect(shown).toHaveTextContent('Matches #' + live.rank);
        expect(shown).toHaveTextContent(live.points + ' point(s)');
      } else {
        expect(shown).toHaveTextContent('No match');
      }
    }
    // Rank 3 with custom rank points 16, times multiplier 2.
    await user.clear(input);
    await user.type(input, 'Fake thing 1-3');
    expect(await within(item).findByTestId('qb-feud-try-result-fq1')).toHaveTextContent('32 point(s)');
  });
});

describe('Family Feud tab: import and export', () => {
  function generated(questionCount: number, listCount: number, totalWords: number) {
    const qs = Array.from({ length: questionCount }, (_, i) => {
      const q = fakeQuestion(i + 1, 3 + (i % 6), { multiplier: (i % 3) + 1, wordList: 'list-' + ((i % listCount) + 1), ready: i % 4 !== 0 });
      return { ...q, offBoard: ['other ' + (i + 1)], answers: q.answers.map((a, j) => ({ ...a, points: 10 - j })) };
    });
    const wordLists: WordListMap = {};
    let made = 0;
    for (let l = 1; l <= listCount; l++) {
      const count = l === listCount ? totalWords - made : Math.floor(totalWords / listCount);
      made += count;
      wordLists['list-' + l] = { label: 'Fake list ' + l, words: Array.from({ length: count }, (_, w) => 'Fake word ' + l + '-' + (w + 1)) };
    }
    return { questions: qs, wordLists };
  }

  it('import then export gives back the same data, including word lists', async () => {
    const data = generated(4, 3, 60);
    const file = JSON.stringify(data);
    const parsed = parseFeudImport(file);
    expect(parsed.ok).toBe(true);
    expect((await importFeud(db, EVENT, parsed)).ok).toBe(true);
    const out = JSON.parse(exportFeud(await questions(), await lists()));
    const byOrder = [...data.questions].sort((a, b) => a.order - b.order);
    // Points equal to the points-by-rank setting are left out on import (ticket #80); edited ones stay.
    const expected = byOrder.map((q) => ({
      ...q,
      answers: q.answers.map((a: { points?: number }, i: number) => {
        if (a.points !== undefined && a.points === (RANK_POINTS[i] ?? 0)) {
          const { points: _p, ...rest } = a;
          void _p;
          return rest;
        }
        return a;
      }),
    }));
    expect(out.questions).toEqual(expected);
    expect(out.wordLists).toEqual(data.wordLists);

    // Through the page: paste the export back, import, export again.
    const user = userEvent.setup();
    renderBoard();
    await openFeudTab(user);
    const exported = exportFeud(await questions(), await lists());
    const box = screen.getByLabelText('Paste JSON to import', { selector: '#qb-import-feud' });
    await user.click(box);
    await user.paste(exported);
    await user.click(screen.getAllByRole('button', { name: 'Import' })[0]);
    await screen.findByText(/Imported 4 question/);
    expect(exportFeud(await questions(), await lists())).toBe(exported);
  });

  it('imports 20 questions and 17 word lists (1,500 words) in one step', async () => {
    const data = generated(20, 17, 1500);
    expect(Object.values(data.wordLists).reduce((n, l) => n + l.words.length, 0)).toBe(1500);
    const user = userEvent.setup();
    renderBoard();
    await openFeudTab(user);
    const box = screen.getByLabelText('Paste JSON to import', { selector: '#qb-import-feud' });
    await user.click(box);
    await user.paste(JSON.stringify(data));
    await user.click(screen.getAllByRole('button', { name: 'Import' })[0]);
    await screen.findByText(/Imported 20 question\(s\) and 17 word list/);
    expect(await questions()).toHaveLength(20);
    const stored = await lists();
    expect(Object.keys(stored)).toHaveLength(17);
    expect(Object.values(stored).reduce((n, l) => n + l.words.length, 0)).toBe(1500);
    expect(await screen.findAllByTestId('qb-feud-item')).toHaveLength(20);
  });

  it('reports bad JSON without changing anything', () => {
    expect(parseFeudImport('{nope').ok).toBe(false);
    expect(parseFeudImport(JSON.stringify({ wordLists: { only: { label: 'Fake only', words: ['a'] } } })).ok).toBe(false);
    expect(parseFeudImport('[]').ok).toBe(false);
    expect(parseFeudImport(JSON.stringify({ questions: [] })).ok).toBe(false);
    expect(parseFeudImport(JSON.stringify({ questions: [{ id: 'a', text: '' }] })).ok).toBe(false);
  });
});

describe('Edited answer points', () => {
  const rp = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  const withEdit = (extra: Partial<FeudContentQuestion> = {}) => {
    const q = fakeQuestion(1, 5, extra);
    q.answers[4] = { ...q.answers[4], points: 9 };
    return q;
  };
  const live = (q: FeudContentQuestion, rank: number[], typed: string) =>
    scoreAllTeams(q, ['t1'], { t1: { boxes: [typed], updatedAt: 0 } }, rank, [])[0].rows[0].points;

  it('rank 5 edited to 9 gives 9 in the live score, the Try it box and a rescore', () => {
    const q = withEdit();
    expect(live(q, rp, 'Fake thing 1-5')).toBe(9);
    expect(tryAnswer('Fake thing 1-5', q, rp).points).toBe(9);
    expect(live(q, rp, 'Fake thing 1-4')).toBe(7);
  });

  it('a change to the points-by-rank setting moves answers without their own points only', () => {
    const q = withEdit();
    const changed = [20, 18, 16, 14, 12, 10, 8, 6, 4, 2];
    expect(live(q, changed, 'Fake thing 1-4')).toBe(14);
    expect(live(q, changed, 'Fake thing 1-5')).toBe(9);
  });

  it('a 2x question doubles an edited value', () => {
    const q = withEdit({ multiplier: 2 });
    expect(live(q, rp, 'Fake thing 1-5')).toBe(18);
    expect(tryAnswer('Fake thing 1-5', q, rp).points).toBe(18);
  });

  it('saving leaves out points that equal the setting and keeps edited ones', async () => {
    const q = fakeQuestion(1, 5);
    q.answers[0] = { ...q.answers[0], points: 10 };
    q.answers[4] = { ...q.answers[4], points: 9 };
    expect((await saveFeudQuestion(db, EVENT, q, null)).ok).toBe(true);
    const [saved] = await questions();
    expect(saved.answers[0].points).toBeUndefined();
    expect(saved.answers[4].points).toBe(9);
  });
});

describe('Word lists import', () => {
  it('accepts a word-lists file that has no questions, bare or wrapped', () => {
    const lists = { 'wl-x': { label: 'Fake X', words: ['Fake x1', 'Fake x2'] }, 'wl-y': { label: 'Fake Y', words: ['Fake y1'] } };
    const bare = parseWordListsImport(JSON.stringify(lists));
    expect(bare.ok).toBe(true);
    expect(Object.keys(bare.lists)).toEqual(['wl-x', 'wl-y']);
    const wrapped = parseWordListsImport(JSON.stringify({ wordLists: { 'wl-z': { label: 'Fake Z', words: ['Fake z1'] } } }));
    expect(wrapped.ok).toBe(true);
    expect(Object.keys(wrapped.lists)).toEqual(['wl-z']);
  });
});

describe('Family Feud tab: warnings and word lists', () => {
  const list = { label: 'Fake fruit list', words: ['Fake apple', 'Fake apples', 'Fake banana', 'Fake kiwi', 'Fake pear'] };

  it('warns about shared wording, missing aliases, more than 10 answers and answers missing from the list', () => {
    const q = fakeQuestion(1, 11, { wordList: 'fruits' });
    q.answers[0] = { text: 'Fake apple', aliases: [] };
    q.answers[1] = { text: 'Fake mango', aliases: ['Fake apple', 'mango fake'] };
    q.answers[2] = { text: 'Fake pear', aliases: ['pear fake'] };
    const w = feudWarnings(q, { fruits: list });
    expect(w.some((x) => x.includes('More than 10'))).toBe(true);
    expect(w.some((x) => x.includes('has no "Also accept"'))).toBe(true);
    expect(w.some((x) => x.includes('share the same accepted wording'))).toBe(true);
    expect(w.some((x) => x.includes('"Fake mango" is missing from the word list'))).toBe(true);
    expect(w.some((x) => x.includes('"Fake apple" is missing'))).toBe(false);
  });

  it('adds list words that are not answers to "Not on the board", and asks before adding words that match an answer', async () => {
    await db.set(base + '/wordLists/fruits', list);
    const user = userEvent.setup();
    renderBoard();
    await openFeudTab(user);
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    const form = await screen.findByRole('form', { name: 'New Family Feud question' });
    await user.type(within(form).getByLabelText('Question'), 'Name a fake fruit');
    for (let i = 10; i >= 3; i--) await user.click(within(form).getByRole('button', { name: 'Remove answer ' + i }));
    await user.type(within(form).getByLabelText('Answer 1'), 'Fake apple');
    await user.type(within(form).getByLabelText('Also accept 1 (comma separated)'), 'apple');
    await user.type(within(form).getByLabelText('Answer 2'), 'Fake banana');
    await user.type(within(form).getByLabelText('Also accept 2 (comma separated)'), 'banana');
    await user.selectOptions(within(form).getByLabelText('Suggestions'), 'fruits');
    await user.click(within(form).getByRole('button', { name: 'Save question' }));
    const warn = await within(form).findByTestId('qb-feud-warnings');
    const box = within(warn).getByRole('checkbox', { name: /Fake apples/ });
    expect(box).not.toBeChecked();
    await user.click(within(warn).getByRole('button', { name: 'Save anyway' }));
    await waitFor(async () => expect(await questions()).toHaveLength(1));
    const [q] = await questions();
    expect(q.wordList).toBe('fruits');
    expect(q.offBoard).toEqual(expect.arrayContaining(['Fake kiwi', 'Fake pear']));
    expect(q.offBoard).not.toContain('Fake apples');
    expect(q.offBoard).not.toContain('Fake apple');
    // The look-alike from the list no longer scores.
    expect(tryAnswer('Fake kiwi', q, RANK_POINTS).rank).toBeNull();
    expect(tryAnswer('Fake apple', q, RANK_POINTS).rank).toBe(1);
  });

  it('plans list words with matchOne', () => {
    const q = fakeQuestion(1, 1, { answers: [{ text: 'Fake apple', aliases: [] }], wordList: 'fruits' });
    const plan = planListWords(q, list);
    expect(plan.confirm.map((c) => c.word)).toEqual(['Fake apples']);
    expect(plan.add).toEqual(['Fake banana', 'Fake kiwi', 'Fake pear']);
    expect(applyListWords(q, plan, new Set(['Fake apples'])).offBoard).toEqual(['Fake banana', 'Fake kiwi', 'Fake pear', 'Fake apples']);
  });

  it('adds and edits a word list in the Word lists section', async () => {
    const user = userEvent.setup();
    renderBoard();
    await openFeudTab(user);
    const section = await screen.findByTestId('qb-wordlists');
    await user.click(within(section).getByRole('button', { name: 'Add word list' }));
    await user.type(within(section).getByLabelText('Label'), 'Fake animals');
    await user.type(within(section).getByLabelText('Words (one per line)'), 'Fake cat\nFake dog\nFake cow');
    await user.click(within(section).getByRole('button', { name: 'Save word list' }));
    await waitFor(async () => expect(Object.keys(await lists())).toEqual(['fake-animals']));
    expect((await lists())['fake-animals']).toEqual({ label: 'Fake animals', words: ['Fake cat', 'Fake dog', 'Fake cow'] });
    await user.click(await within(section).findByRole('button', { name: 'Edit word list: Fake animals' }));
    const words = within(section).getByLabelText('Words (one per line)');
    await user.clear(words);
    await user.type(words, 'Fake cat\nFake dog');
    await user.click(within(section).getByRole('button', { name: 'Save word list' }));
    await waitFor(async () => expect((await lists())['fake-animals'].words).toEqual(['Fake cat', 'Fake dog']));
  });
});

describe('Family Feud tab: 360px layout', () => {
  it('uses full-width fields and 44px tap targets', async () => {
    const css = readFileSync('src/features/questions/questions.css', 'utf8');
    expect(css).toMatch(/\.qb-form input[^{]*\{[^}]*width: 100%/);
    expect(css).toMatch(/\.qb-feud-answer \.btn[^{]*\{[^}]*min-height: 44px/);
    const user = userEvent.setup();
    renderBoard();
    const tab = await openFeudTab(user);
    expect(tab.querySelector('.qb-feud-answers')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add question' }));
    const form = await screen.findByRole('form', { name: 'New Family Feud question' });
    expect(form).toHaveClass('qb-form');
  });
});
