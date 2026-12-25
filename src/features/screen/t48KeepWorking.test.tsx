import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import { eventPath, EVENT_ID } from '../../lib/db/event';
import { hashPin, markUnlocked } from '../auth/pin';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import HostPage from '../host';
import ReadyPage from '../ready';
import { checkGamesClosed, loadReadySnapshot } from '../ready/readyChecks';
import RehearsalPage from '../rehearsal';
import { addPretendTeams } from '../rehearsal/pretendTeams';
import EmojiHostPage from '../emoji-host';
import FamilyFeudHostPage from '../family-feud-host';
import VerseHostPage from '../verse-host';
import VersePanel from '../verse-panel';
import EmojiPanel from '../emoji-panel';
import FamilyFeudPanel from '../family-feud-panel';
import ScreenPage from './index';
import * as emojiGame from '../emoji-host/emojiGame';
import * as feudGame from '../family-feud-host/feudGame';
import { setGameOpen } from '../host/hostData';
import { verseSubmissionsPath, listSubmissions } from '../verse-panel/verseData';
import { COUNTDOWN_MS } from '../emoji-host/emojiData';
import type { FeudSubmission } from '../family-feud-host/feudData';

// All content below is generated fake data.
const EVENT = EVENT_ID;
const p = (sub: string) => eventPath(sub, EVENT);

const TEAM_1: Team & { id: string } = { id: 't1', name: 'Fake Red', number: 1, color: 'red', code: 'RED1', leaderGuestId: 'g1', createdAt: 1 };
const TEAM_2: Team & { id: string } = { id: 't2', name: 'Fake Blue', number: 2, color: 'blue', code: 'BLU1', leaderGuestId: 'g2', createdAt: 2 };

const LONG = {
  A: 'A traveler builds a wooden boat in the hills and gathers pairs of animals before a forty-day storm covers the valleys.',
  B: 'A young shepherd walks across a rocky valley with five smooth stones and a sling to face an armored champion.',
  C: 'A prophet boards a merchant ship sailing far across the sea, meets a sudden storm, and spends three days in a fish.',
  D: 'A ruler dreams of seven healthy ears of grain and seven thin ones, and a prisoner explains years of plenty.',
};

let db: MemoryDb;

function wrap(ui: React.ReactNode, initialEntry = '/') {
  return render(<MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>);
}

async function log(): Promise<Record<string, ScoreEntry>> {
  return (await db.get<Record<string, ScoreEntry>>(p('scoreLog'))) ?? {};
}

function activeFeud(l: Record<string, ScoreEntry>) {
  return Object.values(l).filter((e) => !e.undone && !e.undoOf && e.activityId === 'family-feud');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  sessionStorage.clear();
  window.localStorage.clear();
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 0, eventId: EVENT });
  await setSimplePoints(db, EVENT);
  const hash = await hashPin('2468');
  await db.update(p('settings'), { staffPinHash: hash });
  markUnlocked(hash);
  await db.set(p('teams'), { t1: TEAM_1, t2: TEAM_2 });
  await db.set(p('scoreLog'), null);
  await db.set(p('content/emoji'), {
    eq1: { id: 'eq1', level: 'easy', emojis: '🚢🐾🌧️🌈🕊️⛰️', options: LONG, answer: 'A', reference: 'Fake 1:1', selected: true },
  });
  await db.set(p('content/feud'), {
    fq1: {
      id: 'fq1', order: 1, ready: true, multiplier: 1, wordList: null, offBoard: [],
      text: 'Name a fake thing on the table',
      answers: [
        { text: 'Fake bread', aliases: [] },
        { text: 'Fake soup', aliases: [] },
        { text: 'Fake nuts', aliases: [] },
        { text: 'Fake honey', aliases: [] },
      ],
    },
  });
  await db.set(p('content/verse'), { reference: 'Fake 1:1', text: 'fake words for a test verse' });
});

