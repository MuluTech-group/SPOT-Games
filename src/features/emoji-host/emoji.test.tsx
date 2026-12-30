import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { db as appDb, EVENT_ID as APP_EVENT_ID } from '../../lib/db';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import { undoScore } from '../../lib/domain/score';
import { hashPin, markUnlocked } from '../auth/pin';
import type { ScoreEntry } from '../../lib/domain/types';
import GameArea from '../team-page/GameArea';
import { gamePanels } from '../team-page/gamePanels';
import {
  FAKE_EMOJI_QUESTIONS,
  emojiGamePath,
  phaseOf,
  emojiTimerSeconds,
  levelScoring,
  validateEmojiContent,
} from './emojiData';
import { endTimeEarly, lockQuestion, nextQuestion, openQuestion, pressMainButton, revealQuestion, submitAnswer } from './emojiGame';
import EmojiHostPage from './index';
import EmojiPanel from '../emoji-panel';

const EVENT = 'emoji-test';
const base = 'events/' + EVENT;

let db: Db;
let teamIds: string[];

async function setup() {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  await setSimplePoints(db, EVENT);
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await db.set(base + '/scoreLog', null);
}

async function log(): Promise<Record<string, ScoreEntry>> {
  return (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
}

beforeEach(setup);

describe('question validator', () => {
  const fake = () => JSON.parse(JSON.stringify(FAKE_EMOJI_QUESTIONS)) as Record<string, unknown>[];

  it('accepts the fake sample list', () => {
    const r = validateEmojiContent(JSON.stringify(FAKE_EMOJI_QUESTIONS));
    expect(r.ok).toBe(true);
    expect(r.questions).toHaveLength(4);
  });

  it('rejects invalid JSON and non-arrays', () => {
    expect(validateEmojiContent('{nope').ok).toBe(false);
    expect(validateEmojiContent('{"a":1}').ok).toBe(false);
    expect(validateEmojiContent('[]').ok).toBe(false);
  });

  it('requires exactly four options', () => {
    const list = fake();
    list[0].options = { A: 'Fake A', B: 'Fake B', C: 'Fake C' };
    const r = validateEmojiContent(JSON.stringify(list));
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/exactly four options/);
    const five = fake();
    five[1].options = { A: 'a', B: 'b', C: 'c', D: 'd', E: 'e' };
    expect(validateEmojiContent(JSON.stringify(five)).ok).toBe(false);
  });

  it('requires the answer to be one of A-D', () => {
    const list = fake();
    list[2].answer = 'E';
    const r = validateEmojiContent(JSON.stringify(list));
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/answer must be one of A, B, C, D/);
  });

  it('rejects an empty emoji string', () => {
    const list = fake();
    list[1].emojis = '   ';
    const r = validateEmojiContent(JSON.stringify(list));
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/emojis must not be empty/);
  });

  it('rejects duplicate ids and unknown levels', () => {
    const list = fake();
    list[1].id = list[0].id;
    list[2].level = 'impossible';
    const r = validateEmojiContent(JSON.stringify(list));
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/duplicate id/);
    expect(r.errors.join(' ')).toMatch(/level must be/);
  });
});

describe('settings lookups', () => {
  it('reads points per level and the timer from settings', async () => {
    const scoring = await db.get<never>(base + '/settings/scoring');
    expect(levelScoring(scoring, 'easy').points).toBe(1);
    expect(levelScoring(scoring, 'medium').points).toBe(2);
    expect(levelScoring(scoring, 'hard').points).toBe(3);
    expect(levelScoring(scoring, 'extreme').points).toBe(5);
    expect(emojiTimerSeconds(await db.get(base + '/settings/timers'), 'easy')).toBe(20);
    expect(emojiTimerSeconds({ timers: [{ id: 'x', name: 'Emoji puzzle', seconds: 35 }] }, 'easy')).toBe(35);
  });
});

