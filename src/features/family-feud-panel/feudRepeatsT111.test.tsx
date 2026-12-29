import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FamilyFeudPanel from './index';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { ScoreEntry } from '../../lib/domain/types';
import { FAKE_FEUD_QUESTIONS, feudGamePath, feudSubmissionPath, type FeudSubmission } from '../family-feud-host/feudData';
import { endTimeEarly, openQuestion, revealQuestion, startAnswers, startPractice } from '../family-feud-host/feudGame';

const EVENT = 'feud-submit-test';
const base = 'events/' + EVENT;
const Q = 'fake-feud-1'; // 5 answers: 20, 16, 14, 12 and 10 points
const T0 = 1_800_000_000_000;

let db: Db;
let teamIds: string[];
let clock: number;

const team = (i = 0) => ({ id: teamIds[i], color: 'red', number: 1, name: 'Team ' + (i + 1), code: 'AAAAAA', leaderGuestId: null, createdAt: 0 });
const stored = (i = 0) => db.get<FeudSubmission>(feudSubmissionPath(EVENT, Q, teamIds[i]));
const showPhone = (i = 0) => render(<FamilyFeudPanel team={team(i)} eventId={EVENT} db={db} />);

/** What counts for each team number: [answers, bonus]. */
async function scores(): Promise<Record<number, [number, number]>> {
  const log = Object.values((await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {});
  const out: Record<number, [number, number]> = {};
  for (const e of log.filter((x) => !x.undone && !x.undoOf && x.points > 0)) {
    const place = (out[teamIds.indexOf(e.teamId) + 1] ??= [0, 0]);
    place[e.activityId === 'family-feud-speed' ? 1 : 0] += e.points;
  }
  return out;
}

async function submitOn(view: ReturnType<typeof render>) {
  const user = userEvent.setup();
  await user.click(within(view.container).getByRole('button', { name: 'Submit answers' }));
  await user.click(within(view.container).getByRole('button', { name: 'Yes, submit' }));
}

const lock = () => act(async () => void (await endTimeEarly(db, EVENT)));
const reveal = () => act(async () => void (await revealQuestion(db, EVENT)));

beforeEach(async () => {
  window.localStorage.clear();
  clock = T0;
  db = createMemoryDb();
  db.now = () => clock;
  teamIds = (await seedDemoEvent(db, { teams: 6, eventId: EVENT })).teamIds;
  await db.set(base + '/scoreLog', null);
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
  await openQuestion(db, EVENT, Q);
  clock = T0 + 1000;
});

describe('the same answer in two boxes (#259)', () => {
  const box = (n: number) => screen.getByLabelText('Answer ' + n);
  const type = async (n: number, text: string) => {
    const user = userEvent.setup();
    await user.clear(box(n));
    if (text) await user.type(box(n), text);
  };

  it('marks the repeat when the team leaves the box, not while it types, until it is fixed', async () => {
    const user = userEvent.setup();
    showPhone();
    await screen.findByLabelText('Answer 1');
    await type(1, 'Fake');
    await type(2, ' FAKE!');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent('You already wrote this in box 1.');
    expect(box(2)).toBeInvalid();
    expect(box(1)).toBeValid();
    await user.type(box(2), ' date');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a box that was marked before is not marked again while the team types in it', async () => {
    const user = userEvent.setup();
    showPhone();
    await screen.findByLabelText('Answer 1');
    await type(1, 'Fake');
    await type(2, 'Fake');
    await user.tab();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await type(2, 'Fake');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.type(box(2), ' date');
    // After a refused Submit too, also when the other box of the pair is the one that was marked.
    await type(3, 'Fake');
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(screen.getByTestId('feud-repeats')).toBeInTheDocument();
    await type(1, 'Fake');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent('You already wrote this in box 3.');
  });

  it('refuses Submit and names the boxes, keeps the text, and submits after the fix', async () => {
    const user = userEvent.setup();
    const phone = showPhone();
    await screen.findByLabelText('Answer 1');
    await type(1, 'Fake apple');
    await type(3, 'fake  Äpple');
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(screen.getByTestId('feud-repeats')).toHaveTextContent('Boxes 1 and 3 have the same answer.');
    expect(screen.queryByRole('button', { name: 'Yes, submit' })).toBeNull();
    expect(box(1)).toHaveValue('Fake apple');
    expect(box(3)).toHaveValue('fake  Äpple');
    expect((await stored())?.submittedAt).toBeUndefined();
    await type(3, 'Fake date');
    expect(screen.queryByTestId('feud-repeats')).toBeNull();
    await submitOn(phone);
    expect(await stored()).toMatchObject({ boxes: ['Fake apple', '', 'Fake date', '', ''], submittedAt: clock });
  });

  it('refuses "Yes, submit" too when a repeat was typed after the first tap', async () => {
    const user = userEvent.setup();
    showPhone();
    await screen.findByLabelText('Answer 1');
    await type(1, 'Fake apple');
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    await type(2, 'Fake apple');
    await user.click(screen.getByRole('button', { name: 'Yes, submit' }));
    expect(screen.getByTestId('feud-repeats')).toBeInTheDocument();
    expect((await stored())?.submittedAt).toBeUndefined();
  });

  it('sends the repeat as it is when the time runs out, and it counts once', async () => {
    showPhone();
    await screen.findByLabelText('Answer 1');
    await type(1, 'Fake apple');
    await type(2, 'Fake apple');
    await lock();
    await waitFor(async () => expect((await stored())?.boxes.slice(0, 2)).toEqual(['Fake apple', 'Fake apple']));
    await reveal();
    expect(await screen.findByText('Already counted')).toBeInTheDocument();
    expect((await scores())[1][0]).toBe(20);
  });

  it('leaves out of the suggestions what another box has', async () => {
    const user = userEvent.setup();
    await db.update(base + '/games/family-feud', { wordList: 'fake-list' });
    await db.set(base + '/wordLists/fake-list', { label: 'Fake', words: ['Fake apple', 'Fake apricot'] });
    showPhone();
    await screen.findByLabelText('Answer 1');
    await user.type(box(1), 'fake a');
    await user.click(await screen.findByRole('option', { name: 'Fake apple' }));
    await user.type(box(2), 'fake a');
    expect(await screen.findByRole('option', { name: 'Fake apricot' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Fake apple' })).toBeNull();
    // Chosen first in box 3, then the same word typed in box 1: the repeat is marked at once by the choice.
    await user.click(screen.getByRole('option', { name: 'Fake apricot' }));
    await user.clear(box(1));
    await user.type(box(1), 'Fake apricot');
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent('You already wrote this in box 2.');
  });

  it('works the same in practice', async () => {
    const user = userEvent.setup();
    await db.update(feudGamePath(EVENT), { status: 'closed', opensAt: null });
    await startPractice(db, EVENT);
    clock += 6000;
    await startAnswers(db, EVENT);
    showPhone();
    await screen.findByLabelText('Answer 1');
    await type(1, 'Fake one');
    await type(2, 'Fake one');
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(screen.getByTestId('feud-repeats')).toBeInTheDocument();
  });
});
