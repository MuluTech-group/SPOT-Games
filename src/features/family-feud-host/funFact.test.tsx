import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import {
  ONE_BY_ONE_KEY,
  PRACTICE_FEUD_QUESTION,
  bestThisRound,
  feudGamePath,
  feudPracticeSubmissionsPath,
  feudSubmissionPath,
} from './feudData';
import {
  endPractice,
  lockQuestion,
  nextQuestion,
  openQuestion,
  revealNextAnswer,
  revealQuestion,
  scoreQuestion,
  selectQuestion,
  setResultsShown,
  startPractice,
} from './feudGame';
import FamilyFeudHostPage, { FeudProjectorView, ONE_BY_ONE_IGNORE_MS } from './index';

// All content below is generated fake data.
const EVENT = 'feud-fact-test';
const base = 'events/' + EVENT;
const Q1 = 'fake-fact-1';
const Q2 = 'fake-fact-2';
const FACT = 'Sample fact line one. Sample fact line two.';
const SOURCE = 'Sample source';

let db: Db;
let teamIds: string[];
let teamNames: Record<string, string>;

const tenAnswers = Array.from({ length: 10 }, (_, i) => ({ text: 'Fake answer ' + (i + 1), aliases: [] }));

async function setup() {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 6, eventId: EVENT });
  const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
  teamIds = Object.keys(teams).sort();
  teamNames = Object.fromEntries(teamIds.map((id) => [id, teams[id].name]));
  await db.set(base + '/content/feud', {
    [Q1]: { text: 'Name a fake thing', order: 1, ready: true, multiplier: 1, wordList: null, answers: tenAnswers, offBoard: [], fact: FACT, source: SOURCE },
    [Q2]: { text: 'Name another fake thing', order: 2, ready: true, multiplier: 1, wordList: null, answers: tenAnswers.slice(0, 4), offBoard: [] },
  });
  await db.set(base + '/scoreLog', null);
  window.localStorage.clear();
}

beforeEach(setup);

async function publicState(): Promise<Record<string, unknown>> {
  return (await db.get<Record<string, unknown>>(feudGamePath(EVENT))) ?? {};
}

async function submit(q: string, teamId: string, boxes: string[]) {
  await db.set(feudSubmissionPath(EVENT, q, teamId), { boxes, updatedAt: db.now() });
}

async function unlock() {
  const hash = await hashPin('2468');
  await db.set(base + '/settings/staffPinHash', hash);
  markUnlocked(hash);
}