describe('activities added by hand on Score settings', () => {
  const levels = ['easy', 'medium', 'hard', 'extreme', 'riddle', 'orthodox'] as const;
  const withActivity = (name: string, id: string, points: number) =>
    ({ categories: [{ id: 'games', name: 'Games', activities: [{ id, name, points }] }] }) as never;

  it('gives its own points for all six levels', () => {
    levels.forEach((level, i) => {
      const s = withActivity('Emoji puzzle ' + level, 'custom-' + i, 40 + i);
      expect(levelScoring(s, level).points).toBe(40 + i);
    });
  });

  it('matches names with other upper and lower case or extra spaces', () => {
    expect(levelScoring(withActivity('  EMOJI   Puzzle  RIDDLE ', 'x', 5), 'riddle').points).toBe(5);
  });

  it('accepts the id Score settings gives an added activity', () => {
    expect(levelScoring(withActivity('Other', 'emoji-puzzle-riddle', 7), 'riddle').points).toBe(7);
  });

  it('lets the name match win over the built-in id', () => {
    const s = {
      categories: [
        { id: 'games', name: 'Games', activities: [{ id: 'emoji-riddle', name: 'Built in', points: 3 }, { id: 'z', name: 'Emoji puzzle riddle', points: 9 }] },
      ],
    } as never;
    expect(levelScoring(s, 'riddle').points).toBe(9);
  });

  it('keeps the default points without any activity', () => {
    expect(levelScoring(null, 'riddle').points).toBe(3);
    expect(levelScoring(null, 'orthodox').points).toBe(3);
    expect(levelScoring(null, 'easy').points).toBe(2);
  });
});

describe('hand-added activity next to the built-in one', () => {
  it('wins for all six levels, with any case or spaces', () => {
    (['easy', 'medium', 'hard', 'extreme', 'riddle', 'orthodox'] as const).forEach((level, i) => {
      const s = {
        categories: [
          {
            id: 'games',
            name: 'Games',
            activities: [
              { id: 'emoji-' + level, name: 'Emoji puzzle ' + level, points: 3 },
              { id: 'emoji-puzzle-' + level, name: '  EMOJI  puzzle ' + level.toUpperCase(), points: 9 + i },
            ],
          },
        ],
      } as never;
      expect(levelScoring(s, level).points).toBe(9 + i);
    });
  });
});

describe('riddle and orthodox levels', () => {
  const six = () =>
    ['easy', 'medium', 'hard', 'extreme', 'riddle', 'orthodox'].map((level, i) => ({
      id: 'lv-' + i,
      level,
      emojis: String(i + 1),
      options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' },
      answer: 'A',
      reference: 'Fake 1:' + (i + 1),
      selected: true,
    }));

  it('accepts an import with all six levels and still refuses an unknown one', () => {
    expect(validateEmojiContent(JSON.stringify(six())).ok).toBe(true);
    const bad = six();
    bad[4].level = 'impossible';
    const r = validateEmojiContent(JSON.stringify(bad));
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/level must be easy, medium, hard, extreme, riddle or orthodox/);
  });

  it('a riddle question gives its own points from saved settings', async () => {
    await db.set(base + '/content/emoji', six());
    const scoring = await db.get<never>(base + '/settings/scoring');
    expect(levelScoring(scoring, 'riddle').points).toBe(3);
    await openQuestion(db, EVENT, 'lv-4', 1000);
    await submitAnswer(db, EVENT, 'lv-4', teamIds[0], 'A', () => 2000);
    await revealQuestion(db, EVENT, 30000);
    const entries = Object.values(await log());
    expect(entries.map((e) => e.points)).toEqual([3]);
    expect(entries[0].reason).toContain('Emoji puzzle riddle');
  });

  it('uses the default points when saved settings have no riddle or orthodox activity', async () => {
    const scoring = (await db.get<{ categories: { id: string; activities: { id: string }[] }[] }>(base + '/settings/scoring'))!;
    const without = {
      ...scoring,
      categories: scoring.categories.map((c) => ({ ...c, activities: c.activities.filter((a) => !/riddle|orthodox/.test(a.id)) })),
    };
    await db.set(base + '/settings/scoring', without);
    expect(levelScoring(without as never, 'riddle').points).toBe(3);
    expect(levelScoring(without as never, 'orthodox').points).toBe(3);
    expect(levelScoring(without as never, 'easy').points).toBe(1);
    await db.set(base + '/content/emoji', six());
    await openQuestion(db, EVENT, 'lv-5', 1000);
    await submitAnswer(db, EVENT, 'lv-5', teamIds[0], 'A', () => 2000);
    await revealQuestion(db, EVENT, 30000);
    expect(Object.values(await log()).map((e) => e.points)).toEqual([3]);
    // The saved settings were not overwritten.
    expect(await db.get(base + '/settings/scoring')).toEqual(without);
  });
});