describe('T48 must keep working: Close game on /host during Family Feud', () => {
  it('Close game during a Family Feud question before the reveal keeps answers, keeps Reveal all the rest, and the points are saved once', async () => {
    await feudGame.startGame(db, EVENT, Date.now() - COUNTDOWN_MS - 100);
    await feudGame.startAnswers(db, EVENT);
    await db.set(p('submissions/family-feud/fq1/t1'), { boxes: ['Fake bread', 'Fake nuts', '', ''], updatedAt: db.now() });
    await feudGame.endTimeEarly(db, EVENT);
    const host = wrap(<HostPage db={db} eventId={EVENT} />);
    // While locked, /host asks to reveal first instead of offering Close game.
    expect(await within(host.container).findByTestId('host-game-reveal-first-family-feud')).toBeInTheDocument();
    host.unmount();

    // Close game on /host writes only status 'closed'.
    await setGameOpen(db, EVENT, 'family-feud', false);
    const feudHost = wrap(<FamilyFeudHostPage db={db} eventId={EVENT} />, '/host/family-feud');
    await waitFor(() => expect(within(feudHost.container).getByTestId('feud-status')).toHaveTextContent('closed'));
    expect(within(feudHost.container).getByTestId('feud-reveal-first')).toBeInTheDocument();
    expect(within(feudHost.container).getByTestId('feud-main-button')).toHaveTextContent('Reveal all the rest');
    expect(within(feudHost.container).getByTestId('feud-reveal-btn-3')).toBeInTheDocument();
    const saved = await db.get<FeudSubmission>(p('submissions/family-feud/fq1/t1'));
    expect(saved?.boxes?.slice(0, 2)).toEqual(['Fake bread', 'Fake nuts']);
    expect(activeFeud(await log())).toHaveLength(0);

    // Reveal one answer, then the rest with the main button: points saved once.
    expect((await feudGame.revealAnswer(db, EVENT, 3)).ok).toBe(true);
    expect(activeFeud(await log())).toHaveLength(0);
    const user = userEvent.setup();
    await user.click(within(feudHost.container).getByTestId('feud-main-button'));
    await waitFor(async () => expect(activeFeud(await log())).toHaveLength(2));
    const l = await log();
    expect(l['feud-fq1-t1']?.points).toBe(10 + 8);
    await feudGame.revealAllRemaining(db, EVENT);
    expect(await log()).toEqual(l);
  });
});

describe('T48 must keep working: rehearsal play along with the new steps', () => {
  it('pretend teams do not answer during the countdown or while the question is shown, answer after Start answers, and stop at lock', async () => {
    const user = userEvent.setup();
    const page = wrap(<RehearsalPage db={db} eventId={EVENT} env={{ eventId: 'dev', isDemoMode: false }} playAlongTiming={{ minDelayMs: 0, maxDelayMs: 30, tickMs: 20 }} />, '/host/rehearsal');
    await db.set(p('teams'), null);
    await addPretendTeams(db, EVENT, 4, { env: { eventId: 'dev', isDemoMode: false } });
    await waitFor(() => expect(within(page.container).getByTestId('rehearsal-team-count')).toHaveTextContent('Pretend teams now: 4'));
    await user.click(await within(page.container).findByTestId('rehearsal-play-along'));

    // Step 1 and 2: countdown, then shown. Phones are locked, so pretend teams must not answer.
    await emojiGame.startGame(db, EVENT);
    await sleep(600);
    expect(await db.get(p('submissions/emoji/eq1'))).toBeNull();
    await db.update(p('games/emoji'), { countdownEndsAt: Date.now() - 100 });
    await sleep(600);
    expect(await db.get(p('submissions/emoji/eq1'))).toBeNull();

    await feudGame.startGame(db, EVENT);
    await sleep(400);
    await db.update(p('games/family-feud'), { countdownEndsAt: Date.now() - 100 });
    await sleep(600);
    expect(await db.get(p('submissions/family-feud/fq1'))).toBeNull();

    // Step 3: Start answers. Pretend teams answer.
    await emojiGame.startAnswers(db, EVENT);
    await feudGame.startAnswers(db, EVENT);
    await waitFor(async () => {
      const a = (await db.get<Record<string, unknown>>(p('submissions/emoji/eq1'))) ?? {};
      expect(Object.keys(a).length).toBeGreaterThan(0);
    }, { timeout: 8000 });
    await waitFor(async () => {
      const s = (await db.get<Record<string, unknown>>(p('submissions/family-feud/fq1'))) ?? {};
      expect(Object.keys(s).length).toBeGreaterThan(0);
    }, { timeout: 8000 });

    // Step 4: lock. Reveal scores.
    await emojiGame.endTimeEarly(db, EVENT);
    await emojiGame.revealQuestion(db, EVENT);
    await waitFor(() => expect(within(page.container).getByTestId('rehearsal-line-emoji')).toHaveTextContent('Revealed and scored'));
    await feudGame.endTimeEarly(db, EVENT);
    await feudGame.revealAllRemaining(db, EVENT);
    expect(activeFeud(await log()).length).toBeGreaterThan(0);
  }, 30000);
});

