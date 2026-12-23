import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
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
    expect(text(view.container)).toContain('of 2 teams answered');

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
