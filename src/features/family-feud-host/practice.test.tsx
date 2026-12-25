import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import {
  FAKE_FEUD_QUESTIONS,
  PRACTICE_FEUD_QUESTION,
  PRACTICE_ID,
  PRACTICE_LABEL,
  feudSubmissionPath,
  readBoard,
  type FeudSubmission,
} from './feudData';
import {
  endPractice,
  lockQuestion,
  nextQuestion,
  openQuestion,
  pressMainButton,
  revealAllRemaining,
  revealAnswer,
  revealQuestion,
  startAnswers,
  startPractice,
} from './feudGame';
import FamilyFeudHostPage, { FeudProjectorView } from './index';
import { MemoryRouter } from 'react-router-dom';
import { hashPin, markUnlocked } from '../auth/pin';
import FamilyFeudPanel from '../family-feud-panel';

const EVENT = 'feud-practice-test';
const base = 'events/' + EVENT;
const Q1 = 'fake-feud-1';
const Q2 = 'fake-feud-2';
const practiceSubs = base + '/submissions/family-feud/' + PRACTICE_ID;

let db: Db;
let teamIds: string[];

async function setup() {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 4, eventId: EVENT });
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
  await db.set(base + '/scoreLog', null);
  window.localStorage.clear();
}

async function log(): Promise<Record<string, ScoreEntry>> {
  return (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
}

async function game(): Promise<Record<string, unknown>> {
  return (await db.get<Record<string, unknown>>(base + '/games/family-feud')) ?? {};
}

async function submitPractice(teamId: string, boxes: string[]) {
  // Saved like the phone does (#150): with the id of the current practice round.
  const practiceRound = (await game()).practiceRound;
  await db.set(practiceSubs + '/' + teamId, { boxes, updatedAt: db.now(), ...(typeof practiceRound === 'number' ? { practiceRound } : {}) });
}

beforeEach(setup);

describe('Family Feud practice question', () => {
  it('a full practice round uses the same steps and writes no score entry', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await db.set(feudSubmissionPath(EVENT, Q1, teamIds[0]), { boxes: ['Fake apple'], updatedAt: 1500 });
    await lockQuestion(db, EVENT, 1800);
    await revealQuestion(db, EVENT, 2000);
    await db.update(base + '/games/family-feud', { status: 'closed' });
    const before = await log();
    expect(Object.keys(before).length).toBeGreaterThan(0);
    const contentBefore = await db.get(base + '/content/feud');

    await startPractice(db, EVENT, 10000);
    let g = await game();
    expect(g.questionId).toBe(PRACTICE_ID);
    expect(g.status).toEqual({ status: 'countdown', state: 'open' });
    expect(g.boxCount ?? null).toBeNull();
    expect(g.wordList ?? null).toBeNull();

    // After 5s countdown, Start answers opens plain boxes
    await startAnswers(db, EVENT, 15000);
    g = await game();
    expect(g.boxCount).toBe(4);
    expect(g.wordList ?? null).toBeNull();
    await submitPractice(teamIds[0], ['Fake practice one', '', '', '']);
    await submitPractice(teamIds[1], ['nothing fake', '', '', '']);
    await lockQuestion(db, EVENT, 20000);
    // Before reveal: no result written
    expect((await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[0]))?.result).toBeUndefined();
    await revealQuestion(db, EVENT, 25000);
    const sub = await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[0]);
    expect(sub?.result?.total).toBeGreaterThan(0);
    expect(await log()).toEqual(before);
    expect(await db.get(base + '/content/feud')).toEqual(contentBefore);
    const shown = readBoard((await game()).board).map((e) => e.text);
    expect(shown).toEqual(PRACTICE_FEUD_QUESTION.answers.map((a) => a.text));
  });

  it('after practice, the main button starts the first unplayed real question', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await lockQuestion(db, EVENT, 1500);
    await revealQuestion(db, EVENT, 2000);
    await db.update(base + '/games/family-feud', { status: 'closed' });

    await startPractice(db, EVENT, 10000);
    await startAnswers(db, EVENT, 15000);
    await lockQuestion(db, EVENT, 16000);
    await pressMainButton(db, EVENT, 17000); // Reveal all the rest
    expect((await game()).practice).toBe(true);
    await pressMainButton(db, EVENT, 18000); // End practice
    let g = await game();
    expect(g.status).toBe('closed');
    expect(g.questionId).toBe(Q2);
    expect(g.practice ?? null).toBeNull();
    await pressMainButton(db, EVENT, 19000); // Start game
    g = await game();
    expect(g.status).toEqual({ status: 'countdown', state: 'open' });
    expect(g.questionId).toBe(Q2);
  });

  it('practice can run twice in a row and starts empty each time', async () => {
    await startPractice(db, EVENT, 1000);
    const round1 = (await game()).practiceRound;
    await startAnswers(db, EVENT, 6000);
    await submitPractice(teamIds[0], ['Fake practice two', '', '', '']);
    await lockQuestion(db, EVENT, 7000);
    await revealQuestion(db, EVENT, 8000);
    await endPractice(db, EVENT, 9000);
    await startPractice(db, EVENT, 10000);
    expect(await db.get(practiceSubs)).toBeNull();
    expect((await game()).practiceRound).not.toBe(round1);
    await startAnswers(db, EVENT, 15000);
    await submitPractice(teamIds[0], ['Fake practice three', '', '', '']);
    await lockQuestion(db, EVENT, 16000);
    await revealQuestion(db, EVENT, 17000);
    await startPractice(db, EVENT, 18000);
    expect(await db.get(practiceSubs)).toBeNull();
    expect(await log()).toEqual({});
  });

  it('Start practice is refused while a question is open', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    expect((await startPractice(db, EVENT, 2000)).ok).toBe(false);
    expect((await game()).questionId).toBe(Q1);
  });

  it('the practice label shows on the leader page and the projector view, with plain boxes', async () => {
    const t0 = db.now() - 6000;
    await startPractice(db, EVENT, t0);
    await startAnswers(db, EVENT, db.now());
    const team = { id: teamIds[0], ...(await db.get<Team>(base + '/teams/' + teamIds[0]))! };
    const panel = render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    expect(await screen.findByTestId('feud-panel-practice')).toHaveTextContent(PRACTICE_LABEL);
    expect(await screen.findAllByRole('textbox')).toHaveLength(4);
    const user = userEvent.setup();
    await user.type(screen.getAllByRole('textbox')[0], 'Fake practice one');
    panel.unmount();

    render(<FeudProjectorView db={db} eventId={EVENT} />);
    expect(await screen.findByTestId('feud-screen-practice')).toHaveTextContent(PRACTICE_LABEL);
    expect(screen.getByTestId('feud-screen-question')).toHaveTextContent(PRACTICE_FEUD_QUESTION.text);
    expect(screen.queryByText('Fake practice one')).toBeNull();
    await act(async () => {
      await lockQuestion(db, EVENT);
      await revealQuestion(db, EVENT);
    });
    expect(await screen.findByText('Fake practice one')).toBeInTheDocument();
  });

  it('reconnecting after a practice restart clears old boxes and does not save them into the new round', async () => {
    const t0 = db.now() - 6000;
    await startPractice(db, EVENT, t0);
    await startAnswers(db, EVENT, db.now());
    const team = { id: teamIds[0], ...(await db.get<Team>(base + '/teams/' + teamIds[0]))! };
    render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    const boxes = await screen.findAllByRole('textbox');
    const user = userEvent.setup();
    await user.type(boxes[0], 'Fake practice three');
    await submitPractice(teamIds[0], ['Fake practice three', '', '', '']);
    await act(async () => {
      await lockQuestion(db, EVENT);
      await revealQuestion(db, EVENT);
    });

    const g1 = await game();
    const t1 = db.now();
    await act(async () => {
      await db.set(base + '/games/family-feud', {
        ...g1,
        status: 'open',
        opensAt: t1,
        endsAt: t1 + 90_000,
        lockedAt: null,
        practiceRound: Number(g1.practiceRound ?? 1) + 1,
        board: null,
      });
    });

    const round2Boxes = await screen.findAllByRole('textbox');
    expect(round2Boxes[0]).toHaveValue('');
    expect(round2Boxes[1]).toHaveValue('');

    await user.type(round2Boxes[1], 'Fake practice one');
    await waitFor(async () => {
      const saved = await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[0]);
      expect(saved?.boxes?.[1]).toBe('Fake practice one');
    });
    const saved = await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[0]);
    expect(saved?.boxes?.[0]).toBe('');
    expect(saved?.boxes?.[1]).toBe('Fake practice one');
  });

  it('the host page shows Start practice while no question is open', async () => {
    const hash = await hashPin('2468');
    await db.update(base + '/settings', { staffPinHash: hash });
    markUnlocked(hash);
    render(
      <MemoryRouter>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByTestId('feud-start-practice'));
    expect(await screen.findByTestId('feud-practice-label')).toHaveTextContent(PRACTICE_LABEL);
    expect(screen.queryByTestId('feud-start-practice')).toBeNull();
  });

  it('nextQuestion on practice calls endPractice', async () => {
    await startPractice(db, EVENT, 1000);
    await startAnswers(db, EVENT, 6000);
    await lockQuestion(db, EVENT, 7000);
    await revealQuestion(db, EVENT, 8000);
    const r = await nextQuestion(db, EVENT, 9000);
    expect(r.ok).toBe(true);
    expect((await game()).status).toBe('closed');
  });
});

