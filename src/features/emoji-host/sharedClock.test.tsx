import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import { hashPin, markUnlocked } from '../auth/pin';
import { FAKE_EMOJI_QUESTIONS, type EmojiAnswer, type EmojiGameState } from './emojiData';
import { openQuestion, submitAnswer } from './emojiGame';
import EmojiHostPage from './index';
import EmojiPanel from '../emoji-panel';
import { flattenSubmissions, submitVerse } from '../verse-panel/verseData';

// T20: shared server clock. Fake data only.
const EVENT = 'clock-test';
const base = 'events/' + EVENT;
const SERVER = 1_800_000_000_000; // fake server time
const TWO_MIN = 120_000;

/** Phones under test: own clock 2 minutes fast, and 2 minutes slow. */
const PHONES = [
  { name: 'fast', offset: TWO_MIN },
  { name: 'slow', offset: -TWO_MIN },
] as const;

let db: MemoryDb;
let teamIds: string[];

/** Puts this phone at server time t while its own clock is off by offset (+ = fast). */
function setPhoneClock(t: number, offset: number) {
  vi.setSystemTime(t + offset);
  db.setTimeOffset(-offset);
}

const team = (i: number) => ({ id: teamIds[i], color: 'blue', number: 1, name: 'Team ' + i, code: 'AAAAAA', leaderGuestId: null, createdAt: 0 });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(SERVER);
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  await setSimplePoints(db, EVENT);
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await db.set(base + '/settings/staffPinHash', await hashPin('2468'));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('T20 shared clock', () => {
  it('phones 2 minutes fast and 2 minutes slow show the same countdown and both in-time answers count', async () => {
    // Host opens the question on the server clock (20 s timer).
    await openQuestion(db, EVENT, 'fake-1');
    const s = (await db.get<EmojiGameState>(base + '/games/emoji')) as EmojiGameState;
    expect(s.endsAt).toBe(SERVER + 20_000);

    // 5 s later on the server: 15 s left on both phones and on the host.
    const shown: string[] = [];
    for (const phone of PHONES) {
      setPhoneClock(SERVER + 5_000, phone.offset);
      expect(Date.now()).not.toBe(db.now());
      const view = render(<EmojiPanel team={team(0)} eventId={EVENT} db={db} />);
      shown.push((await screen.findByTestId('emoji-panel-timer')).textContent ?? '');
      view.unmount();

      markUnlocked(await hashPin('2468'));
      const host = render(
        <MemoryRouter initialEntries={['/host/emoji']}>
          <EmojiHostPage db={db} eventId={EVENT} />
        </MemoryRouter>,
      );
      shown.push((await screen.findByTestId('emoji-countdown')).textContent ?? '');
      host.unmount();
    }
    expect(shown).toEqual(['15 s', ' · 15 s', '15 s', ' · 15 s']);

    // Both phones answer in time (server time SERVER + 10 s).
    const user = userEvent.setup();
    for (const [i, phone] of PHONES.entries()) {
      setPhoneClock(SERVER + 10_000, phone.offset);
      const view = render(<EmojiPanel team={team(i)} eventId={EVENT} db={db} />);
      const group = await screen.findByRole('group', { name: 'Answers' });
      await act(async () => {
        await user.click(within(group).getAllByRole('button')[0]);
      });
      await act(async () => {
        await user.click(screen.getByRole('button', { name: 'Submit answer A' }));
      });
      expect(await screen.findByText('Your answer is in.')).toBeInTheDocument();
      view.unmount();
    }
    const answers = (await db.get<Record<string, EmojiAnswer>>(base + '/submissions/emoji/fake-1')) ?? {};
    expect(Object.keys(answers).sort()).toEqual([teamIds[0], teamIds[1]].sort());
    for (const a of Object.values(answers)) {
      expect(a.at).toBe(SERVER + 10_000);
      expect(a.submittedAt).toBe(SERVER + 10_000);
      expect(a.at).toBeLessThanOrEqual(s.endsAt as number);
    }
  });

  it('an answer sent after the end is still rejected on both phones', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    // 1 s after the end on the server. The slow phone's own clock still reads before the end.
    for (const [i, phone] of PHONES.entries()) {
      setPhoneClock(SERVER + 21_000, phone.offset);
      const view = render(<EmojiPanel team={team(i)} eventId={EVENT} db={db} />);
      expect(await screen.findByTestId('emoji-panel-locked')).toHaveTextContent('Answers locked. Watch the big screen.');
      expect(screen.queryByRole('group', { name: 'Answers' })).toBeNull();
      view.unmount();
    }
    expect(await db.get(base + '/submissions/emoji/fake-1')).toBeNull();

    // Even if an answer is sent directly (e.g. from a stale screen), it is refused on both phones.
    for (const [i, phone] of PHONES.entries()) {
      setPhoneClock(SERVER + 21_000, phone.offset);
      expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[i], 'A')).toBe('late');
    }
    expect(await db.get(base + '/submissions/emoji/fake-1')).toBeNull();
  });

  it('verse submission time uses the shared clock', async () => {
    await db.set(base + '/games/verse/status', 'open');
    setPhoneClock(SERVER, TWO_MIN); // fast phone
    const r = await submitVerse(db, { teamId: teamIds[0], reference: 'Fake 1:1', text: 'fake verse text', eventId: EVENT });
    expect(r.ok).toBe(true);
    const subs = flattenSubmissions(await db.get<unknown>(base + '/submissions/verse'));
    expect(Object.values(subs).map((s) => s.at)).toEqual([SERVER]);
  });
});
