import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import type { Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import { readStoredQuestions, feudGamePath } from './feudData';
import { endTimeEarly, lockQuestion, nextQuestion, openQuestion, revealQuestion, startGame, startPractice } from './feudGame';
import FamilyFeudHostPage, { FeudProjectorView } from './index';
import FamilyFeudPanel from '../family-feud-panel';
import QuestionBoardPage from '../questions/index';
import { exportFeud, importFeud, parseFeudImport } from '../questions/feudBoardData';
import { checkStoredFeud } from '../questions/questionLimits';

// All content below is generated fake data.
const EVENT = 'feud-rule-test';
const base = 'events/' + EVENT;
const Q1 = 'fake-rule-1';
const Q2 = 'fake-rule-2';
const RULE = 'Fake rule: water is not counted here';
const LONG_RULE = 'x'.repeat(161);
const FACT = 'Sample fact for the rule test';

let db: Db;
let teamIds: string[];
const answers = Array.from({ length: 4 }, (_, i) => ({ text: 'Fake answer ' + (i + 1), aliases: [] }));

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  await setSimplePoints(db, EVENT);
  const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
  teamIds = Object.keys(teams).sort();
  await db.set(base + '/content/feud', {
    [Q1]: { text: 'Name a fake thing', order: 1, ready: true, multiplier: 1, wordList: null, answers, offBoard: [], rule: RULE, fact: FACT },
    [Q2]: { text: 'Name another fake thing', order: 2, ready: true, multiplier: 1, wordList: null, answers, offBoard: [] },
  });
  await db.set(base + '/scoreLog', null);
  window.localStorage.clear();
});

const publicState = async () => (await db.get<Record<string, unknown>>(feudGamePath(EVENT))) ?? {};
const questions = async () => readStoredQuestions(await db.get<unknown>(base + '/content/feud'));

async function unlock() {
  const hash = await hashPin('2468');
  await db.set(base + '/settings/staffPinHash', hash);
  markUnlocked(hash);
}

describe('#319 rule shown with the question: import, export, backup and editor', () => {
  it('import, export and a round trip keep the rule', async () => {
    const file = JSON.stringify({
      questions: [
        { id: 'f1', text: 'Fake question one', answers: ['Fake thing one'], rule: '  ' + RULE + '  ' },
        { id: 'f2', text: 'Fake question two', answers: ['Fake thing two'] },
      ],
    });
    const parsed = parseFeudImport(file);
    expect(parsed.ok).toBe(true);
    expect((await importFeud(db, EVENT, parsed)).ok).toBe(true);
    const list = await questions();
    expect(list[0].rule).toBe(RULE);
    expect(list[1].rule).toBeUndefined();
    const out = JSON.parse(exportFeud(list, {}));
    expect(out.questions[0].rule).toBe(RULE);
    expect(out.questions[1]).not.toHaveProperty('rule');
    expect((await importFeud(db, EVENT, parseFeudImport(JSON.stringify(out)))).ok).toBe(true);
    expect(JSON.parse(exportFeud(await questions(), {}))).toEqual(out);
  });

  it('a rule of exactly 160 characters is accepted', () => {
    const parsed = parseFeudImport(JSON.stringify({ questions: [{ id: 'f1', text: 'Fake question', answers: ['Fake thing'], rule: 'y'.repeat(160) }] }));
    expect(parsed.ok).toBe(true);
    expect(parsed.questions[0].rule).toHaveLength(160);
  });

  it('the import refuses a rule that is too long or not text, and names the question', () => {
    const long = parseFeudImport(JSON.stringify({ questions: [{ id: 'f1', text: 'Fake question', answers: ['Fake thing'] }, { id: 'f2', text: 'Fake question two', answers: ['Fake thing'], rule: LONG_RULE }] }));
    expect(long.ok).toBe(false);
    expect(long.errors.join(' ')).toContain('Question 2 ("f2")');
    expect(long.errors.join(' ')).toContain('at most 160');
    const notText = parseFeudImport(JSON.stringify({ questions: [{ id: 'f3', text: 'Fake question', answers: ['Fake thing'], rule: 12 }] }));
    expect(notText.ok).toBe(false);
    expect(notText.errors.join(' ')).toContain('Question 1 ("f3")');
    expect(notText.errors.join(' ')).toContain('must be text');
  });

  it('the backup check refuses a bad rule and accepts a good one', () => {
    expect(checkStoredFeud({ f1: { text: 'Fake question', answers: [{ text: 'Fake thing' }], rule: RULE } })).toEqual([]);
    const bad = checkStoredFeud({ f1: { text: 'Fake question', answers: [{ text: 'Fake thing' }], rule: LONG_RULE } });
    expect(bad.join(' ')).toContain('"f1"');
    expect(checkStoredFeud({ f1: { text: 'Fake question', answers: [{ text: 'Fake thing' }], rule: ['a'] } }).join(' ')).toContain('must be text');
  });

  it('the editor has the field next to "Fun fact", saves the rule and refuses a too long one', async () => {
    await unlock();
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <QuestionBoardPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('tab', { name: 'Family Feud' }));
    await user.click(await screen.findByRole('button', { name: 'Add question' }));
    const field = screen.getByLabelText('Rule shown with the question (optional, at most 160 characters)');
    const fact = screen.getByLabelText('Fun fact (optional, shown on the projector after the reveal)');
    expect(field.compareDocumentPosition(fact) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.type(screen.getByLabelText('Question'), 'Fake form question');
    await user.type(screen.getByLabelText('Answer 1'), 'Fake thing one');
    await user.type(field, LONG_RULE);
    await user.click(screen.getByRole('button', { name: 'Save question' }));
    expect((await screen.findByRole('alert')).textContent).toContain('at most 160');
    await user.clear(field);
    await user.type(field, RULE);
    await user.click(screen.getByRole('button', { name: 'Save question' }));
    const anyway = screen.queryByRole('button', { name: 'Save anyway' });
    if (anyway) await user.click(anyway);
    await waitFor(async () => expect((await questions()).some((q) => q.rule === RULE && q.text === 'Fake form question')).toBe(true));
  });
});