describe('Family Feud practice review fixes (restored for T48)', () => {
  it('after a practice reveal, a team that typed nothing sees its practice result', async () => {
    const t0 = db.now() - 6000;
    await startPractice(db, EVENT, t0);
    await startAnswers(db, EVENT, db.now());
    // teamIds[0] types an answer; teamIds[1] leaves every box empty.
    await submitPractice(teamIds[0], ['Fake practice one', '', '', '']);
    await lockQuestion(db, EVENT);
    await revealQuestion(db, EVENT);
    const empty = await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[1]);
    expect(empty?.result).toBeTruthy();
    expect(empty?.updatedAt).toBeUndefined();

    const team = { id: teamIds[1], ...(await db.get<Team>(base + '/teams/' + teamIds[1]))! };
    const panel = render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    expect(await screen.findByTestId('feud-total')).toHaveTextContent('Practice, no points. Team total: 0 point(s)');
    expect(screen.queryByText('Loading your results…')).toBeNull();
    panel.unmount();

    // Same after a refresh (the panel mounts fresh on the revealed practice).
    render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    expect(await screen.findByTestId('feud-total')).toHaveTextContent('Practice, no points. Team total: 0 point(s)');
    expect(screen.queryByText('Loading your results…')).toBeNull();

    // A team that typed still sees its result too.
    const typed = { id: teamIds[0], ...(await db.get<Team>(base + '/teams/' + teamIds[0]))! };
    render(<FamilyFeudPanel team={typed} eventId={EVENT} db={db} />);
    expect((await screen.findAllByTestId('feud-total')).length).toBeGreaterThan(1);
  });

  it('an earlier practice round result left on a reconnecting phone is still ignored in the new open round', async () => {
    const t0 = db.now() - 6000;
    await startPractice(db, EVENT, t0);
    await startAnswers(db, EVENT, db.now());
    const team = { id: teamIds[1], ...(await db.get<Team>(base + '/teams/' + teamIds[1]))! };
    render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    await screen.findAllByRole('textbox');
    await act(async () => {
      await lockQuestion(db, EVENT);
      await revealQuestion(db, EVENT);
    });
    expect(await screen.findByTestId('feud-total')).toHaveTextContent('Practice, no points.');
    const oldSub = await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[1]);

    // Round 2 starts; the new game state (open, new practiceRound) arrives before the cleared submission.
    const g1 = await game();
    const t1 = db.now();
    await act(async () => {
      await db.set(base + '/games/family-feud', {
        ...g1,
        status: 'open',
        opensAt: t1,
        endsAt: t1 + 90_000,
        lockedAt: null,
        practiceRound: Number(g1.practiceRound ?? 1) + 1,
        board: null,
      });
      await db.set(practiceSubs + '/' + teamIds[1], oldSub);
    });
    const boxes = await screen.findAllByRole('textbox');
    expect(boxes[0]).toHaveValue('');
    expect(screen.queryByTestId('feud-total')).toBeNull();
  });

  it('the Family Feud host hides Start practice when a practice question is closed before its reveal', async () => {
    const hash = await hashPin('2468');
    await db.update(base + '/settings', { staffPinHash: hash });
    markUnlocked(hash);
    await startPractice(db, EVENT, db.now() - 6000);
    await startAnswers(db, EVENT, db.now());
    await submitPractice(teamIds[0], ['Fake practice one', '', '', '']);
    const host = render(
      <MemoryRouter initialEntries={['/host/family-feud']}>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await screen.findByTestId('feud-status');
    expect(screen.queryByTestId('feud-start-practice')).toBeNull();

    // Close game on /host writes only status 'closed' and keeps opensAt.
    await act(async () => {
      await db.update(base + '/games/family-feud', { status: 'closed' });
    });
    await waitFor(() => expect(screen.getByTestId('feud-status')).toHaveTextContent('closed'));
    expect(screen.queryByTestId('feud-start-practice')).toBeNull();
    expect(await db.get(practiceSubs + '/' + teamIds[0])).toBeTruthy();
    // The reveal must still be possible, so the practice answers are not lost.
    expect(screen.getByTestId('feud-reveal-all')).toBeInTheDocument();
    host.unmount();

    // After the reveal, Start practice is available again.
    await db.update(base + '/games/family-feud', { status: 'open' });
    await lockQuestion(db, EVENT);
    await revealQuestion(db, EVENT);
    render(
      <MemoryRouter initialEntries={['/host/family-feud']}>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('feud-start-practice')).toBeInTheDocument();
  });
});

