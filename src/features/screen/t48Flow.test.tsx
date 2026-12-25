import { describe, it, expect, beforeEach } from 'vitest';
import { render, within, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import { eventPath } from '../../lib/db/event';
import { hashPin, markUnlocked } from '../auth/pin';
import EmojiHostPage from '../emoji-host';
import EmojiPanel from '../emoji-panel';
import FamilyFeudHostPage from '../family-feud-host';
import FamilyFeudPanel from '../family-feud-panel';
import VerseHostPage from '../verse-host';
import VersePanel from '../verse-panel';
import ScreenPage from './index';
import * as emojiGame from '../emoji-host/emojiGame';
import * as feudGame from '../family-feud-host/feudGame';
import { HOST_PROJECTOR_WARNING, COUNTDOWN_MS, phaseOf as emojiPhaseOf, type EmojiQuestion, type EmojiGameState } from '../emoji-host/emojiData';
import { phaseOf as feudPhaseOf, type FeudBoardEntry, type FeudContentQuestion, type FeudGameState, type FeudSubmission } from '../family-feud-host/feudData';
import type { ScoreEntry, Team } from '../../lib/domain/types';

const EVENT = 't48-test';

const TEAM_1: Team & { id: string } = { id: 't1', name: 'Red', number: 1, color: 'red', code: 'RED1', leaderGuestId: 'g1', createdAt: 1 };
const TEAM_2: Team & { id: string } = { id: 't2', name: 'Blue', number: 2, color: 'blue', code: 'BLU1', leaderGuestId: 'g2', createdAt: 2 };

const EMOJI_QS: Record<string, EmojiQuestion> = {
  eq1: {
    id: 'eq1',
    level: 'easy',
    emojis: '🚢🐾🌧️🌈🕊️⛰️',
    options: { A: 'Noah builds an ark', B: 'Jonah sails away', C: 'Moses parts water', D: 'Paul on a ship' },
    answer: 'A',
    reference: 'Genesis 6:14',
    selected: true,
  },
  eq2: {
    id: 'eq2',
    level: 'medium',
    emojis: '🪨🎯🛡️⚔️',
    options: { A: 'Samson', B: 'David and Goliath', C: 'Gideon', D: 'Joshua' },
    answer: 'B',
    reference: '1 Samuel 17',
    selected: true,
  },
};

const FEUD_QS: Record<string, FeudContentQuestion> = {
  fq1: {
    id: 'fq1', order: 1, ready: true, multiplier: 1, wordList: null, offBoard: [],
    text: 'Name a book in the Old Testament',
    answers: [
      { text: 'Genesis', aliases: ['gen'] },
      { text: 'Exodus', aliases: [] },
      { text: 'Psalms', aliases: ['psalm'] },
      { text: 'Proverbs', aliases: [] },
    ],
  },
  fq2: {
    id: 'fq2', order: 2, ready: true, multiplier: 1, wordList: null, offBoard: [],
    text: 'Name a disciple',
    answers: [
      { text: 'Peter', aliases: [] },
      { text: 'John', aliases: [] },
    ],
  },
};

function wrap(ui: React.ReactNode, initialEntry = '/') {
  return render(<MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>);
}

describe('T48 host step-by-step flow', () => {
  let db: MemoryDb;

  beforeEach(async () => {
    sessionStorage.clear();
    db = createMemoryDb();
    await seedDemoEvent(db, { teams: 0, eventId: EVENT });
    await setSimplePoints(db, EVENT);
    const hash = await hashPin('2468');
    await db.update(eventPath('settings', EVENT), { staffPinHash: hash });
    markUnlocked(hash);
    await db.set(eventPath('teams', EVENT), { t1: TEAM_1, t2: TEAM_2 });
    await db.set(eventPath('content/emoji', EVENT), EMOJI_QS);
    await db.set(eventPath('content/feud', EVENT), FEUD_QS);
    await db.set(eventPath('content/verse', EVENT), {
      reference: 'Test 1:1',
      text: 'be kind to one another',
    });
    // Default scoring: emoji easy = 1, feud rank points = [10, 9, 8, 7, ...]
  });

  it('Emoji full step 1-6 flow: countdown -> shown (phone hidden) -> open -> locked (no early reveal) -> revealed -> next (no countdown) -> end game', async () => {
    await db.set(eventPath('screen/mode', EVENT), 'emoji');
    const host = wrap(<EmojiHostPage db={db} eventId={EVENT} />);
    const big = wrap(<ScreenPage db={db} eventId={EVENT} />, '/screen');
    const phone = wrap(<EmojiPanel db={db} eventId={EVENT} team={TEAM_1} />);

    // Host page shows projector warning
    await waitFor(() => {
      expect(within(host.container).getByText(HOST_PROJECTOR_WARNING)).toBeInTheDocument();
    });

    // Step 1: Start game -> 5-second countdown
    fireEvent.click(within(host.container).getByRole('button', { name: 'Start game' }));
    await waitFor(async () => {
      const st = await db.get<EmojiGameState>(eventPath('games/emoji', EVENT));
      expect(emojiPhaseOf(st?.status)).toBe('countdown');
      expect(st?.question).toBeUndefined(); // phone cannot read question or choices before Step 3!
    });
    await waitFor(() => {
      expect(within(big.container).getByText(/Emoji.*Puzzles/i)).toBeInTheDocument();
      expect(within(big.container).getByText('Get ready')).toBeInTheDocument();
      expect(within(phone.container).getByText('Emoji Puzzles is starting. Get ready!')).toBeInTheDocument();
    });
    expect(within(phone.container).queryByText(/Noah builds an ark/)).toBeNull();

    // Step 2: countdown ends -> 'shown' on big screen only, phone says "Look at the big screen"
    await db.update(eventPath('games/emoji', EVENT), { countdownEndsAt: Date.now() - 100 });
    await waitFor(() => {
      expect(within(big.container).getByText(/Question 1 of 2/)).toBeInTheDocument();
      expect(within(big.container).getByText(/Noah builds an ark/)).toBeInTheDocument();
      expect(within(phone.container).getByText('Look at the big screen')).toBeInTheDocument();
    });
    expect(within(phone.container).queryByText(/Noah builds an ark/)).toBeNull();
    // No reveal button yet!
    expect(within(host.container).queryByRole('button', { name: /Reveal/ })).toBeNull();

    // Wait past the 700ms double-tap guard before pressing Start answers
    await new Promise((r) => setTimeout(r, 750));
    // Step 3: Start answers -> phones unlock, timer runs, still NO reveal button
    await waitFor(() => expect(within(host.container).getByRole('button', { name: 'Start answers' })).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(within(host.container).getByRole('button', { name: 'Start answers' }));
    await waitFor(() => {
      expect(within(phone.container).getByRole('button', { name: /Noah builds an ark/ })).toBeInTheDocument();
    });
    expect(within(host.container).queryByRole('button', { name: /Reveal/ })).toBeNull();
    // Public question does not leak the correct answer before reveal
    const openState = await db.get<EmojiGameState>(eventPath('games/emoji', EVENT));
    expect(openState?.question?.answer).toBeUndefined();
    expect(openState?.question?.reference).toBeUndefined();

    // Both teams answer -> host highlights "All teams answered"
    await emojiGame.submitAnswer(db, EVENT, 'eq1', 't1', 'A');
    await emojiGame.submitAnswer(db, EVENT, 'eq1', 't2', 'B');
    await waitFor(() => {
      expect(within(host.container).getByText(/All teams submitted/)).toBeInTheDocument();
    });

    await new Promise((r) => setTimeout(r, 750));
    // Step 4: End time early -> phones locked, reveal button now appears
    await waitFor(() => expect(within(host.container).getByRole('button', { name: /End time early/ })).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(within(host.container).getByRole('button', { name: /End time early/ }));
    await waitFor(() => {
      expect(within(phone.container).getByText('Answers locked. Watch the big screen.')).toBeInTheDocument();
      expect(within(host.container).getByRole('button', { name: 'Reveal answer' })).toBeInTheDocument();
    });
    // Still no points written before reveal
    expect(await db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', EVENT))).toBeNull();

    await new Promise((r) => setTimeout(r, 750));
    // Step 5: Reveal answer -> points written once, phone shows result
    await waitFor(() => expect(within(host.container).getByRole('button', { name: 'Reveal answer' })).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(within(host.container).getByRole('button', { name: 'Reveal answer' }));
    await waitFor(() => {
      expect(within(phone.container).getByText(/Correct/)).toBeInTheDocument();
    });
    const log1 = Object.values((await db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', EVENT))) ?? {});
    expect(log1).toHaveLength(1);
    expect(log1[0]?.teamId).toBe('t1');
    expect(log1[0]?.points).toBeGreaterThan(0);

    await new Promise((r) => setTimeout(r, 750));
    // Step 6: Next question -> goes directly to Step 2 ('shown') with NO countdown!
    await waitFor(() => expect(within(host.container).getByRole('button', { name: 'Next question' })).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(within(host.container).getByRole('button', { name: 'Next question' }));
    await waitFor(async () => {
      const st = await db.get<EmojiGameState>(eventPath('games/emoji', EVENT));
      expect(emojiPhaseOf(st?.status)).toBe('shown');
      expect(st?.currentQuestionId).toBe('eq2');
      expect(st?.question).toBeUndefined();
    });
    await waitFor(() => {
      expect(within(phone.container).getByText('Look at the big screen')).toBeInTheDocument();
    });

    // Finish Q2 and End game
    await emojiGame.startAnswers(db, EVENT);
    await emojiGame.endTimeEarly(db, EVENT);
    await emojiGame.revealQuestion(db, EVENT);
    await waitFor(() => {
      expect(within(host.container).getByRole('button', { name: 'End game' })).toBeInTheDocument();
    });
    await new Promise((r) => setTimeout(r, 750));
    await waitFor(() => expect(within(host.container).getByRole('button', { name: 'End game' })).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(within(host.container).getByRole('button', { name: 'End game' }));
    await waitFor(async () => {
      const st = await db.get<EmojiGameState>(eventPath('games/emoji', EVENT));
      expect(st?.status).toBe('closed');
    });
  });

  it('Family Feud full flow: countdown -> shown (hidden) -> open -> locked -> mixed-order reveal with team counts & single-batch scoring -> next (no countdown)', async () => {
    await db.set(eventPath('screen/mode', EVENT), 'family-feud');
    const host = wrap(<FamilyFeudHostPage db={db} eventId={EVENT} />);
    const big = wrap(<ScreenPage db={db} eventId={EVENT} />, '/screen');
    const phone = wrap(<FamilyFeudPanel db={db} eventId={EVENT} team={TEAM_1} />);

    await waitFor(() => {
      expect(within(host.container).getByText(HOST_PROJECTOR_WARNING)).toBeInTheDocument();
    });

    // Step 1: Start game -> 5s countdown, no public question/boxCount/wordList
    fireEvent.click(within(host.container).getByRole('button', { name: 'Start game' }));
    await waitFor(async () => {
      const st = await db.get<FeudGameState>(eventPath('games/family-feud', EVENT));
      expect(emojiPhaseOf(st?.status)).toBe('countdown');
      expect(st?.questionText).toBeUndefined();
      expect(st?.boxCount).toBeUndefined();
    });
    await waitFor(() => {
      expect(within(phone.container).getByText('Family Feud is starting. Get ready!')).toBeInTheDocument();
    });

    // Step 2: Shown on big screen only, phone says "Look at the big screen"
    await db.update(eventPath('games/family-feud', EVENT), { countdownEndsAt: Date.now() - 100 });
    await waitFor(() => {
      expect(within(big.container).getByText(/Name a book in the Old Testament/)).toBeInTheDocument();
      expect(within(phone.container).getByText('Look at the big screen')).toBeInTheDocument();
    });
    expect(within(host.container).queryByRole('button', { name: /Reveal/ })).toBeNull();

    await new Promise((r) => setTimeout(r, 750));
    // Step 3: Start answers -> phones get 4 boxes, still NO reveal buttons
    await waitFor(() => expect(within(host.container).getByRole('button', { name: 'Start answers' })).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(within(host.container).getByRole('button', { name: 'Start answers' }));
    await waitFor(() => {
      expect(within(phone.container).getByLabelText('Answer 1')).toBeInTheDocument();
    });
    expect(within(host.container).queryByRole('button', { name: /Reveal/ })).toBeNull();

    // Two teams submit answers: t1 gets Genesis (#1) + Exodus (#2) + "Leviticus" (unmatched); t2 gets Genesis (#1) + Psalms (#3)
    await db.set(eventPath('submissions/family-feud/fq1/t1', EVENT), {
      boxes: ['Genesis', 'Exodus', 'Leviticus', ''],
      updatedAt: Date.now(),
    });
    await db.set(eventPath('submissions/family-feud/fq1/t2', EVENT), {
      boxes: ['Genesis', 'Psalms', '', ''],
      updatedAt: Date.now(),
    });

    await new Promise((r) => setTimeout(r, 750));
    // Step 4: End time early -> locked, NO results or scoreLog written yet!
    await waitFor(() => expect(within(host.container).getByRole('button', { name: /End time early/ })).toBeEnabled(), { timeout: 2000 });
    fireEvent.click(within(host.container).getByRole('button', { name: /End time early/ }));
    await waitFor(() => {
      expect(within(phone.container).getByText('Answers locked. Watch the big screen.')).toBeInTheDocument();
      expect(within(host.container).getAllByRole('button', { name: 'Reveal all the rest' }).length).toBeGreaterThan(0);
    });
    expect(await db.get(eventPath('scoreLog', EVENT))).toBeNull();
    expect((await db.get<FeudSubmission>(eventPath('submissions/family-feud/fq1/t1', EVENT)))?.result).toBeUndefined();

    // Step 5: Mixed-order reveal (#4 -> No team, #2 -> 1 team, #1 -> 2 teams)
    const r4 = await feudGame.revealAnswer(db, EVENT, 4);
    expect(r4.ok).toBe(true);
    const r2 = await feudGame.revealAnswer(db, EVENT, 2);
    expect(r2.ok).toBe(true);
    const r1 = await feudGame.revealAnswer(db, EVENT, 1);
    expect(r1.ok).toBe(true);

    // Still 1 answer unrevealed (#3): NO scoreLog or submission.result written yet!
    expect(await db.get(eventPath('scoreLog', EVENT))).toBeNull();
    expect((await db.get<FeudSubmission>(eventPath('submissions/family-feud/fq1/t1', EVENT)))?.result).toBeUndefined();
    // Big screen shows team counts for revealed answers
    await waitFor(() => {
      expect(within(big.container).getByText(/No team/)).toBeInTheDocument();
      expect(within(big.container).getByText(/1 team/)).toBeInTheDocument();
      expect(within(big.container).getByText(/2 teams/)).toBeInTheDocument();
    });

    // "Count as..." before final reveal updates aliases without writing points yet
    const ca = await feudGame.countAs(db, EVENT, 'fq1', 'Leviticus', 4);
    expect(ca.ok).toBe(true);
    expect(await db.get(eventPath('scoreLog', EVENT))).toBeNull();

    // Reveal last remaining answer -> writes scoreLog + all submission results once!
    const rLast = await feudGame.revealAllRemaining(db, EVENT);
    expect(rLast.ok).toBe(true);
    const log = await db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', EVENT));
    expect(log?.['feud-fq1-t1']?.points).toBe(10 + 9 + 7); // Genesis + Exodus + Leviticus->Proverbs
    expect(log?.['feud-fq1-t2']?.points).toBe(10 + 8); // Genesis + Psalms
    const sub1 = await db.get<FeudSubmission>(eventPath('submissions/family-feud/fq1/t1', EVENT));
    expect(sub1?.result?.total).toBe(26);
    await waitFor(() => {
      expect(within(phone.container).getByTestId('feud-total')).toHaveTextContent('Team total: 26 point(s)');
    });

    // Step 6: Next question -> Step 2 ('shown') with NO countdown
    const next = await feudGame.nextQuestion(db, EVENT);
    expect(next.ok).toBe(true);
    const st2 = await db.get<FeudGameState>(eventPath('games/family-feud', EVENT));
    expect(feudPhaseOf(st2?.status)).toBe('shown');
    expect(st2?.questionId).toBe('fq2');
  });

  it('Points are written once with two host pages racing AND after reload mid-reveal (Emoji & Family Feud)', async () => {
    // Emoji: two hosts race revealQuestion
    await emojiGame.startGame(db, EVENT, Date.now() - COUNTDOWN_MS - 100);
    await emojiGame.startAnswers(db, EVENT);
    await emojiGame.submitAnswer(db, EVENT, 'eq1', 't1', 'A');
    await emojiGame.endTimeEarly(db, EVENT);
    await Promise.all([
      emojiGame.revealQuestion(db, EVENT),
      emojiGame.revealQuestion(db, EVENT),
    ]);
    // Reload / repeat call
    await emojiGame.revealQuestion(db, EVENT);
    const eEntries = Object.values((await db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', EVENT))) ?? {}).filter((e) => e.teamId === 't1' && e.activityId.startsWith('emoji'));
    expect(eEntries).toHaveLength(1);
    expect(eEntries[0]?.points).toBeGreaterThan(0);

    // Family Feud: reveal 2 answers, "reload" (fresh call), then two hosts race final reveal
    await feudGame.startGame(db, EVENT, Date.now() - COUNTDOWN_MS - 100);
    await feudGame.startAnswers(db, EVENT);
    await db.set(eventPath('submissions/family-feud/fq1/t1', EVENT), {
      boxes: ['Genesis', 'Exodus', '', ''],
      updatedAt: Date.now(),
    });
    await feudGame.endTimeEarly(db, EVENT);
    await feudGame.revealAnswer(db, EVENT, 1);
    await feudGame.revealAnswer(db, EVENT, 2);
    // Simulate reload: state still has board with ranks 1 and 2, status 'locked'
    const mid = await db.get<FeudGameState & { board?: FeudBoardEntry[] }>(eventPath('games/family-feud', EVENT));
    expect(mid?.board?.map((b) => b.rank)).toEqual([1, 2]);
    // Two hosts race revealAllRemaining
    await Promise.all([
      feudGame.revealAllRemaining(db, EVENT),
      feudGame.revealAllRemaining(db, EVENT),
    ]);
    const fLog = await db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', EVENT));
    expect(Object.keys(fLog ?? {}).filter((k) => k.startsWith('feud-fq1-')).sort()).toEqual(['feud-fq1-t1', 'feud-fq1-t2']);
    expect(fLog?.['feud-fq1-t1']?.points).toBe(19);
  });

  it('Scrambled Verse: 5s countdown, big screen never shows the verse, phones open at 0', async () => {
    await db.set(eventPath('screen/mode', EVENT), 'verse');
    const host = wrap(<VerseHostPage db={db} eventId={EVENT} />);
    const big = wrap(<ScreenPage db={db} eventId={EVENT} />, '/screen');
    const phone = wrap(<VersePanel db={db} eventId={EVENT} team={TEAM_1} />);

    await waitFor(() => {
      expect(within(host.container).getByText(HOST_PROJECTOR_WARNING)).toBeInTheDocument();
    });

    fireEvent.click(within(host.container).getByRole('button', { name: 'Start game' }));
    await waitFor(() => {
      expect(within(big.container).getByText('Scrambled verse')).toBeInTheDocument();
      expect(within(big.container).getByText('Get ready')).toBeInTheDocument();
      expect(within(phone.container).getByText('Scrambled verse is starting. Get ready!')).toBeInTheDocument();
    });
    // Big screen never shows the verse text or reference
    expect(within(big.container).queryByText(/be kind to one another/)).toBeNull();
    expect(within(big.container).queryByText(/Test 1:1/)).toBeNull();

    // Countdown finishes -> phones open automatically without another host press
    await db.update(eventPath('games/verse/status', EVENT), { countdownEndsAt: Date.now() - 100 });
    await waitFor(() => {
      expect(within(big.container).getByText("Submit on your leader's phone")).toBeInTheDocument();
      expect(within(phone.container).getByRole('button', { name: 'Submit' })).toBeInTheDocument();
    });
    expect(within(big.container).queryByText(/be kind to one another/)).toBeNull();
  });

  it('Must keep working: Close game from /host before reveal preserves answers and Reveal still works', async () => {
    await emojiGame.startGame(db, EVENT, Date.now() - COUNTDOWN_MS - 100);
    await emojiGame.startAnswers(db, EVENT);
    await emojiGame.submitAnswer(db, EVENT, 'eq1', 't1', 'A');
    // Host closes game from /host while open
    await db.update(eventPath('games/emoji', EVENT), { status: 'closed', closedEarly: true, endsAt: null });
    const rev = await emojiGame.revealQuestion(db, EVENT);
    expect(rev.ok).toBe(true);
    const entries = Object.values((await db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', EVENT))) ?? {});
    expect(entries).toHaveLength(1);
    expect(entries[0]?.teamId).toBe('t1');
    expect(entries[0]?.points).toBeGreaterThan(0);
  });
});
