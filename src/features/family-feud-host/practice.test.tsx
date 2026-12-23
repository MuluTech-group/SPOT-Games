import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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
  type FeudSubmission,
} from './feudData';
import { endPractice, lockQuestion, nextQuestion, openQuestion, pressMainButton, revealQuestion, scoreIfDue, startPractice } from './feudGame';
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
  await db.set(practiceSubs + '/' + teamId, { boxes, updatedAt: db.now() });
}

beforeEach(setup);

describe('Family Feud practice question', () => {
  it('a full practice round writes no score entry, even with automatic scoring', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await db.set(feudSubmissionPath(EVENT, Q1, teamIds[0]), { boxes: ['Fake apple'], updatedAt: 1500 });
    await revealQuestion(db, EVENT, 2000);
    await nextQuestion(db, EVENT);
    const before = await log();
    expect(Object.keys(before).length).toBeGreaterThan(0);
    const contentBefore = await db.get(base + '/content/feud');

    await startPractice(db, EVENT, 10000);
    const g = await game();
    expect(g.questionId).toBe(PRACTICE_ID);
    expect(g.boxCount).toBe(4);
    expect(g.wordList ?? null).toBeNull();
    expect(g.practiceBoard ?? null).toBeNull();
    await submitPractice(teamIds[0], ['Fake practice one', '', '', '']);
    await submitPractice(teamIds[1], ['nothing fake', '', '', '']);
    // Timer over: the host page's automatic scoring runs, but writes no score.
    await scoreIfDue(db, EVENT, 10000 + 90000 + 5000);
    const sub = await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[0]);
    expect(sub?.result?.total).toBeGreaterThan(0);
    await revealQuestion(db, EVENT, 200000);
    expect(await log()).toEqual(before);
    expect(await db.get(base + '/content/feud')).toEqual(contentBefore);
    const shown = await db.get<string[]>(base + '/games/family-feud/practiceBoard');
    expect(shown).toEqual(PRACTICE_FEUD_QUESTION.answers.map((a) => a.text));
  });

  it('after practice, the main button opens the first unplayed real question', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await revealQuestion(db, EVENT, 2000);
    await pressMainButton(db, EVENT); // Next
    expect((await game()).questionId).toBe(Q2);

    await startPractice(db, EVENT);
    await lockQuestion(db, EVENT);
    await pressMainButton(db, EVENT); // Reveal
    expect((await game()).practice).toBe(true);
    await pressMainButton(db, EVENT); // Next: back to the first unplayed
    let g = await game();
    expect(g.status).toBe('closed');
    expect(g.questionId).toBe(Q2);
    expect(g.practice ?? null).toBeNull();
    await pressMainButton(db, EVENT); // Open
    g = await game();
    expect(g.status).toBe('open');
    expect(g.questionId).toBe(Q2);
  });

  it('practice can run twice in a row and starts empty each time', async () => {
    await startPractice(db, EVENT, 1000);
    const round1 = (await game()).practiceRound;
    await submitPractice(teamIds[0], ['Fake practice two', '', '', '']);
    await revealQuestion(db, EVENT, 2000);
    await endPractice(db, EVENT);
    await startPractice(db, EVENT, 3000);
    expect(await db.get(practiceSubs)).toBeNull();
    expect((await game()).practiceRound).not.toBe(round1);
    await submitPractice(teamIds[0], ['Fake practice three', '', '', '']);
    await revealQuestion(db, EVENT, 4000);
    await startPractice(db, EVENT, 5000);
    expect(await db.get(practiceSubs)).toBeNull();
    expect(await log()).toEqual({});
  });

  it('Start practice is refused while a question is open', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    expect((await startPractice(db, EVENT)).ok).toBe(false);
    expect((await game()).questionId).toBe(Q1);
  });

  it('the practice label shows on the leader page and the projector view, with plain boxes', async () => {
    await startPractice(db, EVENT);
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
    await revealQuestion(db, EVENT);
    expect(await screen.findByText('Fake practice one')).toBeInTheDocument();
  });

  it('reconnecting after a practice restart clears old boxes and does not save them into the new round', async () => {
    const t0 = db.now();
    await startPractice(db, EVENT, t0);
    const team = { id: teamIds[0], ...(await db.get<Team>(base + '/teams/' + teamIds[0]))! };
    render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    const boxes = await screen.findAllByRole('textbox');
    const user = userEvent.setup();
    await user.type(boxes[0], 'Fake practice three');
    await submitPractice(teamIds[0], ['Fake practice three', '', '', '']);
    await lockQuestion(db, EVENT, t0 + 1000);
    await revealQuestion(db, EVENT, t0 + 2000);

    // Simulate reconnecting after Start practice was pressed while offline:
    // games/family-feud arrives with practiceRound 2 BEFORE submissions/family-feud/practice/{teamId} clears.
    const g1 = await game();
    const t1 = db.now();
    await db.set(base + '/games/family-feud', {
      ...g1,
      status: 'open',
      opensAt: t1,
      endsAt: t1 + 90_000,
      lockedAt: null,
      practiceRound: Number(g1.practiceRound ?? 1) + 1,
      practiceBoard: null,
    });

    const round2Boxes = await screen.findAllByRole('textbox');
    expect(round2Boxes[0]).toHaveValue('');
    expect(round2Boxes[1]).toHaveValue('');

    // Now the leader types in box 2; the saved submission must not carry over round 1's box 1.
    await user.type(round2Boxes[1], 'Fake practice one');
    await new Promise((r) => setTimeout(r, 650));
    const saved = await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[0]);
    expect(saved?.boxes).toEqual(['', 'Fake practice one', '', '']);
  });
});