describe('T48 must keep working: ready check and night plan with the new steps', () => {
  it('the ready check counts countdown, shown, open, locked and revealed as not closed, and closed as closed', async () => {
    const games = async () => checkGamesClosed(await loadReadySnapshot(db, EVENT));
    expect((await games()).message).toBe('No game is open.');
    const steps: [string, unknown][] = [
      ['countdown', { status: 'countdown', state: 'open' }],
      ['shown', { status: 'shown', state: 'open' }],
      ['open', 'open'],
      ['locked', { status: 'locked', state: 'open' }],
      ['revealed', { status: 'revealed', state: 'open' }],
    ];
    for (const [name, status] of steps) {
      await db.set(p('games/family-feud'), { status, questionId: 'fq1', opensAt: Date.now() });
      const r = await games();
      expect(r.message, name).toBe('A game is still open: Family Feud.');
      expect(r.level, name).toBe('red');
    }
    await db.set(p('games/family-feud/status'), 'closed');
    await db.set(p('games/emoji'), { status: { status: 'shown', state: 'open' }, currentQuestionId: 'eq1' });
    expect((await games()).message).toMatch(/still open: Emoji/);
    await db.set(p('games/emoji/status'), 'closed');
    await db.set(p('games/verse/status'), { status: 'countdown', state: 'open', countdownEndsAt: Date.now() + 4000 });
    expect((await games()).message).toMatch(/still open: /);
    await db.set(p('games/verse/status'), 'closed');
    expect((await games()).message).toBe('No game is open.');

    // The ready check page shows the same result for a game in the shown step.
    await db.set(p('games/family-feud/status'), { status: 'shown', state: 'open' });
    const page = wrap(<ReadyPage db={db} eventId={EVENT} demoMode={false} />, '/host/ready');
    expect(await within(page.container).findByText(/still open: Family Feud/)).toBeInTheDocument();
  });

  it('the night plan on /host keeps working while a game moves through the new steps', async () => {
    const page = wrap(<HostPage db={db} eventId={EVENT} />);
    const plan = await within(page.container).findByTestId('night-plan');
    const before = plan.textContent;
    expect(before).toBeTruthy();
    await emojiGame.startGame(db, EVENT);
    await db.update(p('games/emoji'), { countdownEndsAt: Date.now() - 100 });
    await emojiGame.startAnswers(db, EVENT);
    await emojiGame.endTimeEarly(db, EVENT);
    await emojiGame.revealQuestion(db, EVENT);
    await waitFor(() => expect(within(page.container).getByTestId('host-game-status-emoji')).toHaveTextContent('Open (revealed)'));
    expect(within(page.container).getByTestId('night-plan').textContent).toBe(before);
    // The night plan step buttons still work.
    const user = userEvent.setup();
    const start = within(page.container).queryAllByRole('button', { name: /start/i }).filter((b) => b.closest('[data-testid="night-plan"]'));
    expect(start.length).toBeGreaterThan(0);
    await user.click(start[0]);
    await waitFor(() => expect(within(page.container).getByTestId('night-plan').textContent).not.toBe(before));
    const planNow = within(page.container).getByTestId('night-plan');
    expect(within(planNow).getByTestId('night-plan-focus').textContent).toContain('Now');
  });
});

