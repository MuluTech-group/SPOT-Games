import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import type { Team } from '../../lib/domain/types';
import type { ScoreEntry } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import {
  bestThisRound,
  feudGamePath,
  readBoard,
  feudPracticeSubmissionsPath,
  feudSubmissionPath,
} from './feudData';
import {
  lockQuestion,
  nextQuestion,
  openQuestion,
  revealAllRemaining,
  revealAnswer,
  revealQuestion,
  selectQuestion,
  setResultsShown,
  startAnswers,
  startPractice,
} from './feudGame';
import FamilyFeudHostPage, { FeudProjectorView } from './index';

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
  await setSimplePoints(db, EVENT);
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
    await lockQuestion(db, EVENT, 2000);
    await revealQuestion(db, EVENT, 3000);
    const after = await publicState();
    expect(after.fact ?? null).toBeNull();
    expect(after.source ?? null).toBeNull();
    expect(after.board).toHaveLength(4);
  });

  it('the next question clears the board, fact and source from the public state', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await lockQuestion(db, EVENT, 2000);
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
    await lockQuestion(db, EVENT, 2000);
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
    await lockQuestion(db, EVENT, 2000);
    await revealQuestion(db, EVENT, 3000);
    await setResultsShown(db, EVENT, true);
    renderProjector();
    expect(await screen.findByTestId('feud-screen-source')).toHaveTextContent('Only a source');
    expect(screen.getByTestId('feud-screen-fact').querySelector('.feud-screen-fact-text')).toBeNull();
  });
});

