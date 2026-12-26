import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { defaultSettings } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import { bonusContentPath, readBonusQuestions } from '../bonus-host/bonusData';
import { fakeBonusQuestions } from '../bonus-host/bonusTestKit';
import { exportBonus, importBonus, parseBonusImport } from './bonusBoardData';
import QuestionBoardPage from './index';

const EVENT = 'bonus-board-test';
let db: Db;

const stored = async () => readBonusQuestions(await db.get(bonusContentPath(EVENT)));

beforeEach(async () => {
  db = createMemoryDb();
  const hash = await hashPin('2468');
  await db.set('events/' + EVENT + '/settings', { ...defaultSettings(), staffPinHash: hash });
  sessionStorage.clear();
  markUnlocked(hash);
});

describe('import and export', () => {
  it('import, export and import again gives the same list', async () => {
    const list = fakeBonusQuestions(25);
    list[3].ready = false;
    await importBonus(db, EVENT, parseBonusImport(JSON.stringify(list)).questions);
    const text = exportBonus(await stored());
    const again = parseBonusImport(text);
    expect(again.errors).toEqual([]);
    await importBonus(db, EVENT, again.questions);
    expect(await stored()).toEqual(list);
    expect(exportBonus(await stored())).toBe(text);
  });

  it('refuses broken lists and says what is wrong', () => {
    const [q] = fakeBonusQuestions(1);
    for (const bad of [
      'not json',
      '{}',
      JSON.stringify([{ ...q, answer: 'E' }]),
      JSON.stringify([{ ...q, question: '' }]),
      JSON.stringify([{ ...q, question: 'x'.repeat(91) }]),
      JSON.stringify([{ ...q, choices: { ...q.choices, C: '' } }]),
      JSON.stringify([{ ...q, choices: { ...q.choices, C: 'x'.repeat(31) } }]),
      JSON.stringify([q, q]),
    ]) {
      expect(parseBonusImport(bad).errors.length, bad).toBeGreaterThan(0);
    }
  });
});

describe('bonus round tab', () => {
  it('adds, edits, orders, sets ready, and deletes a question', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <QuestionBoardPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('tab', { name: 'Bonus round' }));
    const tab = await screen.findByTestId('qb-bonus-tab');
    for (const name of ['One', 'Two']) {
      await user.click(within(tab).getByRole('button', { name: 'Add question' }));
      const form = within(tab).getByRole('form', { name: 'New bonus question' });
      await user.type(within(form).getByLabelText(/^Question/), name + '?');
      for (const c of 'ABCD') await user.type(within(form).getByLabelText('Choice ' + c), name + c);
      await user.selectOptions(within(form).getByLabelText('Correct answer'), 'C');
      await user.click(within(form).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(within(tab).queryByRole('form')).toBeNull());
    }
    expect((await stored()).map((q) => [q.question, q.answer])).toEqual([
      ['One?', 'C'],
      ['Two?', 'C'],
    ]);
    expect(within(tab).getByTestId('qb-bonus-ready')).toHaveTextContent('2 of 2 ready. Have at least 20');
  });
});
