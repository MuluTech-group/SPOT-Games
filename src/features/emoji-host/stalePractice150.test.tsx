import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { Team } from '../../lib/domain/types';
import { FAKE_EMOJI_QUESTIONS, PRACTICE_ID, type EmojiAnswer } from './emojiData';
import { endTimeEarly, revealQuestion, startAnswers, startPractice } from './emojiGame';
import EmojiPanel from '../emoji-panel';

// #150: does emoji practice have the same problem as Family Feud practice?
const EVENT = 'emoji-stale-practice-150';
const base = 'events/' + EVENT;
const practiceAnswers = base + '/submissions/emoji/' + PRACTICE_ID;

let db: Db;
let teamIds: string[];

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await db.set(base + '/scoreLog', null);
  window.localStorage.clear();
});

const team = async (i: number) => ({ id: teamIds[i], ...(await db.get<Team>(base + '/teams/' + teamIds[i]))! });
const stored = () => db.get<EmojiAnswer & { practiceRound?: number }>(practiceAnswers + '/' + teamIds[0]);
const pressed = (c: string) =>
  screen.getAllByRole('button').filter((b) => b.classList.contains('emoji-choice') && b.getAttribute('aria-pressed') === 'true' && b.textContent?.trim().startsWith(c));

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

for (const submitted of [false, true]) {
  const label = submitted ? 'submitted' : 'only chosen';
  describe('#150 emoji practice, answer ' + label + ' while offline', () => {
    it('a queued old answer that lands in the next practice round is not counted or shown', async () => {
      await openPractice();
      const view = render(<EmojiPanel team={await team(0)} eventId={EVENT} db={db} />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: /^B Fake practice B/ }));
      if (submitted) await user.click(screen.getByRole('button', { name: 'Submit answer B' }));
      await waitFor(async () => expect((await stored())?.choice).toBe('B'));
      const queued = (await stored())!;
      await endAndReveal();
      await openPractice();
      await act(async () => {
        await db.set(practiceAnswers + '/' + teamIds[0], queued);
      });
      await screen.findByRole('group', { name: 'Answers' });
      await waitFor(() => expect(pressed('B').length).toBe(0));
      await endAndReveal();
      expect(await screen.findByTestId('emoji-panel-result')).toHaveTextContent('No answer from your team.');
      view.unmount();
    });

    it('a queued old answer that lands after the team answered the new round does not replace the new answer', async () => {
      await openPractice();
      const view = render(<EmojiPanel team={await team(0)} eventId={EVENT} db={db} />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: /^A Fake practice A/ }));
      if (submitted) await user.click(screen.getByRole('button', { name: 'Submit answer A' }));
      await waitFor(async () => expect((await stored())?.choice).toBe('A'));
      const queued = (await stored())!;
      await endAndReveal();
      view.unmount();
      await openPractice();
      // The phone was reloaded and is on the new round.
      render(<EmojiPanel team={await team(0)} eventId={EVENT} db={db} />);
      await user.click(await screen.findByRole('button', { name: /^B Fake practice B/ }));
      if (submitted) await user.click(screen.getByRole('button', { name: 'Submit answer B' }));
      await waitFor(async () => expect((await stored())?.choice).toBe('B'));
      const round2 = (await db.get<Record<string, unknown>>(base + '/games/emoji'))?.practiceRound;
      // The queued old write arrives late and overwrites the shared practice path.
      await act(async () => {
        await db.set(practiceAnswers + '/' + teamIds[0], queued);
      });
      // The team is not locked out: its answer for this round is saved again.
      await waitFor(async () => {
        const s = await stored();
        expect(s?.choice).toBe('B');
        expect(s?.practiceRound).toBe(round2);
      });
      await waitFor(() => expect(pressed('B').length).toBe(1));
      if (submitted) expect(screen.getByRole('button', { name: 'Submitted: B' })).toBeDisabled();
      await endAndReveal();
      expect(await screen.findByTestId('emoji-panel-result')).toHaveTextContent('Correct! Practice, no points.');
    });
  });
}
