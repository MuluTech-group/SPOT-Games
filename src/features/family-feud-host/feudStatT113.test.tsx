import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { Team } from '../../lib/domain/types';
import type { WithId } from '../team-page/teamPageData';
import { hashPin, markUnlocked } from '../auth/pin';
import FamilyFeudPanel from '../family-feud-panel';
import QuestionBoardPage from '../questions';
import { exportFeud, importFeud, parseFeudImport, validateFeudQuestion } from '../questions/feudBoardData';
import { checkStoredFeud } from '../questions/questionLimits';
import { feudGamePath, feudSubmissionPath, readStoredQuestions } from './feudData';
import { lockQuestion, openQuestion, revealAllRemaining, revealAnswer, selectQuestion } from './feudGame';
import FamilyFeudHostPage, { FeudProjectorView } from './index';

// All content below is generated fake data.
const EVENT = 'feud-stat-test';
const base = 'events/' + EVENT;
const FILE = {
  questions: [
    {
      id: 'fs1',
      text: 'Name a fake fruit',
      answers: [
        { text: 'Fake apple', stat: ' 1064 ' },
        { text: 'Fake pear', stat: '38%' },
        { text: 'Fake plum' },
      ],
    },
  ],
};
const parse = (stat: unknown) =>
  parseFeudImport(JSON.stringify({ questions: [{ id: 'fs1', text: 'Name a fake fruit', answers: [{ text: 'Fake apple', stat }] }] }));

let db: Db;
let team: WithId<Team>;

beforeEach(async () => {
  window.localStorage.clear();
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 2, eventId: EVENT });
  const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
  const [id, value] = Object.entries(teams)[0];
  team = { ...value, id };
  await importFeud(db, EVENT, parseFeudImport(JSON.stringify(FILE)));
  const hash = await hashPin('2468');
  await db.set(base + '/settings/staffPinHash', hash);
  markUnlocked(hash);
});

async function toLocked() {
  await db.set(feudGamePath(EVENT), null);
  await selectQuestion(db, EVENT, 'fs1');
  await openQuestion(db, EVENT, 'fs1');
  await db.set(feudSubmissionPath(EVENT, 'fs1', team.id), { boxes: ['Fake apple', 'Fake plum', ''], updatedAt: db.now() });
  await lockQuestion(db, EVENT);
}

const publicData = async () => JSON.stringify(await db.get(feudGamePath(EVENT)));

describe('T113 (#261): the number next to a Family Feud answer', () => {
  it('imports, stores and exports it, and a file without one stays as it was', async () => {
    const stored = readStoredQuestions(await db.get(base + '/content/feud'));
    expect(stored[0].answers.map((a) => a.stat)).toEqual(['1064', '38%', undefined]);
    const again = JSON.parse(exportFeud(stored, {})) as { questions: { answers: Record<string, unknown>[] }[] };
    expect(again.questions[0].answers.map((a) => a.stat)).toEqual(['1064', '38%', undefined]);
    expect('stat' in again.questions[0].answers[2]).toBe(false);
    expect(parse('').questions[0].answers[0].stat).toBeUndefined();
    expect(parse('x'.repeat(20)).ok).toBe(true);
  });

  it('refuses a stat that is too long or not text, naming the question and the answer', () => {
    for (const bad of ['x'.repeat(21), 1064, true, ['38%']]) {
      const r = parse(bad);
      expect(r.ok).toBe(false);
      expect(r.errors).toHaveLength(1);
      expect(r.errors[0]).toMatch(/Question 1 \("fs1"\), answer 1 \("Fake apple"\): "stat"/);
      expect(checkStoredFeud({ fs1: { text: 'Q', answers: [{ text: 'Fake apple', stat: bad }] } })[0]).toContain('"stat"');
    }
    const [q] = parse('38%').questions;
    expect(validateFeudQuestion(q, [])).toEqual([]);
    expect(validateFeudQuestion({ ...q, answers: [{ ...q.answers[0], stat: 'x'.repeat(21) }] }, [])[0]).toMatch(/Answer 1: "stat" can have at most 20/);
  });

  it('is public only with its own answer, and shows on the big screen only for an answer that has one', async () => {
    await toLocked();
    expect(await publicData()).not.toMatch(/1064|38%/);
    render(<FeudProjectorView db={db} eventId={EVENT} />);
    await revealAnswer(db, EVENT, 2);
    const board = await screen.findByTestId('feud-screen-board');
    await waitFor(() => expect(screen.getByTestId('feud-screen-stat-2')).toHaveTextContent(/^38%$/));
    expect(board).not.toHaveTextContent('1064');
    expect(await publicData()).not.toContain('1064');
    await revealAllRemaining(db, EVENT);
    await waitFor(() => expect(screen.getByTestId('feud-screen-stat-1')).toHaveTextContent(/^1064$/));
    expect(board.querySelector('[data-rank="3"]')).toHaveTextContent(/^3Fake plum\d/);
    expect(screen.queryByTestId('feud-screen-stat-3')).toBeNull();
  });

  it('phones show it after the reveal, next to the answer they found', async () => {
    await toLocked();
    render(<FamilyFeudPanel db={db} eventId={EVENT} team={team} />);
    await revealAnswer(db, EVENT, 1);
    expect(screen.queryByText(/1064/)).toBeNull();
    await revealAllRemaining(db, EVENT);
    expect(await screen.findByTestId('feud-row-result-0')).toHaveTextContent(/^Fake apple - 1064 · #1 · /);
    expect(screen.getByTestId('feud-row-result-1')).toHaveTextContent(/^Fake plum · #3 · /);
  });

  it('the host page lists it with the private answers', async () => {
    await toLocked();
    render(
      <MemoryRouter>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('feud-answer-row-1')).toHaveTextContent('Fake apple - 1064 (');
    expect(screen.getByTestId('feud-answer-row-3')).toHaveTextContent('Fake plum (');
  });

  it('the question board edits it', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <QuestionBoardPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('tab', { name: 'Family Feud' }));
    await user.click(await screen.findByRole('button', { name: 'Edit: question 1' }));
    const field = screen.getByLabelText(/^Number shown 3 /);
    expect(screen.getByLabelText(/^Number shown 1 /)).toHaveValue('1064');
    await user.type(field, '150 fake');
    await user.click(screen.getByRole('button', { name: 'Save question' }));
    await user.click(await screen.findByRole('button', { name: 'Save anyway' }));
    await waitFor(async () => {
      const q = readStoredQuestions(await db.get(base + '/content/feud'))[0];
      expect(q.answers.map((a) => a.stat)).toEqual(['1064', '38%', '150 fake']);
    });
  });
});