describe('Family Feud practice review fixes', () => {
  it('after a practice reveal, a team that typed nothing sees its practice result', async () => {
    const t0 = db.now();
    await startPractice(db, EVENT, t0);
    // teamIds[0] types an answer; teamIds[1] leaves every box empty.
    await submitPractice(teamIds[0], ['Fake practice one', '', '', '']);
    await revealQuestion(db, EVENT, t0 + 2000);
    const empty = await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[1]);
    expect(empty?.result).toBeTruthy();
    expect(empty?.updatedAt).toBeUndefined();

    const team = { id: teamIds[1], ...(await db.get<Team>(base + '/teams/' + teamIds[1]))! };
    const panel = render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    expect(await screen.findByTestId('feud-total')).toHaveTextContent('Practice, no points. Team total: 0 point(s)');
    expect(screen.queryByText("Time's up. Your saved answers are being scored.")).toBeNull();
    panel.unmount();

    // Same after a refresh (the panel mounts fresh on the revealed practice).
    render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    expect(await screen.findByTestId('feud-total')).toHaveTextContent('Practice, no points. Team total: 0 point(s)');
    expect(screen.queryByText("Time's up. Your saved answers are being scored.")).toBeNull();

    // A team that typed still sees its result too.
    const typed = { id: teamIds[0], ...(await db.get<Team>(base + '/teams/' + teamIds[0]))! };
    render(<FamilyFeudPanel team={typed} eventId={EVENT} db={db} />);
    expect((await screen.findAllByTestId('feud-total')).length).toBeGreaterThan(1);
  });

  it('an earlier practice round result left on a reconnecting phone is still ignored in the new open round', async () => {
    const t0 = db.now();
    await startPractice(db, EVENT, t0);
    const team = { id: teamIds[1], ...(await db.get<Team>(base + '/teams/' + teamIds[1]))! };
    render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    await screen.findAllByRole('textbox');
    await revealQuestion(db, EVENT, t0 + 2000);
    expect(await screen.findByTestId('feud-total')).toHaveTextContent('Practice, no points.');
    const oldSub = await db.get<FeudSubmission>(practiceSubs + '/' + teamIds[1]);

    // Round 2 starts; the new game state arrives before the cleared submission.
    const g1 = await game();
    const t1 = t0 + 10000;
    await db.set(base + '/games/family-feud', {
      ...g1,
      status: 'open',
      opensAt: t1,
      endsAt: t1 + 90_000,
      lockedAt: null,
      practiceRound: Number(g1.practiceRound ?? 1) + 1,
      practiceBoard: null,
    });
    await db.set(practiceSubs + '/' + teamIds[1], oldSub);
    const boxes = await screen.findAllByRole('textbox');
    expect(boxes[0]).toHaveValue('');
    expect(screen.queryByTestId('feud-total')).toBeNull();
  });

  it('the Family Feud host hides Start practice when a practice question is closed before its reveal', async () => {
    markUnlocked(await hashPin('2468'));
    await db.update(base + '/settings', { staffPinHash: await hashPin('2468') });
    await startPractice(db, EVENT, db.now());
    await submitPractice(teamIds[0], ['Fake practice one', '', '', '']);
    const host = render(
      <MemoryRouter initialEntries={['/host/family-feud']}>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await screen.findByTestId('feud-status');
    expect(screen.queryByTestId('feud-start-practice')).toBeNull();

    // Close game on /host writes only status 'closed' and keeps opensAt.
    await db.update(base + '/games/family-feud', { status: 'closed' });
    await waitFor(() => expect(screen.getByTestId('feud-status')).toHaveTextContent('closed'));
    expect(screen.queryByTestId('feud-start-practice')).toBeNull();
    expect(await db.get(practiceSubs + '/' + teamIds[0])).toBeTruthy();
    host.unmount();

    // After the reveal, Start practice is available again.
    await db.update(base + '/games/family-feud', { status: 'open' });
    await revealQuestion(db, EVENT);
    render(
      <MemoryRouter initialEntries={['/host/family-feud']}>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('feud-start-practice')).toBeInTheDocument();
  });
});