describe('T48 must keep working: ?view=screen pages at each step', () => {
  it('Emoji /host/emoji?view=screen shows the same step as /screen: countdown, shown, open, locked, revealed', async () => {
    const view = wrap(<EmojiHostPage db={db} eventId={EVENT} />, '/host/emoji?view=screen');
    const big = wrap(<ScreenPage db={db} eventId={EVENT} />, '/screen');
    await db.set(p('display/screen'), { mode: 'emoji' });
    const text = (c: HTMLElement) => (c.textContent ?? '').replace(/\s+/g, ' ');

    await emojiGame.startGame(db, EVENT);
    await waitFor(() => expect(text(view.container)).toContain('Get ready'));
    await waitFor(() => expect(text(big.container)).toContain('Get ready'));

    await act(async () => {
      await db.update(p('games/emoji'), { countdownEndsAt: Date.now() - 100 });
    });
    await waitFor(() => expect(text(view.container)).toContain('A traveler builds a wooden boat'));
    expect(text(view.container)).toContain('Question 1 of 1');
    await waitFor(() => expect(text(big.container)).toContain('A traveler builds a wooden boat'));

    await emojiGame.startAnswers(db, EVENT);
    await waitFor(() => expect(view.container.querySelector('[data-testid=big-timer]')).not.toBeNull());
    expect(text(view.container)).toContain('of 2 teams submitted');

    await emojiGame.endTimeEarly(db, EVENT);
    await waitFor(() => expect(text(view.container)).toContain("Time's up"));

    await emojiGame.submitAnswer(db, EVENT, 'eq1', 't1', 'A');
    await emojiGame.revealQuestion(db, EVENT);
    await waitFor(() => expect(text(view.container)).toContain('Answer: A.'));
    await waitFor(() => expect(text(big.container)).toContain('Answer: A.'));
  });

  it('Family Feud /host/family-feud?view=screen shows the same step as /screen, including mixed reveal with team counts', async () => {
    const view = wrap(<FamilyFeudHostPage db={db} eventId={EVENT} />, '/host/family-feud?view=screen');
    const big = wrap(<ScreenPage db={db} eventId={EVENT} />, '/screen');
    await db.set(p('display/screen'), { mode: 'family-feud' });
    const text = (c: HTMLElement) => (c.textContent ?? '').replace(/\s+/g, ' ');

    await feudGame.startGame(db, EVENT);
    await waitFor(() => expect(text(view.container)).toContain('Get ready'));
    await waitFor(() => expect(text(big.container)).toContain('Get ready'));

    await act(async () => {
      await db.update(p('games/family-feud'), { countdownEndsAt: Date.now() - 100 });
    });
    await waitFor(() => expect(text(view.container)).toContain('Name a fake thing on the table'));
    expect(text(view.container)).not.toContain('Fake bread');

    await feudGame.startAnswers(db, EVENT);
    await waitFor(() => expect(text(view.container)).toContain('Name a fake thing on the table'));
    await db.set(p('submissions/family-feud/fq1/t1'), { boxes: ['Fake bread', 'Fake nuts', '', ''], updatedAt: db.now() });
    await db.set(p('submissions/family-feud/fq1/t2'), { boxes: ['Fake bread', '', '', ''], updatedAt: db.now() });
    await feudGame.endTimeEarly(db, EVENT);
    await waitFor(() => expect(text(view.container)).toContain("Time's up"));
    expect(text(view.container)).not.toContain('Fake bread');

    await feudGame.revealAnswer(db, EVENT, 3);
    await waitFor(() => expect(text(view.container)).toContain('Fake nuts'));
    expect(text(view.container)).toContain('1 team');
    expect(text(view.container)).not.toContain('Fake bread');
    await waitFor(() => expect(text(big.container)).toContain('Fake nuts'));

    await feudGame.revealAllRemaining(db, EVENT);
    await waitFor(() => expect(text(view.container)).toContain('Fake honey'));
    expect(text(view.container)).toContain('2 teams');
    expect(text(view.container)).toContain('No team');
    await waitFor(() => expect(text(big.container)).toContain('Fake honey'));
  });
});