function renderHost(search = '/host/family-feud') {
  return render(
    <MemoryRouter initialEntries={[search]}>
      <FamilyFeudHostPage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
}

function renderProjector() {
  return render(<FeudProjectorView db={db} eventId={EVENT} />);
}

describe('T37 fun fact and source', () => {
  it('fact and source are not in the public state before the reveal, and are copied with the board at the reveal', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    expect(JSON.stringify(await publicState())).not.toContain('Sample fact');
    await lockQuestion(db, EVENT, 2000);
    const before = JSON.stringify(await publicState());
    expect(before).not.toContain('Sample fact');
    expect(before).not.toContain(SOURCE);
    expect(before).not.toContain('Fake answer');
    await revealQuestion(db, EVENT, 3000);
    const after = await publicState();
    expect(after.fact).toBe(FACT);
    expect(after.source).toBe(SOURCE);
    expect((after.board as { rank: number }[]).map((e) => e.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('an older question without fact or source reveals without them', async () => {
    await openQuestion(db, EVENT, Q2, 1000);
    await revealQuestion(db, EVENT, 3000);
    const after = await publicState();
    expect(after.fact ?? null).toBeNull();
    expect(after.source ?? null).toBeNull();
    expect(after.board).toHaveLength(4);
  });

  it('the next question clears the board, fact and source from the public state', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await revealQuestion(db, EVENT, 3000);
    await nextQuestion(db, EVENT);
    const s = await publicState();
    expect(s.board ?? null).toBeNull();
    expect(s.fact ?? null).toBeNull();
    expect(s.source ?? null).toBeNull();
    await openQuestion(db, EVENT, undefined, 4000);
    expect(JSON.stringify(await publicState())).not.toContain('Sample fact');
  });

  it('the projector shows the fact and the source only after the reveal', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    renderProjector();
    await screen.findByTestId('feud-screen-question');
    expect(screen.queryByText(FACT)).toBeNull();
    await revealQuestion(db, EVENT, 3000);
    // Right after the reveal the projector shows the board only: no fact below it.
    expect(await screen.findByText('Fake answer 10')).toBeInTheDocument();
    expect(screen.queryByTestId('feud-screen-fact')).toBeNull();
    expect(screen.queryByText(FACT)).toBeNull();
    // The host then shows the fun fact instead of the board.
    expect((await setResultsShown(db, EVENT, true)).ok).toBe(true);
    expect(await screen.findByTestId('feud-screen-fact')).toHaveTextContent(FACT);
    expect(screen.getByTestId('feud-screen-source')).toHaveTextContent(SOURCE);
    expect(screen.queryByTestId('feud-screen-board')).toBeNull();
    expect(screen.queryByText('Fake answer 10')).toBeNull();
  });

  it('the projector shows the source even when the fact is empty', async () => {
    await db.set(base + '/content/feud/' + Q2 + '/source', 'Only a source');
    await openQuestion(db, EVENT, Q2, 1000);
    await revealQuestion(db, EVENT, 3000);
    await setResultsShown(db, EVENT, true);
    renderProjector();
    expect(await screen.findByTestId('feud-screen-source')).toHaveTextContent('Only a source');
    expect(screen.getByTestId('feud-screen-fact').querySelector('.feud-screen-fact-text')).toBeNull();
  });
});

describe('T37 reveal one by one', () => {
  it('with one by one, answers that are not shown yet are not in the public state; last rank first', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await lockQuestion(db, EVENT, 2000);
    await revealQuestion(db, EVENT, 3000, undefined, { oneByOne: true });
    let text = JSON.stringify(await publicState());
    expect(text).toContain('Fake answer 10');
    for (let i = 1; i <= 9; i++) expect(text).not.toContain('Fake answer ' + i + '"');
    // Fact is copied when the host presses Reveal.
    expect((await publicState()).fact).toBe(FACT);

    await revealNextAnswer(db, EVENT);
    text = JSON.stringify(await publicState());
    expect(text).toContain('Fake answer 9');
    for (let i = 1; i <= 8; i++) expect(text).not.toContain('Fake answer ' + i + '"');

    renderProjector();
    const board = await screen.findByTestId('feud-screen-board');
    expect(board).toHaveTextContent('Fake answer 10');
    expect(board).not.toHaveTextContent('Fake answer 8');
    expect(board.querySelectorAll('li')).toHaveLength(10);

    for (let n = 0; n < 8; n++) await revealNextAnswer(db, EVENT);
    expect((await publicState()).board).toHaveLength(10);
    expect((await revealNextAnswer(db, EVENT)).ok).toBe(false);
  });

  it('"Show all" shows the remaining answers', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await revealQuestion(db, EVENT, 3000, undefined, { oneByOne: true });
    expect((await revealNextAnswer(db, EVENT, true)).ok).toBe(true);
    expect((await publicState()).board).toHaveLength(10);
  });

  it('scoring does not wait for one by one: every team is scored at the reveal', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake answer 3']);
    await revealQuestion(db, EVENT, 3000, undefined, { oneByOne: true });
    const sub = await db.get<{ result?: { total: number } }>(feudSubmissionPath(EVENT, Q1, teamIds[0]));
    expect(sub?.result?.total).toBe(8);
    const log = (await db.get<Record<string, unknown>>(base + '/scoreLog')) ?? {};
    expect(Object.keys(log).length).toBeGreaterThan(0);
  });

  it('practice one by one keeps unshown practice answers out of the public state', async () => {
    await startPractice(db, EVENT, 1000);
    await revealQuestion(db, EVENT, 3000, undefined, { oneByOne: true });
    const texts = PRACTICE_FEUD_QUESTION.answers.map((a) => a.text);
    let s = JSON.stringify(await publicState());
    expect(s).toContain(texts[3]);
    expect(s).not.toContain(texts[0]);
    await revealNextAnswer(db, EVENT);
    s = JSON.stringify(await publicState());
    expect(s).toContain(texts[2]);
    expect(s).not.toContain(texts[1]);
    await revealNextAnswer(db, EVENT, true);
    s = JSON.stringify(await publicState());
    for (const t of texts) expect(s).toContain(t);
    await endPractice(db, EVENT);
  });

  it('the host page offers the choice, remembers it on the device, and shows Reveal next and Show all', async () => {
    await unlock();
    await openQuestion(db, EVENT, Q1, 1000);
    await lockQuestion(db, EVENT, 2000);
    const user = userEvent.setup();
    const view = renderHost();
    const box = await screen.findByTestId('feud-one-by-one');
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(window.localStorage.getItem(ONE_BY_ONE_KEY)).toBe('1');
    await user.click(screen.getByTestId('feud-main-button'));
    await waitFor(async () => expect((await publicState()).board).toHaveLength(1));
    expect(JSON.stringify(await publicState())).not.toContain('Fake answer 1"');
    const revealNext = await screen.findByTestId('feud-reveal-next');
    // Two quick clicks (like a touch double-tap) must reveal only one answer.
    revealNext.click();
    revealNext.click();
    await waitFor(async () => expect((await publicState()).board).toHaveLength(2));
    expect((await publicState()).board).toHaveLength(2);
    await waitFor(() => expect(screen.getByTestId('feud-show-all')).not.toBeDisabled());
    await user.click(screen.getByTestId('feud-show-all'));
    await waitFor(async () => expect((await publicState()).board).toHaveLength(10));
    await waitFor(() => expect(screen.queryByTestId('feud-reveal-steps')).toBeNull());
    view.unmount();
    renderHost();
    expect(await screen.findByTestId('feud-one-by-one')).toBeChecked();
  });

  it('a stray tap on "Reveal one by one" right after "Show all" is ignored; a later tap toggles it', async () => {
    await unlock();
    await openQuestion(db, EVENT, Q1, 1000);
    const user = userEvent.setup();
    renderHost();
    const box = await screen.findByTestId('feud-one-by-one');
    await user.click(box);
    expect(box).toBeChecked();
    await user.click(screen.getByTestId('feud-main-button'));
    await waitFor(async () => expect((await publicState()).board).toHaveLength(1));
    await revealNextAnswer(db, EVENT);
    const showAll = await screen.findByTestId('feud-show-all');
    showAll.click();
    await waitFor(async () => expect((await publicState()).board).toHaveLength(10));
    await waitFor(() => expect(screen.queryByTestId('feud-reveal-steps')).toBeNull());

    // Second tap of a double tap lands on the checkbox: ignored, still on and still saved as on.
    const checkbox = screen.getByTestId('feud-one-by-one') as HTMLInputElement;
    checkbox.click();
    expect(checkbox).toBeChecked();
    expect(window.localStorage.getItem(ONE_BY_ONE_KEY)).toBe('1');

    // After the ignore window, the checkbox works normally again.
    await new Promise((resolve) => setTimeout(resolve, ONE_BY_ONE_IGNORE_MS + 100));
    await user.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(window.localStorage.getItem(ONE_BY_ONE_KEY)).toBe('0');
    await user.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(window.localStorage.getItem(ONE_BY_ONE_KEY)).toBe('1');
  });
});

