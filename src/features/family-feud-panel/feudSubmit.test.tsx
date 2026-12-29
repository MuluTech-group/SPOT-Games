import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import FamilyFeudPanel, { SUBMIT_NOT_SENT } from './index';
import { FeudProjectorView } from '../family-feud-host';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { ScoreEntry } from '../../lib/domain/types';
import { FAKE_FEUD_QUESTIONS, feudGamePath, feudSubmissionPath, type FeudSubmission } from '../family-feud-host/feudData';
import { countAs, endTimeEarly, openQuestion, revealAnswer, revealQuestion, startAnswers, startPractice } from '../family-feud-host/feudGame';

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
const send = async (i: number, boxes: string[], submittedAt?: number, questionId = Q) => {
  // Practice answers are saved like the phone does (#150): with the id of the current practice round.
  const practiceRound =
    questionId === 'practice' ? (await db.get<Record<string, unknown>>(base + '/games/family-feud'))?.practiceRound : undefined;
  await db.set(feudSubmissionPath(EVENT, questionId, teamIds[i]), {
    boxes,
    updatedAt: clock,
    ...(submittedAt ? { submittedAt } : {}),
    ...(typeof practiceRound === 'number' ? { practiceRound } : {}),
  });
};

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

/** Makes the next writes of answers fail, like a lost connection. */
function failWrites(count: number) {
  const update = db.update.bind(db);
  db.update = (path, values) =>
    path.includes('/submissions/') && count-- > 0 ? Promise.reject(new Error('offline')) : update(path, values);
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

describe('T58 Submit on the phone', () => {
  it('asks once, then locks the boxes on every phone of the team, also after a reload', async () => {
    const user = userEvent.setup();
    const one = showPhone();
    const two = showPhone();
    const first = within(one.container);
    expect(await first.findByRole('button', { name: 'Submit answers' })).toBeDisabled();
    await user.type(first.getByLabelText('Answer 1'), 'Fake apple');
    await user.click(first.getByRole('button', { name: 'Submit answers' }));
    await user.click(first.getByRole('button', { name: 'Keep typing' }));
    expect(first.getByLabelText('Answer 1')).toBeEnabled();
    clock = T0 + 5000;
    await submitOn(one);

    expect(await stored()).toMatchObject({ boxes: ['Fake apple', '', '', '', ''], submittedAt: T0 + 5000 });
    for (const phone of [one, two]) {
      const view = within(phone.container);
      await waitFor(() => expect(view.getByLabelText('Answer 1')).toBeDisabled());
      expect(view.getByLabelText('Answer 1')).toHaveValue('Fake apple');
      expect(view.getByRole('button', { name: 'Submitted' })).toBeDisabled();
      expect(view.getByText('Your answers are in.')).toBeInTheDocument();
      phone.unmount();
    }
    showPhone();
    expect(await screen.findByLabelText('Answer 1')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Submitted' })).toBeDisabled();
  });

  it('sends the last typed word with the Submit, before autosave had a chance', async () => {
    const user = userEvent.setup();
    const phone = showPhone();
    await user.type(await screen.findByLabelText('Answer 2'), 'Fake date');
    await submitOn(phone);
    expect((await stored())?.boxes[1]).toBe('Fake date');
  });

  it('an earlier save that finishes late does not hide an unsent Submit', async () => {
    const user = userEvent.setup();
    const update = db.update.bind(db);
    const finish: (() => void)[] = [];
    db.update = (path, values) =>
      new Promise((resolve, reject) => {
        // The autosave stays on its way; the Submit after it fails the first time.
        if (finish.length === 0) {
          finish.push(resolve);
        } else if (finish.length === 1) {
          finish.push(resolve);
          reject(new Error('offline'));
        } else {
          void update(path, values).then(resolve);
        }
      });
    const phone = showPhone();
    await user.type(await screen.findByLabelText('Answer 1'), 'Fake apple');
    await waitFor(() => expect(finish).toHaveLength(1), { timeout: 2000 });
    await submitOn(phone);
    await act(async () => finish[0]());
    expect(screen.getByText('Not sent yet. Keep this page open.')).toBeInTheDocument();
    expect(await screen.findByText('Your answers are in.', {}, { timeout: 7000 })).toBeInTheDocument();
    expect(await stored()).toMatchObject({ boxes: ['Fake apple', '', '', '', ''], submittedAt: clock });
  }, 12_000);

  it('keeps an unsent Submit over a reload, with the time of the tap', async () => {
    const user = userEvent.setup();
    const update = db.update;
    failWrites(100);
    const phone = showPhone();
    await user.type(await screen.findByLabelText('Answer 1'), 'Fake apple');
    await submitOn(phone);
    phone.unmount();
    expect(await stored()).toBeNull();

    db.update = update;
    clock += 3000;
    showPhone();
    await waitFor(async () => expect((await stored())?.submittedAt).toBe(T0 + 1000));
    expect(screen.getByLabelText('Answer 1')).toBeDisabled();
  });

  it('says so when a Submit was not sent before time ran out', async () => {
    const user = userEvent.setup();
    const phone = showPhone();
    await user.type(await screen.findByLabelText('Answer 1'), 'Fake apple');
    failWrites(100);
    await submitOn(phone);
    await lock();
    expect(await screen.findByText(SUBMIT_NOT_SENT)).toBeInTheDocument();
  });
});

describe('T58 points and speed bonus', () => {
  it('gives +3, +2, +1 to the first three with a right answer; the rest keeps its normal points', async () => {
    await send(0, ['Nothing alike zzz'], T0 + 1000); // first, but no right answer
    await send(1, ['', 'Fake apple'], T0 + 2000);
    await send(2, ['Fake apple', 'Fake banana'], T0 + 3000);
    await send(3, ['Fake elderberry'], T0 + 4000);
    await send(4, ['Fake apple'], T0 + 5000);
    await send(5, ['Fake apple']); // never submitted
    await lock();
    await act(async () => void (await revealAnswer(db, EVENT, 1)));
    expect(await scores()).toEqual({});
    await reveal();
    expect(await scores()).toEqual({ 2: [20, 3], 3: [36, 2], 4: [10, 1], 5: [20, 0], 6: [20, 0] });
  });

  it('two hosts revealing together give the bonus once', async () => {
    await send(0, ['Fake apple'], T0 + 1000);
    await lock();
    await act(async () => void (await Promise.all([revealQuestion(db, EVENT), revealQuestion(db, EVENT)])));
    expect(await scores()).toEqual({ 1: [20, 3] });
  });

  it('counting an answer after the reveal moves the bonus, once', async () => {
    await send(0, ['Fake kiwi'], T0 + 1000);
    for (const i of [1, 2, 3]) await send(i, ['Fake apple'], T0 + 1000 * (i + 1));
    await lock();
    await reveal();
    expect(await scores()).toEqual({ 2: [20, 3], 3: [20, 2], 4: [20, 1] });
    for (let i = 0; i < 2; i++) {
      clock += 10;
      await act(async () => void (await countAs(db, EVENT, Q, 'Fake kiwi', 5)));
      expect(await scores()).toEqual({ 1: [10, 3], 2: [20, 2], 3: [20, 1], 4: [20, 0] });
    }
    expect((await stored(3))?.result?.bonus).toBe(0);
  });

  it('shows the bonus on the phone after the full reveal', async () => {
    await send(0, ['Fake apple'], T0 + 1000);
    showPhone();
    await lock();
    await reveal();
    expect(await screen.findByTestId('feud-total')).toHaveTextContent('Team total: 20 point(s), +3 speed bonus');
  });
});

describe('T58 big screen', () => {
  const showScreen = () => render(<MemoryRouter><FeudProjectorView db={db} eventId={EVENT} /></MemoryRouter>);

  it('counts submitted teams, and names the fastest only after the full reveal', async () => {
    showScreen();
    await act(async () => {
      await send(0, ['Fake apple'], T0 + 3000);
      await send(1, ['Fake apple'], T0 + 2000);
      await send(2, ['Fake apple', 'Fake banana', 'Fake cherry', 'Fake date', 'Fake elderberry']);
    });
    expect(await screen.findByTestId('big-timer-answered')).toHaveTextContent('2 of 6 teams submitted');
    await lock();
    await act(async () => void (await revealAnswer(db, EVENT, 1)));
    expect(screen.queryByTestId('feud-screen-fastest')).toBeNull();
    await reveal();
    expect(await screen.findByTestId('feud-screen-fastest')).toHaveTextContent(/^Fastest teams1 Yellow-2 \+32 Red-1 \+2$/);
  });

  it('practice works the same way without points', async () => {
    await db.update(feudGamePath(EVENT), { status: 'closed', opensAt: null });
    await startPractice(db, EVENT);
    clock += 6000;
    await startAnswers(db, EVENT);
    await send(1, ['Fake practice one'], clock, 'practice');
    showScreen();
    await lock();
    await reveal();
    expect(await screen.findByTestId('feud-screen-fastest')).toHaveTextContent(/^Fastest teams1 Yellow-2$/);
    expect(await scores()).toEqual({});
  });
});