describe('T48 Scrambled Verse flow after the countdown', () => {
  it('after the countdown phones can submit, the host approves, End game closes phones, and the big screen never shows the verse', async () => {
    await db.set(p('display/screen'), { mode: 'verse' });
    const host = wrap(<VerseHostPage db={db} eventId={EVENT} />, '/host/verse');
    const big = wrap(<ScreenPage db={db} eventId={EVENT} />, '/screen');
    const phone = wrap(<VersePanel db={db} eventId={EVENT} team={TEAM_1} />);
    const text = (c: HTMLElement) => (c.textContent ?? '').replace(/\s+/g, ' ');

    fireEvent.click(await within(host.container).findByRole('button', { name: 'Start game' }));
    await waitFor(() => expect(text(big.container)).toContain('Get ready'));
    // During the countdown the phone cannot submit.
    expect(within(phone.container).queryByRole('button', { name: 'Submit' })).toBeNull();

    await act(async () => {
      await db.update(p('games/verse/status'), { countdownEndsAt: Date.now() - 100 });
    });
    await waitFor(() => expect(within(phone.container).getByRole('button', { name: 'Submit' })).toBeInTheDocument());
    await waitFor(() => expect(within(host.container).getByTestId('verse-game-status')).toHaveTextContent('Open'));

    const user = userEvent.setup();
    const boxes = within(phone.container).queryAllByRole('textbox');
    if (boxes.length === 1) await user.type(boxes[0], 'fake words for a test verse');
    else for (const [i, w] of ['fake', 'words', 'for', 'a', 'test', 'verse'].entries()) if (boxes[i]) await user.type(boxes[i], w);
    await user.click(within(phone.container).getByRole('button', { name: 'Submit' }));
    await waitFor(async () => {
      const subs = listSubmissions(await db.get(verseSubmissionsPath(EVENT)));
      expect(subs).toHaveLength(1);
    });
    const approve = await within(host.container).findByRole('button', { name: /approve/i });
    await user.click(approve);
    await waitFor(async () => {
      const entries = Object.values(await log()).filter((e) => e.teamId === 't1' && !e.undone && !e.undoOf);
      expect(entries.length).toBe(1);
      expect(entries[0].points).toBeGreaterThan(0);
    });

    // End game closes submissions.
    await user.click(within(host.container).getByTestId('verse-main-button'));
    await waitFor(() => expect(within(host.container).getByTestId('verse-game-status')).toHaveTextContent('Closed'));
    await waitFor(() => expect(within(phone.container).queryByRole('button', { name: 'Submit' })).toBeNull());
    expect(text(big.container)).not.toContain('fake words for a test verse');
    expect(text(big.container)).not.toContain('Fake 1:1');
    
    
  });
});

const flat = (c: HTMLElement) => (c.textContent ?? '').replace(/\s+/g, ' ');

async function scoreCount(): Promise<number> {
  return Object.values(await log()).filter((e) => !e.undone && !e.undoOf).length;
}