describe('T37 best this round', () => {
  it('ranks the top 3 with ties sharing a place (1, 1, 3)', () => {
    const best = bestThisRound([
      { teamId: 'a', name: 'Team Alpha', points: 20 },
      { teamId: 'b', name: 'Team Beta', points: 20 },
      { teamId: 'c', name: 'Team Gamma', points: 12 },
      { teamId: 'd', name: 'Team Delta', points: 9 },
      { teamId: 'e', name: 'Team Epsilon', points: 0 },
    ]);
    expect(best.map((t) => [t.place, t.name, t.points])).toEqual([
      [1, 'Team Alpha', 20],
      [1, 'Team Beta', 20],
      [3, 'Team Gamma', 12],
    ]);
    expect(bestThisRound([{ teamId: 'e', name: 'Team Epsilon', points: 0 }])).toEqual([]);
  });

  async function playAndReveal() {
    await openQuestion(db, EVENT, Q1, 1000);
    // Rank points 10..1: answer 1 = 10, answer 2 = 9, answer 4 = 7.
    await submit(Q1, teamIds[0], ['Fake answer 1']);
    await submit(Q1, teamIds[1], ['Fake answer 1']);
    await submit(Q1, teamIds[2], ['Fake answer 2']);
    await submit(Q1, teamIds[3], ['Fake answer 4']);
    await scoreQuestion(db, EVENT, 2000);
    await revealQuestion(db, EVENT, 3000);
  }

  it('the projector shows "Best this round" with the top 3 teams and their points after the reveal', async () => {
    await playAndReveal();
    await setResultsShown(db, EVENT, true);
    renderProjector();
    const best = await screen.findByTestId('feud-screen-best');
    expect(best).toHaveTextContent('Best this round');
    const items = [...best.querySelectorAll('li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    const sortedNames = [teamNames[teamIds[0]], teamNames[teamIds[1]]].sort((a, b) => a.localeCompare(b));
    expect(items).toEqual(['1. ' + sortedNames[0] + ' 10', '1. ' + sortedNames[1] + ' 10', '3. ' + teamNames[teamIds[2]] + ' 9']);
  });

  it('best this round is hidden while scores are hidden (display.boardHidden)', async () => {
    await playAndReveal();
    await db.set(base + '/display/boardHidden', true);
    await setResultsShown(db, EVENT, true);
    renderProjector();
    await screen.findByTestId('feud-screen-fact');
    expect(screen.queryByTestId('feud-screen-best')).toBeNull();
    await db.set(base + '/display/boardHidden', false);
    expect(await screen.findByTestId('feud-screen-best')).toBeInTheDocument();
  });

  it('best this round is not shown before the reveal', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake answer 1']);
    await scoreQuestion(db, EVENT, 2000);
    renderProjector();
    await screen.findByTestId('feud-screen-question');
    expect(screen.queryByTestId('feud-screen-best')).toBeNull();
  });

  it('practice shows no "Best this round"', async () => {
    await startPractice(db, EVENT, 1000);
    await db.set(feudPracticeSubmissionsPath(EVENT) + '/' + teamIds[0], { boxes: ['Fake practice one'], updatedAt: 1 });
    await revealQuestion(db, EVENT, 3000);
    renderProjector();
    await screen.findByText('Fake practice one');
    expect(screen.queryByTestId('feud-screen-best')).toBeNull();
  });
});

describe('T37 fun fact and top teams as a stage instead of the board (#102 review)', () => {
  async function playAndReveal() {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake answer 1']);
    await submit(Q1, teamIds[1], ['Fake answer 2']);
    await scoreQuestion(db, EVENT, 2000);
    await revealQuestion(db, EVENT, 3000);
  }

  it('the results stage can only be switched on for a revealed board', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    expect((await setResultsShown(db, EVENT, true)).ok).toBe(false);
    expect((await publicState()).resultsShown ?? null).toBeNull();
    await revealQuestion(db, EVENT, 3000);
    expect((await setResultsShown(db, EVENT, true)).ok).toBe(true);
    expect((await publicState()).resultsShown).toBe(true);
    expect((await setResultsShown(db, EVENT, false)).ok).toBe(true);
    expect((await publicState()).resultsShown ?? null).toBeNull();
  });

  it('Next, selecting a question and opening again clear the results stage', async () => {
    await playAndReveal();
    await setResultsShown(db, EVENT, true);
    await nextQuestion(db, EVENT);
    expect((await publicState()).resultsShown ?? null).toBeNull();
    await openQuestion(db, EVENT, undefined, 4000);
    await revealQuestion(db, EVENT, 6000);
    expect((await publicState()).resultsShown ?? null).toBeNull();
    await setResultsShown(db, EVENT, true);
    await selectQuestion(db, EVENT, Q1);
    expect((await publicState()).resultsShown ?? null).toBeNull();
  });

  it('practice cannot switch to the results stage', async () => {
    await startPractice(db, EVENT, 1000);
    await revealQuestion(db, EVENT, 3000);
    expect((await setResultsShown(db, EVENT, true)).ok).toBe(false);
    expect((await publicState()).resultsShown ?? null).toBeNull();
  });

  it('the host button appears after the reveal, switches the projector, and is hidden while answers are still revealed one by one', async () => {
    await unlock();
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake answer 1']);
    renderHost();
    await screen.findByTestId('feud-main-button');
    expect(screen.queryByTestId('feud-results-toggle')).toBeNull();

    await revealQuestion(db, EVENT, 3000, undefined, { oneByOne: true });
    expect(await screen.findByTestId('feud-reveal-next')).toBeInTheDocument();
    expect(screen.queryByTestId('feud-results-toggle')).toBeNull();
    await revealNextAnswer(db, EVENT, true);
    const toggle = await screen.findByTestId('feud-results-toggle');
    expect(toggle).toHaveTextContent('Show fun fact and top teams');

    const projector = renderProjector();
    await screen.findAllByTestId('feud-screen-board');
    await userEvent.click(toggle);
    await waitFor(async () => expect((await publicState()).resultsShown).toBe(true));
    expect(await screen.findByTestId('feud-results-stage')).toHaveTextContent(FACT);
    expect(screen.queryByTestId('feud-screen-board')).toBeNull();
    const back = await screen.findByTestId('feud-results-toggle');
    expect(back).toHaveTextContent('Show the board on the projector');
    await userEvent.click(back);
    await waitFor(async () => expect((await publicState()).resultsShown ?? null).toBeNull());
    expect(await screen.findByTestId('feud-screen-board')).toBeInTheDocument();
    expect(screen.queryByTestId('feud-screen-fact')).toBeNull();
    projector.unmount();
  });

  it('a revealed question without a fact, a source or scored teams offers no results button', async () => {
    await unlock();
    await openQuestion(db, EVENT, Q2, 1000);
    await revealQuestion(db, EVENT, 3000);
    renderHost();
    await screen.findByTestId('feud-main-button');
    await screen.findByText('Name another fake thing');
    expect(screen.queryByTestId('feud-results-toggle')).toBeNull();
  });
});