describe('T48 mixed-order per-answer reveal', () => {
  it('answers not revealed yet are not in the public state, and can be revealed in any order with team counts', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake answer 5', 'Fake answer 2']);
    await submit(Q1, teamIds[1], ['Fake answer 5']);
    await lockQuestion(db, EVENT, 2000);

    // Reveal rank 5 first, then rank 2 (mixed order)
    expect((await revealAnswer(db, EVENT, 5, 3000)).ok).toBe(true);
    let state = await publicState();
    expect(JSON.stringify(state)).toContain('Fake answer 5');
    expect(JSON.stringify(state)).not.toContain('Fake answer 1"');
    // Points and results are NOT written before the last answer is revealed!
    expect(await db.get(base + '/scoreLog')).toBeNull();
    expect((await db.get<{ result?: unknown }>(feudSubmissionPath(EVENT, Q1, teamIds[0])))?.result).toBeUndefined();

    expect((await revealAnswer(db, EVENT, 2, 3100)).ok).toBe(true);
    // Cannot reveal the same rank twice
    expect((await revealAnswer(db, EVENT, 5, 3200)).ok).toBe(false);

    renderProjector();
    const board = await screen.findByTestId('feud-screen-board');
    expect(board).toHaveTextContent('Fake answer 5');
    expect(board).toHaveTextContent('2 teams');
    expect(board).toHaveTextContent('Fake answer 2');
    expect(board).toHaveTextContent('1 team');
    expect(board).not.toHaveTextContent('Fake answer 1');
    expect(board.querySelectorAll('li')).toHaveLength(10);

    // Reveal all the rest writes points and results once
    expect((await revealAllRemaining(db, EVENT, 3500)).ok).toBe(true);
    state = await publicState();
    expect(state.board).toHaveLength(10);
    expect(state.fact).toBe(FACT);
    await waitFor(() => expect(board).toHaveTextContent('No team'));
    const sub = await db.get<{ result?: { total: number } }>(feudSubmissionPath(EVENT, Q1, teamIds[0]));
    expect(sub?.result?.total).toBe(6 + 9); // rank 5 (6pt) + rank 2 (9pt)
    const log = (await db.get<Record<string, unknown>>(base + '/scoreLog')) ?? {};
    expect(Object.keys(log).length).toBeGreaterThan(0);
  });

  it('the host page has one Reveal button per answer and Reveal all the rest, with no one-by-one checkbox', async () => {
    await unlock();
    await openQuestion(db, EVENT, Q1, db.now());
    const view = renderHost();
    await screen.findByTestId('feud-main-button');
    // No reveal button while answers are open
    expect(screen.queryByTestId('feud-reveal-btn-1')).toBeNull();
    expect(screen.queryByTestId('feud-reveal-all')).toBeNull();
    expect(screen.queryByTestId('feud-one-by-one')).toBeNull();

    await lockQuestion(db, EVENT, db.now());
    const user = userEvent.setup();
    const btn3 = await screen.findByTestId('feud-reveal-btn-3');
    await user.click(btn3);
    await screen.findByTestId('feud-revealed-3');
    expect(screen.queryByTestId('feud-reveal-btn-3')).toBeNull();

    await new Promise((r) => setTimeout(r, 350));
    await user.click(screen.getByTestId('feud-reveal-all'));
    await waitFor(async () => expect((await publicState()).board).toHaveLength(10));
    expect(screen.queryByTestId('feud-reveal-all')).toBeNull();
    view.unmount();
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
    await lockQuestion(db, EVENT, 2000);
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
    await lockQuestion(db, EVENT, 2000);
    renderProjector();
    await screen.findByTestId('feud-screen-question');
    expect(screen.queryByTestId('feud-screen-best')).toBeNull();
  });

  it('practice shows no "Best this round"', async () => {
    await startPractice(db, EVENT, 1000);
    await startAnswers(db, EVENT, 6000);
    await db.set(feudPracticeSubmissionsPath(EVENT) + '/' + teamIds[0], { boxes: ['Fake practice one'], updatedAt: 6500 });
    await lockQuestion(db, EVENT, 7000);
    await revealQuestion(db, EVENT, 8000);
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
    await lockQuestion(db, EVENT, 2000);
    await revealQuestion(db, EVENT, 3000);
  }

  it('the results stage can only be switched on for a revealed board', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    expect((await setResultsShown(db, EVENT, true)).ok).toBe(false);
    expect((await publicState()).resultsShown ?? null).toBeNull();
    await lockQuestion(db, EVENT, 2000);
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
    await lockQuestion(db, EVENT, 5000);
    await revealQuestion(db, EVENT, 6000);
    expect((await publicState()).resultsShown ?? null).toBeNull();
    await setResultsShown(db, EVENT, true);
    await selectQuestion(db, EVENT, Q1);
    expect((await publicState()).resultsShown ?? null).toBeNull();
  });

  it('practice cannot switch to the results stage', async () => {
    await startPractice(db, EVENT, 1000);
    await startAnswers(db, EVENT, 6000);
    await lockQuestion(db, EVENT, 7000);
    await revealQuestion(db, EVENT, 8000);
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

    await lockQuestion(db, EVENT, 2000);
    await revealAnswer(db, EVENT, 10, 2500);
    expect(await screen.findByTestId('feud-reveal-all')).toBeInTheDocument();
    expect(screen.queryByTestId('feud-results-toggle')).toBeNull();
    await revealAllRemaining(db, EVENT, 3000);
    const toggle = await screen.findByTestId('feud-results-toggle');
    expect(toggle).toHaveTextContent('Show fun fact and top teams');

    const projector = renderProjector();
    await screen.findAllByTestId('feud-screen-board');
    await userEvent.click(toggle);
    await waitFor(async () => expect((await publicState()).resultsShown).toBe(true));
    expect(await screen.findByTestId('feud-results-stage')).toHaveTextContent(FACT);
    expect(screen.queryByTestId('feud-screen-board')).toBeNull();
    const back = await screen.findByTestId('feud-results-toggle');
    expect(back).toHaveTextContent('Back to board');
    await userEvent.click(back);
    await waitFor(async () => expect((await publicState()).resultsShown ?? null).toBeNull());
    expect(await screen.findByTestId('feud-screen-board')).toBeInTheDocument();
    expect(screen.queryByTestId('feud-screen-fact')).toBeNull();
    projector.unmount();
  });

  it('a revealed question without a fact, a source or scored teams offers no results button', async () => {
    await unlock();
    await openQuestion(db, EVENT, Q2, 1000);
    await lockQuestion(db, EVENT, 2000);
    await revealQuestion(db, EVENT, 3000);
    renderHost();
    await screen.findByTestId('feud-main-button');
    await screen.findByText('Name another fake thing');
    expect(screen.queryByTestId('feud-results-toggle')).toBeNull();
  });
});