describe('T48 must keep working: refresh in each step (Emoji and Family Feud)', () => {
  it('refresh (unmount and remount) of the host page, /screen and the leader phone in each Emoji step lands in the same step, leaks nothing, and writes no double points', async () => {
    await db.set(p('display/screen'), 'automatic');
    const emojiText = 'A traveler builds a wooden boat';
    const steps: { name: string; go: () => Promise<unknown>; hostPhase: string; phone: (c: HTMLElement) => void; big: (c: HTMLElement) => void }[] = [
      {
        name: 'countdown',
        go: () => emojiGame.startGame(db, EVENT),
        hostPhase: 'countdown',
        phone: (c) => {
          expect(within(c).getByTestId('emoji-panel')).toHaveAttribute('data-phase', 'countdown');
          expect(flat(c)).not.toContain(emojiText);
          expect(within(c).queryByRole('button', { name: /^A/ })).toBeNull();
        },
        big: (c) => expect(flat(c)).toContain('Get ready'),
      },
      {
        name: 'shown',
        go: () => db.update(p('games/emoji'), { countdownEndsAt: Date.now() - 100 }),
        hostPhase: 'shown',
        phone: (c) => {
          expect(within(c).getByTestId('emoji-panel-look')).toHaveTextContent('Look at the big screen');
          expect(flat(c)).not.toContain(emojiText);
          expect(within(c).queryByTestId('emoji-panel-emojis')).toBeNull();
        },
        big: (c) => expect(flat(c)).toContain(emojiText),
      },
      {
        name: 'open',
        go: () => emojiGame.startAnswers(db, EVENT),
        hostPhase: 'open',
        phone: (c) => {
          expect(within(c).getByTestId('emoji-panel')).toHaveAttribute('data-phase', 'open');
          expect(flat(c)).not.toContain('Correct');
        },
        big: (c) => expect(c.querySelector('[data-testid="big-timer"]')).not.toBeNull(),
      },
      {
        name: 'locked',
        go: async () => {
          expect(await emojiGame.submitAnswer(db, EVENT, 'eq1', 't1', 'A')).toBe('saved');
          await emojiGame.endTimeEarly(db, EVENT);
        },
        hostPhase: 'locked',
        phone: (c) => {
          expect(within(c).getByTestId('emoji-panel-locked')).toHaveTextContent('Answers locked. Watch the big screen.');
          expect(within(c).queryByTestId('emoji-panel-result')).toBeNull();
        },
        big: (c) => {
          expect(flat(c)).toContain("Time's up");
          expect(flat(c)).not.toContain('Answer: A.');
        },
      },
      {
        name: 'revealed',
        go: () => emojiGame.revealQuestion(db, EVENT),
        hostPhase: 'revealed',
        phone: (c) => expect(within(c).getByTestId('emoji-panel-result')).toBeInTheDocument(),
        big: (c) => expect(flat(c)).toContain('Answer: A.'),
      },
    ];
    for (const s of steps) {
      await act(async () => {
        await s.go();
      });
      const scoresBefore = await scoreCount();
      if (s.name === 'revealed') expect(scoresBefore).toBe(1);
      else expect(scoresBefore).toBe(0);
      for (let round = 0; round < 2; round++) {
        const host = wrap(<EmojiHostPage db={db} eventId={EVENT} />, '/host/emoji');
        await waitFor(() => expect(within(host.container).getByTestId('emoji-status'), s.name).toHaveTextContent(s.hostPhase));
        if (s.hostPhase === 'open' || s.hostPhase === 'countdown' || s.hostPhase === 'shown') {
          expect(within(host.container).queryByRole('button', { name: /Reveal/ }), s.name).toBeNull();
        }
        host.unmount();
        const big = wrap(<ScreenPage db={db} eventId={EVENT} />, '/screen');
        await waitFor(() => s.big(big.container));
        big.unmount();
        const phone = wrap(<EmojiPanel db={db} eventId={EVENT} team={TEAM_1} />);
        await waitFor(() => s.phone(phone.container));
        phone.unmount();
      }
      expect(await scoreCount(), s.name).toBe(scoresBefore);
    }
    // Reveal again after the refreshes: still one entry.
    await emojiGame.revealQuestion(db, EVENT);
    expect(await scoreCount()).toBe(1);
  });

  it('refresh (unmount and remount) of the host page, /screen and the leader phone in each Family Feud step lands in the same step, leaks nothing, and writes no double points', async () => {
    const q = 'Name a fake thing on the table';
    const steps: { name: string; go: () => Promise<unknown>; hostPhase: string; phonePhase: string; phone: (c: HTMLElement) => void; big: (c: HTMLElement) => void }[] = [
      {
        name: 'countdown',
        go: () => feudGame.startGame(db, EVENT),
        hostPhase: 'countdown',
        phonePhase: 'countdown',
        phone: (c) => {
          expect(flat(c)).not.toContain(q);
          expect(within(c).queryAllByRole('textbox')).toHaveLength(0);
        },
        big: (c) => expect(flat(c)).toContain('Get ready'),
      },
      {
        name: 'shown',
        go: () => db.update(p('games/family-feud'), { countdownEndsAt: Date.now() - 100 }),
        hostPhase: 'shown',
        phonePhase: 'shown',
        phone: (c) => {
          expect(flat(c)).toContain('Look at the big screen');
          expect(flat(c)).not.toContain(q);
          expect(within(c).queryAllByRole('textbox')).toHaveLength(0);
        },
        big: (c) => expect(flat(c)).toContain(q),
      },
      {
        name: 'open',
        go: async () => {
          await feudGame.startAnswers(db, EVENT);
          await db.set(p('submissions/family-feud/fq1/t1'), { boxes: ['Fake bread', 'Fake nuts', '', ''], updatedAt: db.now() });
        },
        hostPhase: 'open',
        phonePhase: 'open',
        phone: (c) => {
          expect(within(c).getAllByRole('textbox')[0]).toHaveValue('Fake bread');
          expect(within(c).queryByTestId('feud-total')).toBeNull();
        },
        big: (c) => expect(flat(c)).not.toContain('Fake bread'),
      },
      {
        name: 'locked',
        go: () => feudGame.endTimeEarly(db, EVENT),
        hostPhase: 'locked',
        phonePhase: 'locked',
        phone: (c) => {
          expect(flat(c)).toContain('Answers locked. Watch the big screen.');
          expect(within(c).queryByTestId('feud-total')).toBeNull();
        },
        big: (c) => {
          expect(flat(c)).toContain("Time's up");
          expect(flat(c)).not.toContain('Fake bread');
        },
      },
      {
        name: 'partly revealed',
        go: () => feudGame.revealAnswer(db, EVENT, 3),
        hostPhase: 'locked',
        phonePhase: 'locked',
        phone: (c) => expect(within(c).queryByTestId('feud-total')).toBeNull(),
        big: (c) => {
          expect(flat(c)).toContain('Fake nuts');
          expect(flat(c)).not.toContain('Fake bread');
        },
      },
      {
        name: 'revealed',
        go: () => feudGame.revealAllRemaining(db, EVENT),
        hostPhase: 'revealed',
        phonePhase: 'revealed',
        phone: (c) => expect(within(c).getByTestId('feud-total')).toBeInTheDocument(),
        big: (c) => expect(flat(c)).toContain('Fake bread'),
      },
    ];
    for (const s of steps) {
      await act(async () => {
        await s.go();
      });
      const scoresBefore = activeFeud(await log()).length;
      if (s.name === 'revealed') expect(scoresBefore).toBe(2);
      else expect(scoresBefore, s.name).toBe(0);
      for (let round = 0; round < 2; round++) {
        const host = wrap(<FamilyFeudHostPage db={db} eventId={EVENT} />, '/host/family-feud');
        await waitFor(() => expect(within(host.container).getByTestId('feud-status'), s.name).toHaveTextContent(s.hostPhase));
        host.unmount();
        const big = wrap(<ScreenPage db={db} eventId={EVENT} />, '/screen');
        await waitFor(() => s.big(big.container));
        big.unmount();
        const phone = wrap(<FamilyFeudPanel db={db} eventId={EVENT} team={TEAM_1} />);
        await waitFor(() => expect(within(phone.container).getByTestId('feud-panel'), s.name).toHaveAttribute('data-phase', s.phonePhase));
        await waitFor(() => s.phone(phone.container));
        phone.unmount();
      }
      expect(activeFeud(await log()).length, s.name).toBe(scoresBefore);
    }
    expect((await log())['feud-fq1-t1']?.points).toBe(10 + 8);
  });
});