describe('scoring on reveal', () => {
  it('scores only correct teams, with points from the level setting', async () => {
    await openQuestion(db, EVENT, 'fake-2', 1000); // medium, answer B, 2 points
    expect(await submitAnswer(db, EVENT, 'fake-2', teamIds[0], 'B', () => 2000)).toBe('saved');
    expect(await submitAnswer(db, EVENT, 'fake-2', teamIds[1], 'B', () => 2000)).toBe('saved');
    expect(await submitAnswer(db, EVENT, 'fake-2', teamIds[2], 'C', () => 2000)).toBe('saved');
    const r = await revealQuestion(db, EVENT, 30000);
    expect(r.scoredTeamIds.sort()).toEqual([teamIds[0], teamIds[1]].sort());
    const entries = Object.values(await log());
    expect(entries).toHaveLength(2);
    for (const e of entries) {
      expect(e.points).toBe(2);
      expect(e.categoryId).toBe('games');
      expect(e.reason).toContain('Emoji puzzle medium');
      expect(e.byRole).toBe('host');
    }
    expect(phaseOf((await db.get<{ status: unknown }>(base + '/games/emoji'))?.status)).toBe('revealed');
  });

  it('uses the hard level points', async () => {
    await openQuestion(db, EVENT, 'fake-3', 1000);
    await submitAnswer(db, EVENT, 'fake-3', teamIds[0], 'C', () => 2000);
    await revealQuestion(db, EVENT, 30000);
    expect(Object.values(await log()).map((e) => e.points)).toEqual([3]);
  });

  it('revealing twice does not double the points', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000);
    await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 2000);
    await revealQuestion(db, EVENT, 30000);
    await db.update(base + '/games/emoji', { status: { status: 'locked', state: 'open' } });
    const second = await revealQuestion(db, EVENT, 31000);
    expect(second.alreadyScored).toBe(true);
    expect(Object.values(await log())).toHaveLength(1);
  });

  it('does not re-score after the points were undone', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000);
    await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 2000);
    await revealQuestion(db, EVENT, 30000);
    const id = Object.keys(await log())[0];
    await undoScore(db, id, { eventId: EVENT });
    await revealQuestion(db, EVENT, 32000);
    const entries = Object.values(await log());
    expect(entries.filter((e) => !e.undone && !e.undoOf)).toHaveLength(0);
  });

  it('does not count a late answer', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000); // ends at 21000
    await db.set(base + '/submissions/emoji/fake-1/' + teamIds[0], { choice: 'A', at: 25000 });
    await revealQuestion(db, EVENT, 30000);
    expect(Object.values(await log())).toHaveLength(0);
  });
});

describe('lock-in rules', () => {
  it('a second tap by the same team does not change its answer', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000);
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'C', () => 2000)).toBe('saved');
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 3000)).toBe('already-answered');
    expect(await db.get(base + '/submissions/emoji/fake-1/' + teamIds[0])).toEqual({ choice: 'C', at: 2000, submittedAt: 2000 });
  });

  it('rejects answers after the timer ends', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000);
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 21001)).toBe('late');
    expect(await db.get(base + '/submissions/emoji/fake-1/' + teamIds[0])).toBeNull();
  });

  it('rejects answers when the question is locked or not current', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000);
    await lockQuestion(db, EVENT);
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 2000)).toBe('not-open');
    expect(await submitAnswer(db, EVENT, 'fake-2', teamIds[0], 'A', () => 2000)).toBe('not-open');
  });

  it('timer length changes in settings apply to the next question', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000);
    expect((await db.get<{ endsAt: number }>(base + '/games/emoji'))?.endsAt).toBe(21000);
    await db.set(base + '/settings/timers', { timers: [{ id: 'emoji', name: 'Emoji puzzle', seconds: 45 }] });
    expect((await db.get<{ endsAt: number }>(base + '/games/emoji'))?.endsAt).toBe(21000);
    await revealQuestion(db, EVENT, 22000);
    await nextQuestion(db, EVENT);
    await openQuestion(db, EVENT, undefined, 50000);
    const s = await db.get<{ endsAt: number; currentQuestionId: string }>(base + '/games/emoji');
    expect(s?.currentQuestionId).toBe('fake-2');
    expect(s?.endsAt).toBe(95000);
  });
});