describe('T48 Reveal all the rest (restored regression)', () => {
  async function lockedWithTwoRevealed() {
    await unlock();
    await openQuestion(db, EVENT, Q1, db.now() - 5000);
    await submit(Q1, teamIds[0], ['Fake answer 3']);
    await lockQuestion(db, EVENT, db.now() - 3000);
    const view = renderHost();
    const user = userEvent.setup();
    // Reveal two answers one by one, in mixed order.
    await user.click(await screen.findByTestId('feud-reveal-btn-7'));
    await screen.findByTestId('feud-revealed-7');
    await new Promise((r) => setTimeout(r, 350));
    await user.click(screen.getByTestId('feud-reveal-btn-2'));
    await screen.findByTestId('feud-revealed-2');
    expect(readBoard((await publicState()).board)).toHaveLength(2);
    expect(await db.get(base + '/scoreLog')).toBeNull();
    await new Promise((r) => setTimeout(r, 350));
    return { view, user };
  }

  async function expectRevealedOnce() {
    await waitFor(async () => expect(readBoard((await publicState()).board)).toHaveLength(10));
    await waitFor(() => expect(screen.queryByTestId('feud-reveal-all')).toBeNull());
    const state = await publicState();
    expect(state.status).toEqual({ status: 'revealed', state: 'open' });
    expect(state.questionId).toBe(Q1);
    const log = (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
    expect(Object.keys(log)).toHaveLength(6);
    expect(log['feud-' + Q1 + '-' + teamIds[0]]?.points).toBe(8);
    return { state, log };
  }

  it('"Reveal all the rest" reveals the remaining answers, and a second tap right after does no harm', async () => {
    const { view } = await lockedWithTwoRevealed();
    const revealAll = screen.getByTestId('feud-reveal-all');
    // Two quick clicks (like a touch double-tap) reveal the rest once.
    revealAll.click();
    revealAll.click();
    const { state, log } = await expectRevealedOnce();
    // A late second tap on the same (now removed) button changes nothing.
    revealAll.click();
    await new Promise((r) => setTimeout(r, 200));
    expect(await publicState()).toEqual(state);
    expect((await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {}).toEqual(log);
    view.unmount();
  });

  it('a double tap on the main button "Reveal all the rest" does not also press "Next question"', async () => {
    const { view, user } = await lockedWithTwoRevealed();
    const main = screen.getByTestId('feud-main-button');
    expect(main).toHaveTextContent('Reveal all the rest');
    // Two quick clicks (like a touch double-tap). The second lands on the same button,
    // which now reads "Next question".
    main.click();
    main.click();
    const { state, log } = await expectRevealedOnce();
    await new Promise((r) => setTimeout(r, 200));
    expect(await publicState()).toEqual(state);
    expect((await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {}).toEqual(log);

    // After the 2-second step cooldown ends, Next question works normally (no countdown).
    await waitFor(() => expect(screen.getByTestId('feud-main-button')).toBeEnabled(), { timeout: 3000 });
    await user.click(screen.getByTestId('feud-main-button'));
    await waitFor(async () => expect((await publicState()).questionId).toBe(Q2));
    expect((await publicState()).status).toEqual({ status: 'shown', state: 'open' });
    expect((await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {}).toEqual(log);
    view.unmount();
  });
});