describe('T48 practice reveal keeps answers secret until revealed', () => {
  it('practice keeps unrevealed answers out of the public state', async () => {
    await startPractice(db, EVENT, 1000);
    await startAnswers(db, EVENT, 6000);
    await submitPractice(teamIds[0], ['Fake practice one', '', '', '']);
    await lockQuestion(db, EVENT, 7000);
    const texts = PRACTICE_FEUD_QUESTION.answers.map((a) => a.text);
    // Locked, nothing revealed yet: no practice answer is public.
    let s = JSON.stringify(await game());
    for (const t of texts) expect(s).not.toContain(t);
    // Reveal rank 4 only.
    expect((await revealAnswer(db, EVENT, 4, 7500)).ok).toBe(true);
    s = JSON.stringify(await game());
    expect(s).toContain(texts[3]);
    for (const t of texts.slice(0, 3)) expect(s).not.toContain(t);
    // Reveal rank 3 in mixed order.
    expect((await revealAnswer(db, EVENT, 3, 7600)).ok).toBe(true);
    s = JSON.stringify(await game());
    expect(s).toContain(texts[2]);
    expect(s).not.toContain(texts[0]);
    expect(s).not.toContain(texts[1]);
    expect((await revealAllRemaining(db, EVENT, 8000)).ok).toBe(true);
    s = JSON.stringify(await game());
    for (const t of texts) expect(s).toContain(t);
    expect(await log()).toEqual({});
    await endPractice(db, EVENT, 9000);
  });
});