describe('leader panel', () => {
  const team = () => ({ id: teamIds[0], color: 'blue', number: 1, name: 'Blue', code: 'AAAAAA', leaderGuestId: null, createdAt: 0 });

  it('is registered in the game panel registry', () => {
    expect(gamePanels.map((p) => p.id)).toContain('emoji');
  });

  it('locks after Submit and shows the result after reveal', async () => {
    const user = userEvent.setup();
    await openQuestion(db, EVENT, 'fake-1');
    render(<EmojiPanel team={team()} eventId={EVENT} db={db} />);
    const group = await screen.findByRole('group', { name: 'Answers' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons).toHaveLength(4);
    await user.click(buttons[0]); // A, correct
    await user.click(screen.getByRole('button', { name: 'Submit answer A' }));
    expect(await screen.findByText('Your answer is in.')).toBeInTheDocument();
    expect(within(group).getAllByRole('button').every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    await user.click(buttons[1]);
    expect(await db.get<{ choice: string }>(base + '/submissions/emoji/fake-1/' + teamIds[0])).toMatchObject({ choice: 'A' });

    await act(async () => {
      await lockQuestion(db, EVENT);
      await revealQuestion(db, EVENT);
    });
    const result = await screen.findByTestId('emoji-panel-result');
    expect(await within(result).findByText('Correct! +1 point')).toBeInTheDocument();
  });

  it('stays visible on the team page while locked and after reveal, and hides when closed', async () => {
    // GameArea renders panels without a db prop, so the panel uses the app-wide db.
    const EVENT_ID = APP_EVENT_ID;
    const appBase = 'events/' + EVENT_ID;
    await appDb.set('events', null);
    await seedDemoEvent(appDb, { teams: 3, eventId: EVENT_ID });
    await setSimplePoints(appDb, EVENT_ID);
    await appDb.set(appBase + '/content/emoji', FAKE_EMOJI_QUESTIONS);
    const id = Object.keys((await appDb.get<Record<string, unknown>>(appBase + '/teams')) ?? {}).sort()[0];
    render(<GameArea team={{ ...team(), id }} eventId={EVENT_ID} db={appDb} />);
    await screen.findByText('No game is open right now.');
    await act(async () => {
      await openQuestion(appDb, EVENT_ID, 'fake-1');
    });
    expect(await screen.findByTestId('emoji-panel')).toBeInTheDocument();
    await act(async () => {
      await lockQuestion(appDb, EVENT_ID);
    });
    expect(await screen.findByText('Answers locked. Watch the big screen.')).toBeInTheDocument();
    await act(async () => {
      await revealQuestion(appDb, EVENT_ID);
    });
    expect(await screen.findByTestId('emoji-panel-result')).toBeInTheDocument();
    // #247: Next question opens the next question at once, with no countdown: the phone can answer.
    await act(async () => {
      await nextQuestion(appDb, EVENT_ID);
    });
    expect(await screen.findByTestId('emoji-panel-emojis')).toBeInTheDocument();
    expect(screen.queryByTestId('emoji-panel-look')).not.toBeInTheDocument();
    // Closing hides the panel
    await act(async () => {
      await appDb.update(appBase + '/games/emoji', { status: 'closed' });
    });
    await screen.findByText('No game is open right now.');
    expect(screen.queryByTestId('emoji-panel')).not.toBeInTheDocument();
  });

  it('follows the game through the team page game area while open', async () => {
    await db.set(base + '/games/emoji', { status: 'closed', currentQuestionId: null, opensAt: null, endsAt: null });
    render(<GameArea team={team()} eventId={EVENT} db={db} />);
    expect(await screen.findByText('No game is open right now.')).toBeInTheDocument();
    await act(async () => {
      await openQuestion(db, EVENT, 'fake-1');
    });
    expect(await screen.findByTestId('emoji-panel')).toBeInTheDocument();
  });
});

describe('host page', () => {
  async function setPin() {
    sessionStorage.clear();
    await db.update(base + '/settings', { staffPinHash: await hashPin('2468') });
  }

  async function unlockWithPin() {
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('PIN'), '2468');
    await user.click(screen.getByRole('button', { name: /unlock/i }));
  }

  async function unlockSession() {
    markUnlocked(await hashPin('2468'));
  }

  it('is behind the staff PIN and imports content with a preview', async () => {
    const user = userEvent.setup();
    await db.set(base + '/content/emoji', null);
    await setPin();
    render(
      <MemoryRouter initialEntries={['/host/emoji']}>
        <EmojiHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(await screen.findByLabelText('PIN')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Import content' })).not.toBeInTheDocument();
    await unlockWithPin();
    // The PIN page shows the same heading, so wait for content that exists only behind the PIN.
    const box = await screen.findByLabelText('Questions JSON');
    expect(screen.getByRole('heading', { name: 'Emoji puzzles' })).toBeInTheDocument();

    await user.click(box);
    await user.paste(JSON.stringify([{ id: 'bad', level: 'easy', emojis: '', options: { A: 'a', B: 'b', C: 'c' }, answer: 'Z' }]));
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    await user.clear(box);
    await user.click(box);
    await user.paste(JSON.stringify(FAKE_EMOJI_QUESTIONS));
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByTestId('emoji-import-preview')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save questions' }));
    await screen.findByText('Saved 4 question(s).');
    expect(await db.get(base + '/content/emoji')).toHaveLength(4);
  });

  it('runs Start game, Start answers, End time early, Reveal answer, and the projector view follows', async () => {
    const user = userEvent.setup();
    await setPin();
    await unlockSession();
    const host = render(
      <MemoryRouter initialEntries={['/host/emoji']}>
        <EmojiHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Emoji puzzles' });
    expect(screen.getByTestId('host-projector-warning')).toHaveTextContent('Do not share this page on the projector. Share /screen.');
    await user.click(screen.getByRole('button', { name: 'Start game' }));
    await screen.findByText('Game starting: 5 second countdown.');
    expect(screen.getByTestId('emoji-status')).toHaveTextContent('countdown');
    host.unmount();

    // Advance past countdown into Step 2 (shown) and Step 3 (open)
    await openQuestion(db, EVENT, 'fake-1');
    render(
      <MemoryRouter initialEntries={['/host/emoji?view=screen']}>
        <EmojiHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('emoji-screen-emojis')).toHaveTextContent('1');
    expect(screen.queryByTestId('emoji-screen-answer')).not.toBeInTheDocument();
    await act(async () => {
      await lockQuestion(db, EVENT);
    });
    expect(await screen.findByTestId('big-timer-number')).toHaveTextContent("Time's up");
    await act(async () => {
      await revealQuestion(db, EVENT);
    });
    expect(await screen.findByTestId('emoji-screen-answer')).toHaveTextContent('Answer A - Fake 1:1');
  });
});

describe('T48 answer clock tolerance (architect check)', () => {
  it('an answer saved 200 ms "after" the lock because of clock difference still counts, and one sent after the lock is still refused', async () => {
    await openQuestion(db, EVENT, 'fake-2', 1000);
    expect(await submitAnswer(db, EVENT, 'fake-2', teamIds[0], 'B', () => 1500)).toBe('saved');
    await endTimeEarly(db, EVENT, 2000);
    const state = (await db.get<{ opensAt: number; endsAt: number }>(base + '/games/emoji'))!;
    expect(state.endsAt).toBe(2000);
    // The phone clock is 200 ms ahead: its saved answer is stamped after the host's lock time.
    await db.update(base + '/submissions/emoji/fake-2/' + teamIds[0], { at: state.endsAt + 200 });
    // A phone clock 200 ms behind stamps an answer just before opensAt.
    await db.set(base + '/submissions/emoji/fake-2/' + teamIds[1], { choice: 'B', at: state.opensAt - 200 });
    // Sent after the lock: refused, nothing saved.
    expect(await submitAnswer(db, EVENT, 'fake-2', teamIds[2], 'B', () => 2500)).toBe('not-open');
    expect(await db.get(base + '/submissions/emoji/fake-2/' + teamIds[2])).toBeNull();

    await revealQuestion(db, EVENT, 3000);
    const l = await log();
    const pts = (t: string) => Object.values(l).filter((e) => e.teamId === t && !e.undone && !e.undoOf).map((e) => e.points);
    expect(pts(teamIds[0]).length).toBe(1);
    expect(pts(teamIds[0])[0]).toBeGreaterThan(0);
    expect(pts(teamIds[1])[0]).toBe(pts(teamIds[0])[0]);
    expect(pts(teamIds[2]).filter((p) => p > 0)).toEqual([]);
  });

  it('isAnswerInTime allows 1 s of clock difference on each side and no more', async () => {
    const { isAnswerInTime } = await import('./emojiData');
    const st = { opensAt: 10_000, endsAt: 20_000 } as Parameters<typeof isAnswerInTime>[1];
    expect(isAnswerInTime({ choice: 'A', at: 20_200 }, st)).toBe(true);
    expect(isAnswerInTime({ choice: 'A', at: 21_000 }, st)).toBe(true);
    expect(isAnswerInTime({ choice: 'A', at: 21_001 }, st)).toBe(false);
    expect(isAnswerInTime({ choice: 'A', at: 9_800 }, st)).toBe(true);
    expect(isAnswerInTime({ choice: 'A', at: 8_999 }, st)).toBe(false);
  });

  it('two host devices: a tap on host B within 2s is disabled and refused, End time early works after 2s, and 0:00 auto-lock still works', async () => {
    const pinHash = await hashPin('2468');
    await db.update(base + '/settings', { staffPinHash: pinHash });
    markUnlocked(pinHash);
    await db.update(emojiGamePath(EVENT), {
      status: { status: 'shown', state: 'open' },
      currentQuestionId: 'fake-1',
      countdownEndsAt: null,
      stepChangedAt: null,
    });

    const hostA = render(
      <MemoryRouter initialEntries={['/host/emoji']}>
        <EmojiHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const hostB = render(
      <MemoryRouter initialEntries={['/host/emoji']}>
        <EmojiHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const btnA = (await within(hostA.container).findByTestId('emoji-main-button')) as HTMLButtonElement;
    const btnB = (await within(hostB.container).findByTestId('emoji-main-button')) as HTMLButtonElement;
    await waitFor(() => {
      expect(btnA).toHaveTextContent('Start answers');
      expect(btnB).toHaveTextContent('Start answers');
      expect(btnA).toBeEnabled();
      expect(btnB).toBeEnabled();
    });

    // Host A taps Start answers.
    fireEvent.click(btnA);
    await waitFor(async () => {
      const g = await db.get<Record<string, unknown>>(emojiGamePath(EVENT));
      expect(g?.status).toBe('open');
    });

    // Both host devices show "End time early" and disable the main button for 2 seconds.
    await waitFor(() => {
      expect(btnA).toHaveTextContent('End time early');
      expect(btnB).toHaveTextContent('End time early');
      expect(btnA).toBeDisabled();
      expect(btnB).toBeDisabled();
    });

    // Even if a tap still gets through host B at 100ms, 300ms or 600ms, the transaction refuses it.
    const rawOpen = (await db.get<Record<string, unknown>>(emojiGamePath(EVENT))) ?? {};
    const openedAt = rawOpen.stepChangedAt as number;
    expect(typeof openedAt).toBe('number');
    for (const delay of [100, 300, 600, 1999]) {
      const res = await pressMainButton(db, EVENT, openedAt + delay, { status: 'open', questionId: 'fake-1' });
      expect(res.ok).toBe(false);
      expect(res.message).toMatch(/already moved on/i);
      const cur = await db.get<Record<string, unknown>>(emojiGamePath(EVENT));
      expect(cur?.status).toBe('open');
    }

    // Automatic lock at 0:00 still works (effectivePhase becomes 'locked' when endsAt is reached).
    const { effectivePhase, normalizeGameState } = await import('./emojiData');
    expect(effectivePhase(normalizeGameState(rawOpen), rawOpen.endsAt as number)).toBe('locked');

    // After 2 seconds, host B's button re-enables and "End time early" works.
    await waitFor(() => expect(btnB).toBeEnabled(), { timeout: 3000 });
    fireEvent.click(btnB);
    await waitFor(async () => {
      const cur = await db.get<Record<string, unknown>>(emojiGamePath(EVENT));
      expect(cur?.status).toEqual({ status: 'locked', state: 'open' });
    });
    hostA.unmount();
    hostB.unmount();
  }, 10000);
});