describe('T48 must keep working: a phone that joins or reconnects in each step', () => {
  it('an Emoji phone that joins or reconnects in each step shows that step, with no question before Start answers and no result before the reveal', async () => {
    const emojiText = 'A traveler builds a wooden boat';
    const check = async (phase: string, fn: (c: HTMLElement) => void) => {
      const phone = wrap(<EmojiPanel db={db} eventId={EVENT} team={TEAM_2} />);
      await waitFor(() => expect(within(phone.container).getByTestId('emoji-panel')).toHaveAttribute('data-phase', phase));
      fn(phone.container);
      phone.unmount();
    };
    await emojiGame.startGame(db, EVENT);
    await check('countdown', (c) => expect(flat(c)).not.toContain(emojiText));
    await db.update(p('games/emoji'), { countdownEndsAt: Date.now() - 100 });
    await check('shown', (c) => {
      expect(within(c).getByTestId('emoji-panel-look')).toBeInTheDocument();
      expect(within(c).queryByTestId('emoji-panel-emojis')).toBeNull();
    });
    await emojiGame.startAnswers(db, EVENT);
    await check('open', (c) => expect(within(c).getByTestId('emoji-panel-emojis')).toBeInTheDocument());
    await emojiGame.submitAnswer(db, EVENT, 'eq1', 't1', 'A');
    await emojiGame.endTimeEarly(db, EVENT);
    await check('locked', (c) => {
      expect(within(c).getByTestId('emoji-panel-locked')).toBeInTheDocument();
      expect(within(c).queryByTestId('emoji-panel-result')).toBeNull();
    });
    // Team 2 joins late, after the lock: it cannot answer now.
    expect(await emojiGame.submitAnswer(db, EVENT, 'eq1', 't2', 'A')).not.toBe('saved');
    await emojiGame.revealQuestion(db, EVENT);
    await check('revealed', (c) => expect(within(c).getByTestId('emoji-panel-result')).toBeInTheDocument());
    expect(await scoreCount()).toBe(1);
  });

  it('a Family Feud phone that joins or reconnects in each step shows that step, keeps its saved boxes, and sees no result before the last reveal', async () => {
    const q = 'Name a fake thing on the table';
    await db.set(p('submissions/family-feud/fq1/t1'), { boxes: ['Fake bread', 'Fake nuts', '', ''], updatedAt: db.now() });
    const check = async (phase: string, fn: (c: HTMLElement) => void | Promise<void>) => {
      const phone = wrap(<FamilyFeudPanel db={db} eventId={EVENT} team={TEAM_1} />);
      await waitFor(() => expect(within(phone.container).getByTestId('feud-panel')).toHaveAttribute('data-phase', phase));
      await fn(phone.container);
      phone.unmount();
    };
    await feudGame.startGame(db, EVENT);
    await check('countdown', (c) => expect(flat(c)).not.toContain(q));
    await db.update(p('games/family-feud'), { countdownEndsAt: Date.now() - 100 });
    await check('shown', (c) => {
      expect(flat(c)).toContain('Look at the big screen');
      expect(within(c).queryAllByRole('textbox')).toHaveLength(0);
    });
    // Boxes saved earlier in this question are not shown before Start answers, but come back when open.
    await feudGame.startAnswers(db, EVENT);
    await db.set(p('submissions/family-feud/fq1/t1'), { boxes: ['Fake bread', 'Fake nuts', '', ''], updatedAt: db.now() });
    await check('open', async (c) => {
      await waitFor(() => expect(within(c).getAllByRole('textbox')[0]).toHaveValue('Fake bread'));
      expect(within(c).getAllByRole('textbox')[1]).toHaveValue('Fake nuts');
    });
    await feudGame.endTimeEarly(db, EVENT);
    await check('locked', (c) => {
      expect(flat(c)).toContain('Answers locked. Watch the big screen.');
      expect(within(c).queryByTestId('feud-total')).toBeNull();
    });
    await feudGame.revealAnswer(db, EVENT, 3);
    await check('locked', (c) => expect(within(c).queryByTestId('feud-total')).toBeNull());
    expect(activeFeud(await log())).toHaveLength(0);
    await feudGame.revealAllRemaining(db, EVENT);
    await check('revealed', async (c) => {
      expect(await within(c).findByTestId('feud-total')).toHaveTextContent(/Team total:\s*18/);
    });
    expect(activeFeud(await log())).toHaveLength(2);
  });
});

