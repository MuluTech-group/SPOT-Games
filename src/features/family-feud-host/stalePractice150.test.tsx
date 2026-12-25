import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { Team } from '../../lib/domain/types';
import { FAKE_FEUD_QUESTIONS, PRACTICE_ID, feudSubmissionPath, type FeudSubmission } from './feudData';
import { endTimeEarly, revealQuestion, startAnswers, startPractice } from './feudGame';
import FamilyFeudPanel from '../family-feud-panel';

// #150: an answer a phone saved in one practice round must never count in, or show up in, a later practice round.
const EVENT = 'feud-stale-practice-150';
const base = 'events/' + EVENT;
const practiceSubs = base + '/submissions/family-feud/' + PRACTICE_ID;

let db: Db;
let teamIds: string[];

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 4, eventId: EVENT });
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
  await db.set(base + '/scoreLog', null);
  window.localStorage.clear();
});

const team = async (i: number) => ({ id: teamIds[i], ...(await db.get<Team>(base + '/teams/' + teamIds[i]))! });
const sub = (i: number) => db.get<FeudSubmission & { practiceRound?: number }>(practiceSubs + '/' + teamIds[i]);
const game = async () => (await db.get<Record<string, unknown>>(base + '/games/family-feud')) ?? {};

async function openPractice() {
  await act(async () => {
    await startPractice(db, EVENT, db.now() - 6000);
    await startAnswers(db, EVENT);
  });
}

async function endAndReveal() {
  await act(async () => {
    await endTimeEarly(db, EVENT);
    await revealQuestion(db, EVENT);
  });
}

/** Types in the first boxes and waits for the autosave. */
async function typeBoxes(words: string[]) {
  const boxes = await screen.findAllByLabelText(/^Answer /);
  const user = userEvent.setup();
  for (let i = 0; i < words.length; i++) await user.type(boxes[i], words[i]);
  await waitFor(async () => expect((await sub(0))?.boxes?.[0]).toBe(words[0]));
}

async function submitOnPhone() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Submit answers' }));
  await user.click(screen.getByRole('button', { name: 'Yes, submit' }));
  await waitFor(async () => expect(typeof (await sub(0))?.submittedAt).toBe('number'));
}

for (const submitted of [false, true]) {
  const label = submitted ? 'submitted' : 'only typed';

  describe('#150 Family Feud practice, answer ' + label + ' while offline', () => {
    it('a queued old write that lands in the next practice round is not scored or shown', async () => {
      await openPractice();
      const view = render(<FamilyFeudPanel team={await team(0)} eventId={EVENT} db={db} />);
      await typeBoxes(['Fake practice one', 'Fake practice two']);
      if (submitted) await submitOnPhone();
      // The write the phone queued while offline (kept as the phone sent it).
      const queued = (await sub(0))!;
      await endAndReveal();
      await openPractice();
      // The phone reconnects: its queued write lands on the shared practice path.
      await act(async () => {
        await db.set(practiceSubs + '/' + teamIds[0], queued);
      });
      const boxes = await screen.findAllByLabelText(/^Answer /);
      expect(boxes[0]).toHaveValue('');
      expect(boxes[1]).toHaveValue('');
      await endAndReveal();
      expect(await screen.findByTestId('feud-total')).toHaveTextContent('Team total: 0 point(s)');
      view.unmount();
    });

    it('a queued old write that lands after the team answered the new round does not replace the new answer', async () => {
      await openPractice();
      const view = render(<FamilyFeudPanel team={await team(0)} eventId={EVENT} db={db} />);
      await typeBoxes(['Fake practice one', 'Fake practice two']);
      if (submitted) await submitOnPhone();
      const queued = (await sub(0))!;
      await endAndReveal();
      view.unmount();
      await openPractice();
      // The phone was reloaded and is on the new round.
      render(<FamilyFeudPanel team={await team(0)} eventId={EVENT} db={db} />);
      await typeBoxes(['Fake practice three']);
      // The queued old write arrives late and overwrites the shared practice path.
      await act(async () => {
        await db.set(practiceSubs + '/' + teamIds[0], queued);
      });
      // The team is not locked out: its new answer is saved again and counts.
      await waitFor(async () => {
        const s = await sub(0);
        expect(s?.boxes?.[0]).toBe('Fake practice three');
      });
      const boxes = await screen.findAllByLabelText(/^Answer /);
      expect(boxes[0]).toHaveValue('Fake practice three');
      await endAndReveal();
      expect(await screen.findByTestId('feud-total')).toHaveTextContent('Team total: 14 point(s)');
    });
  });
}

describe('#150 real Family Feud questions stay unchanged', () => {
  it('a real question saves no practice round and scores as before', async () => {
    const { openQuestion } = await import('./feudGame');
    await openQuestion(db, EVENT, 'fake-feud-1', db.now());
    render(<FamilyFeudPanel team={await team(0)} eventId={EVENT} db={db} />);
    const boxes = await screen.findAllByLabelText(/^Answer /);
    await userEvent.setup().type(boxes[0], 'Fake apple');
    const path = feudSubmissionPath(EVENT, 'fake-feud-1', teamIds[0]);
    await waitFor(async () => expect((await db.get<FeudSubmission>(path))?.boxes?.[0]).toBe('Fake apple'));
    expect(Object.keys((await db.get<Record<string, unknown>>(path)) ?? {}).sort()).toEqual(['boxes', 'updatedAt']);
    await endAndReveal();
    expect((await db.get<FeudSubmission>(path))?.result?.total).toBe(20);
    expect((await game()).practiceRound).toBeUndefined();
  });
});
