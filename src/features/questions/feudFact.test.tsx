import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import { readStoredQuestions, type FeudContentQuestion } from '../family-feud-host/feudData';
import QuestionBoardPage from './index';
import { draftFromQuestion, exportFeud, importFeud, parseFeudImport, questionFromDraft, saveFeudQuestion } from './feudBoardData';

// All content below is generated fake data.
const EVENT = 'feud-fact-board-test';
const base = 'events/' + EVENT;
const RANK_POINTS = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];

let db: Db;

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 2, eventId: EVENT });
  const hash = await hashPin('2468');
  await db.set(base + '/settings/staffPinHash', hash);
  markUnlocked(hash);
});

function fake(id: string, extra: Partial<FeudContentQuestion> = {}): FeudContentQuestion {
  return {
    id,
    text: 'Fake question ' + id,
    order: 1,
    ready: true,
    multiplier: 1,
    wordList: null,
    answers: [{ text: 'Fake thing one', aliases: [] }, { text: 'Fake thing two', aliases: [] }],
    offBoard: [],
    ...extra,
  };
}

async function stored(): Promise<Record<string, Record<string, unknown>>> {
  return (await db.get<Record<string, Record<string, unknown>>>(base + '/content/feud')) ?? {};
}

describe('T37 Family Feud tab: fun fact and source', () => {
  it('the form saves the optional fact and source, and leaves them out when empty', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <QuestionBoardPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await user.click(await screen.findByRole('tab', { name: 'Family Feud' }));
    await user.click(await screen.findByRole('button', { name: 'Add question' }));
    await user.type(screen.getByLabelText('Question'), 'Fake form question');
    await user.type(screen.getByLabelText('Answer 1'), 'Fake thing one');
    await user.type(screen.getByLabelText('Fun fact (optional, shown on the projector after the reveal)'), 'Sample fact');
    await user.type(screen.getByLabelText('Fact source (optional, small print)'), 'Sample source');
    await user.click(screen.getByRole('button', { name: 'Save question' }));
    let anyway = screen.queryByRole('button', { name: 'Save anyway' });
    if (anyway) await user.click(anyway);
    await waitFor(async () => expect(Object.keys(await stored())).toHaveLength(1));
    let all = await stored();
    let q = Object.values(all)[0];
    expect(q.fact).toBe('Sample fact');
    expect(q.source).toBe('Sample source');

    // Edit: clearing the fact removes it.
    await user.click(screen.getByRole('button', { name: /^Edit: / }));
    await user.clear(screen.getByLabelText('Fun fact (optional, shown on the projector after the reveal)'));
    await user.clear(screen.getByLabelText('Fact source (optional, small print)'));
    await user.click(screen.getByRole('button', { name: 'Save question' }));
    anyway = screen.queryByRole('button', { name: 'Save anyway' });
    if (anyway) await user.click(anyway);
    await screen.findByText(/Question saved/);
    all = await stored();
    q = Object.values(all)[0];
    expect(q.fact).toBeUndefined();
    expect(q.source).toBeUndefined();
  });

  it('draft round trip keeps fact and source', () => {
    const q = fake('f1', { fact: 'Sample fact', source: 'Sample source' });
    const d = draftFromQuestion(q, RANK_POINTS);
    expect(d.fact).toBe('Sample fact');
    expect(questionFromDraft(d, 1)).toMatchObject({ fact: 'Sample fact', source: 'Sample source' });
    const old = draftFromQuestion(fake('f2'), RANK_POINTS);
    expect(old.fact).toBe('');
    expect(questionFromDraft(old, 1)).not.toHaveProperty('fact');
  });

  it('import and export keep fact and source; older files without them still import', async () => {
    const file = JSON.stringify({
      questions: [
        { id: 'f1', text: 'Fake question one', answers: ['Fake thing one'], fact: 'Sample fact', source: 'Sample source' },
        { id: 'f2', text: 'Fake older question', answers: ['Fake thing two'] },
      ],
    });
    const parsed = parseFeudImport(file);
    expect(parsed.ok).toBe(true);
    expect((await importFeud(db, EVENT, parsed)).ok).toBe(true);
    const list = readStoredQuestions(await db.get<unknown>(base + '/content/feud'));
    expect(list[0]).toMatchObject({ id: 'f1', fact: 'Sample fact', source: 'Sample source' });
    expect(list[1].fact).toBeUndefined();
    expect(list[1].source).toBeUndefined();
    const out = JSON.parse(exportFeud(list, {}));
    expect(out.questions[0]).toMatchObject({ fact: 'Sample fact', source: 'Sample source' });
    expect(out.questions[1]).not.toHaveProperty('fact');
    expect(out.questions[1]).not.toHaveProperty('source');
    const again = parseFeudImport(JSON.stringify(out));
    expect((await importFeud(db, EVENT, again)).ok).toBe(true);
    expect(JSON.parse(exportFeud(readStoredQuestions(await db.get<unknown>(base + '/content/feud')), {}))).toEqual(out);
  });

  it('saving an edited question keeps its fact and source', async () => {
    await db.set(base + '/content/feud', { f1: (({ id, ...rest }) => { void id; return rest; })(fake('f1', { fact: 'Sample fact', source: 'Sample source' })) });
    const q = readStoredQuestions(await db.get<unknown>(base + '/content/feud'))[0];
    expect((await saveFeudQuestion(db, EVENT, { ...q, text: 'Fake edited question' }, 'f1')).ok).toBe(true);
    expect((await stored()).f1).toMatchObject({ text: 'Fake edited question', fact: 'Sample fact', source: 'Sample source' });
  });
});