describe('T48 must keep working: Family Feud answers typed offline', () => {
  it('answers typed offline are kept on the phone, survive the reconnect, are saved, and count at the reveal', async () => {
    await feudGame.startGame(db, EVENT, Date.now() - COUNTDOWN_MS - 100);
    await feudGame.startAnswers(db, EVENT);
    const phone = wrap(<FamilyFeudPanel db={db} eventId={EVENT} team={TEAM_1} />);
    await waitFor(() => expect(within(phone.container).getAllByRole('textbox')).toHaveLength(4));
    phone.unmount();

    // Typed while offline: kept on the phone only, never reached the database.
    const key = 'spot-games:feud:' + EVENT + ':fq1:t1';
    window.localStorage.setItem(key, JSON.stringify({ boxes: ['Fake bread', 'Fake honey', '', ''], at: db.now() + 5 }));
    expect(await db.get(p('submissions/family-feud/fq1/t1'))).toBeNull();

    // Reconnect: the panel mounts again and restores the offline text, then saves it.
    const again = wrap(<FamilyFeudPanel db={db} eventId={EVENT} team={TEAM_1} />);
    await waitFor(() => expect(within(again.container).getAllByRole('textbox')[0]).toHaveValue('Fake bread'));
    expect(within(again.container).getAllByRole('textbox')[1]).toHaveValue('Fake honey');
    await waitFor(async () => {
      const sub = await db.get<FeudSubmission>(p('submissions/family-feud/fq1/t1'));
      expect(sub?.boxes?.slice(0, 2)).toEqual(['Fake bread', 'Fake honey']);
    }, { timeout: 8000 });

    await feudGame.endTimeEarly(db, EVENT);
    await feudGame.revealAnswer(db, EVENT, 1);
    expect(activeFeud(await log())).toHaveLength(0);
    await feudGame.revealAllRemaining(db, EVENT);
    await waitFor(() => expect(within(again.container).getByTestId('feud-total')).toHaveTextContent(/Team total:\s*17/));
    expect((await log())['feud-fq1-t1']?.points).toBe(17);
  }, 15000);
});