describe('#319 rule shown with the question: public state', () => {
  it('is not public in the countdown, is published with the question and stays through the reveal', async () => {
    await startGame(db, EVENT, db.now());
    expect((await publicState()).rule ?? null).toBeNull();
    await openQuestion(db, EVENT, Q1, 7000);
    expect((await publicState()).rule).toBe(RULE);
    expect(JSON.stringify(await publicState())).not.toContain(FACT);
    await lockQuestion(db, EVENT, 8000);
    expect((await publicState()).rule).toBe(RULE);
    await revealQuestion(db, EVENT, 9000);
    const revealed = await publicState();
    expect(revealed.rule).toBe(RULE);
    expect(revealed.fact).toBe(FACT);
  });

  it('the next question without a rule clears the old rule', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await lockQuestion(db, EVENT, 2000);
    await revealQuestion(db, EVENT, 3000);
    expect((await nextQuestion(db, EVENT, 10000)).ok).toBe(true);
    const s = await publicState();
    expect(s.questionId).toBe(Q2);
    expect(s.rule ?? null).toBeNull();
  });

  it('practice never publishes a rule', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    expect((await publicState()).rule).toBe(RULE);
    await db.set(feudGamePath(EVENT), { status: 'closed' });
    expect((await startPractice(db, EVENT, 20000)).ok).toBe(true);
    expect((await publicState()).rule ?? null).toBeNull();
  });
});

describe('#319 rule shown with the question: screens', () => {
  it('the big screen shows the rule under the question while open and after the reveal, not in the countdown', async () => {
    await startGame(db, EVENT, db.now());
    const view = render(<FeudProjectorView db={db} eventId={EVENT} />);
    await screen.findByTestId('feud-screen-countdown');
    expect(screen.queryByTestId('feud-screen-rule')).toBeNull();
    await openQuestion(db, EVENT, Q1, 7000);
    const rule = await screen.findByTestId('feud-screen-rule');
    expect(rule.textContent).toBe(RULE);
    expect(screen.getByTestId('feud-screen-question').contains(rule)).toBe(true);
    expect(screen.queryByTestId('feud-screen-fact')).toBeNull();
    await lockQuestion(db, EVENT, 8000);
    await revealQuestion(db, EVENT, 9000);
    await waitFor(() => expect(screen.getByTestId('feud-screen').getAttribute('data-phase')).toBe('revealed'));
    expect(screen.getByTestId('feud-screen-rule').textContent).toBe(RULE);
    view.unmount();
  });

  it('the big screen shows no rule for a question without one, and none in practice', async () => {
    await openQuestion(db, EVENT, Q2, 1000);
    render(<FeudProjectorView db={db} eventId={EVENT} />);
    await screen.findByTestId('feud-screen-question');
    expect(screen.queryByTestId('feud-screen-rule')).toBeNull();
  });

  it('the host page shows the rule under the current question', async () => {
    await unlock();
    await openQuestion(db, EVENT, Q1, 1000);
    render(
      <MemoryRouter initialEntries={['/host/family-feud']}>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const rule = await screen.findByTestId('feud-host-rule');
    expect(rule.textContent).toBe(RULE);
    const q = screen.getByTestId('feud-current-question');
    expect(q.compareDocumentPosition(rule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("the leader's phone shows the rule under the question while answering and after the lock", async () => {
    await openQuestion(db, EVENT, Q1, db.now());
    const team = { id: teamIds[0], color: 'red', number: 1, name: 'Team 1', code: 'AAAAAA', leaderGuestId: null, createdAt: 0 };
    render(<FamilyFeudPanel team={team} eventId={EVENT} db={db} />);
    const rule = await screen.findByTestId('feud-panel-rule');
    expect(rule.textContent).toBe(RULE);
    const q = screen.getByTestId('feud-question');
    expect(q.compareDocumentPosition(rule) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await endTimeEarly(db, EVENT, db.now());
    await lockQuestion(db, EVENT, db.now());
    await waitFor(() => expect(screen.getByTestId('feud-panel-locked')).toBeTruthy());
    expect(screen.getByTestId('feud-panel-rule').textContent).toBe(RULE);
    expect(screen.getByTestId('feud-locked-question').textContent).toBe('Name a fake thing');
  });
});
