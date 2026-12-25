import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import { hashPin, markUnlocked } from '../auth/pin';
import type { ScoreEntry } from '../../lib/domain/types';
import { FAKE_EMOJI_QUESTIONS, phaseOf } from './emojiData';
import { lockQuestion, nextQuestion, openQuestion, revealQuestion, selectQuestion, submitAnswer } from './emojiGame';
import { setGameOpen } from '../host/hostData';
import EmojiHostPage from './index';
import HostPage from '../host';

const EVENT = 'emoji-close-test';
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

async function entriesFor(teamId: string): Promise<ScoreEntry[]> {
  const log = (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
  return Object.values(log).filter((e) => e.teamId === teamId && !e.undone);
}

async function status(): Promise<string> {
  return phaseOf((await db.get<{ status: unknown }>(base + '/games/emoji'))?.status);
}

/** What "Close game" on /host does: writes only games/emoji/status = 'closed'. */
async function closeFromHostPage() {
  await setGameOpen(db, EVENT, 'emoji', false);
  expect(await status()).toBe('closed');
}

async function unlock() {
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

beforeEach(setup);

describe('#56 closing an emoji question early', () => {
  it('answer in time, close from /host data, then reveal: the team is scored', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000); // easy, answer A
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 2000)).toBe('saved');
    await closeFromHostPage();
    const r = await revealQuestion(db, EVENT, 30000);
    expect(r.ok).toBe(true);
    expect(r.scoredTeamIds).toEqual([teamIds[0]]);
    expect(await entriesFor(teamIds[0])).toHaveLength(1);
    expect(await db.get(base + '/games/emoji/revealed/fake-1')).toBe(true);
    // Revealing twice never scores twice.
    await revealQuestion(db, EVENT, 31000);
    await closeFromHostPage();
    const again = await revealQuestion(db, EVENT, 32000);
    expect(again.ok).toBe(false);
    expect(await entriesFor(teamIds[0])).toHaveLength(1);
  });

  it('the same with a locked question', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000);
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 2000)).toBe('saved');
    await lockQuestion(db, EVENT);
    expect(await status()).toBe('locked');
    await closeFromHostPage();
    const r = await revealQuestion(db, EVENT, 30000);
    expect(r.scoredTeamIds).toEqual([teamIds[0]]);
    expect(await entriesFor(teamIds[0])).toHaveLength(1);
  });

  it('answer, close, reopen, a second team answers, reveal: both teams are scored', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000);
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 2000)).toBe('saved');
    await closeFromHostPage();
    await openQuestion(db, EVENT, undefined, 60000);
    const state = await db.get<{ opensAt: number; endsAt: number; status: unknown }>(base + '/games/emoji');
    expect(state?.opensAt).toBe(1000);
    expect(state?.endsAt).toBe(80000);
    expect(phaseOf(state?.status)).toBe('open');
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[1], 'A', () => 61000)).toBe('saved');
    const r = await revealQuestion(db, EVENT, 90000);
    expect(r.scoredTeamIds.sort()).toEqual([teamIds[0], teamIds[1]].sort());
    expect(await entriesFor(teamIds[0])).toHaveLength(1);
    expect(await entriesFor(teamIds[1])).toHaveLength(1);
  });

  it('Next and choosing another question are blocked while unrevealed answers exist', async () => {
    await openQuestion(db, EVENT, 'fake-1', 1000);
    expect(await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 2000)).toBe('saved');
    await closeFromHostPage();
    const n = await nextQuestion(db, EVENT);
    expect(n.ok).toBe(false);
    expect(n.message).toBe('Reveal this question first');
    const s = await selectQuestion(db, EVENT, 'fake-2');
    expect(s.ok).toBe(false);
    expect(s.message).toBe('Reveal this question first');
    expect((await db.get<{ currentQuestionId: string }>(base + '/games/emoji'))?.currentQuestionId).toBe('fake-1');

    await revealQuestion(db, EVENT, 30000);
    expect(await entriesFor(teamIds[0])).toHaveLength(1);
    expect((await nextQuestion(db, EVENT)).ok).toBe(true);
    expect((await db.get<{ currentQuestionId: string }>(base + '/games/emoji'))?.currentQuestionId).toBe('fake-2');
  });

  it('the emoji host page keeps Reveal available after an early close and blocks Next', async () => {
    const user = userEvent.setup();
    await unlock();
    await openQuestion(db, EVENT, 'fake-1', 1000);
    await submitAnswer(db, EVENT, 'fake-1', teamIds[0], 'A', () => 2000);
    await closeFromHostPage();
    render(
      <MemoryRouter initialEntries={['/host/emoji']}>
        <EmojiHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Emoji puzzles' });
    expect(await screen.findByTestId('emoji-reveal-first')).toHaveTextContent('Reveal this question first');
    expect(screen.queryByRole('button', { name: 'Next question' })).toBeNull();
    const reveal = screen.getByRole('button', { name: 'Reveal answer' });
    expect(reveal).toBeEnabled();
    await user.click(reveal);
    await screen.findByText(/Revealed\. 1 team/);
    // The question is open, so Game 1 has started: the host page also finishes closing
    // early arrival, which may add the team's early arrival entry next to its emoji points.
    const entries = await entriesFor(teamIds[0]);
    expect(entries.filter((e) => e.activityId !== 'early-arrival')).toHaveLength(1);
    expect(entries.filter((e) => e.activityId === 'early-arrival').length).toBeLessThanOrEqual(1);
  });

  it('the host page has no Close button for emoji while it is open or locked', async () => {
    await unlock();
    await openQuestion(db, EVENT, 'fake-1', 1000);
    const view = render(
      <MemoryRouter initialEntries={['/host']}>
        <HostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await screen.findByTestId('host-page');
    const row = () => screen.getByTestId('host-game-emoji');
    await screen.findByTestId('host-game-reveal-first-emoji');
    expect(within(row()).queryByRole('button', { name: 'Close game' })).toBeNull();
    expect(within(row()).getByTestId('host-game-reveal-first-emoji')).toHaveTextContent('Reveal the question first');
    expect(within(row()).getByRole('link', { name: '/host/emoji' })).toHaveAttribute('href', '/host/emoji');

    await lockQuestion(db, EVENT);
    await screen.findByText('Open (locked)');
    expect(within(row()).queryByRole('button', { name: 'Close game' })).toBeNull();

    await revealQuestion(db, EVENT, 30000);
    await screen.findByText('Open (revealed)');
    expect(within(row()).getByRole('button', { name: 'Close game' })).toBeInTheDocument();
    view.unmount();
  });

  it('the host page has no Close button for Family Feud while it is open or locked', async () => {
    await unlock();
    await db.set(base + '/games/family-feud/status', 'open');
    render(
      <MemoryRouter initialEntries={['/host']}>
        <HostPage db={db} eventId={EVENT} gameFolders={new Set(['emoji-host', 'verse-host', 'family-feud-host'])} />
      </MemoryRouter>,
    );
    await screen.findByTestId('host-page');
    const feud = screen.getByTestId('host-game-family-feud');
    await within(feud).findByTestId('host-game-reveal-first-family-feud');
    expect(within(feud).queryByRole('button', { name: 'Close game' })).toBeNull();
    await db.set(base + '/games/family-feud/status', { status: 'locked', state: 'open' });
    await within(feud).findByText('Open (locked)');
    expect(within(feud).queryByRole('button', { name: 'Close game' })).toBeNull();
    await db.set(base + '/games/family-feud/status', { status: 'revealed', state: 'open' });
    expect(await within(feud).findByRole('button', { name: 'Close game' })).toBeInTheDocument();
  });
});
