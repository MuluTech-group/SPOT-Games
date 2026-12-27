import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent, DEFAULT_TEAM_COLORS } from '../../lib/domain/seed';
import { addGuest, createTeam, earlyArrivalIsClosed } from '../../lib/domain/teams';
import { startGame } from '../emoji-host/emojiGame';
import { FAKE_EMOJI_QUESTIONS } from '../emoji-host/emojiData';
import { hashPin, markUnlocked } from '../auth/pin';
import type { Team } from '../../lib/domain/types';
import TeamPage from '../team-page';
import rules from '../../../database.rules.json';
import { createBackup, restoreBackup } from './backup';
import { ARCHIVE_KEYS, KEPT_KEYS, startFresh } from './eventToolsData';
import EventToolsPage from './index';

const EVENT = 'event-tools-test';
const base = 'events/' + EVENT;

/** The text of every source file, to find the event paths the app uses. */
const sources = import.meta.glob<string>('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });

let db: Db;

async function unlock() {
  sessionStorage.clear();
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 6, eventId: EVENT });
  await db.set(base + '/games', { emoji: { status: 'closed' } });
  await db.set(base + '/presence', { 'team-01': 123 });
  await db.set(base + '/removedGuests', { 'guest-x': { fullName: 'Demo Removed' } });
  await db.set(base + '/removedTeams', { 'team-x': { name: 'Blue-9' } });
  await db.set(base + '/display', { boardHidden: true });
  await db.set(base + '/earlyArrival', { closedAt: 1, done: true });
  await db.set(base + '/content', { emoji: [{ id: 'fake-1' }] });
  await db.set(base + '/wordLists', { demo: { label: 'Demo', words: ['fake'] } });
  await unlock();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/settings/event']}>
      <EventToolsPage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
}

describe('start fresh', () => {
  it('archives everything listed, clears it, and keeps settings, PIN, questions and word lists', async () => {
    const before = (await db.get<Record<string, unknown>>(base)) as Record<string, unknown>;
    const r = await startFresh(db, EVENT, 5000);
    const archive = (await db.get<Record<string, unknown>>('events/' + r.archiveEventId)) as Record<string, unknown>;
    expect(r.archiveEventId).toBe(EVENT + '-archive-5000');
    for (const key of ARCHIVE_KEYS) {
      expect(archive[key]).toEqual(before[key]);
      expect(await db.get(base + '/' + key)).toBeNull();
    }
    const after = (await db.get<Record<string, unknown>>(base)) as Record<string, unknown>;
    expect(after.settings).toEqual(before.settings);
    expect((after.settings as { staffPinHash: string }).staffPinHash).not.toBe('');
    expect(after.content).toEqual(before.content);
    expect(after.wordLists).toEqual(before.wordLists);
    const index = await db.get<Record<string, { archiveEventId: string; counts: { teams: number } }>>(base + '/archives');
    expect(index?.['5000'].archiveEventId).toBe(r.archiveEventId);
    expect(index?.['5000'].counts.teams).toBe(6);
    expect(r.counts.guests).toBe(Object.keys(before.guests as object).length);
  });

  it('archives game answers (submissions) and clears them on start fresh', async () => {
    expect(ARCHIVE_KEYS).toContain('submissions');
    const submissions = {
      'family-feud': { 'fake-feud-1': { 'team-01': { boxes: ['Fake apple'], updatedAt: 1 } } },
    };
    await db.set(base + '/submissions', submissions);
    const r = await startFresh(db, EVENT, 9000);
    expect(await db.get('events/' + r.archiveEventId + '/submissions')).toEqual(submissions);
    expect(await db.get(base + '/submissions')).toBeNull();
  });

  it('archives the rounds of the bonus round, clears them, and keeps its questions', async () => {
    const rounds = { r1: { key: ['A', 'B'], points: { right: 3, wrong: 1 } } };
    const questions = [{ id: 'fake', question: 'Made up?', choices: { A: '1', B: '2', C: '3', D: '4' }, answer: 'A' }];
    await db.set(base + '/content/bonus', { questions, rounds });
    await db.set(base + '/games/bonus', { status: 'done', roundId: 'r1' });
    await db.set(base + '/submissions/bonus/r1/team-01/0', { choice: 'A', at: 1 });
    const r = await startFresh(db, EVENT, 9500);
    const archive = 'events/' + r.archiveEventId;
    expect(await db.get(base + '/content/bonus')).toEqual({ questions });
    expect(await db.get(base + '/games/bonus')).toBeNull();
    expect(await db.get(base + '/submissions/bonus')).toBeNull();
    expect(await db.get(archive + '/content/bonus/rounds')).toEqual(rounds);
    expect(await db.get(archive + '/games/bonus/roundId')).toBe('r1');
    expect(await db.get(archive + '/submissions/bonus')).not.toBeNull();
  });

  it('a failed write leaves the data unchanged', async () => {
    const before = await db.get(base);
    const failing: Db = {
      ...db,
      get: db.get.bind(db),
      set: db.set.bind(db),
      push: db.push.bind(db),
      subscribe: db.subscribe.bind(db),
      runTransaction: db.runTransaction.bind(db),
      subscribeConnection: db.subscribeConnection.bind(db),
      now: db.now.bind(db),
      update: async () => {
        throw new Error('offline');
      },
    };
    await expect(startFresh(failing, EVENT, 6000)).rejects.toThrow('offline');
    expect(await db.get(base)).toEqual(before);
    expect(await db.get('events/' + EVENT + '-archive-6000')).toBeNull();
  });

  it('after a reset, team numbers start again at 1', async () => {
    const blue = DEFAULT_TEAM_COLORS.find((c) => c.id === 'blue')!;
    await startFresh(db, EVENT, 7000);
    const created = await createTeam(db, blue, EVENT);
    expect(created.team.name).toBe('Blue-1');
  });

  it('leader links of old teams show Team not found after a reset', async () => {
    const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
    const code = Object.values(teams)[0].code;
    await startFresh(db, EVENT, 8000);
    render(
      <MemoryRouter initialEntries={['/t/' + code]}>
        <Routes>
          <Route path="/t/:code" element={<TeamPage db={db} eventId={EVENT} />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Team not found - ask check-in')).toBeInTheDocument();
  });
});

describe('event tools page', () => {
  it('keeps Start fresh disabled until RESET is typed', async () => {
    const user = userEvent.setup();
    renderPage();
    const button = await screen.findByTestId('start-fresh-button');
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText('Type RESET to confirm'), 'reset');
    expect(button).toBeDisabled();
    await user.clear(screen.getByLabelText('Type RESET to confirm'));
    await user.type(screen.getByLabelText('Type RESET to confirm'), 'RESET');
    expect(button).toBeEnabled();
    await user.click(button);
    await screen.findByText(/Started fresh/);
    await waitFor(async () => expect(await db.get(base + '/teams')).toBeNull());
    expect(await screen.findByRole('button', { name: 'Download JSON' })).toBeInTheDocument();
  });

  it('saves the event name', async () => {
    const user = userEvent.setup();
    renderPage();
    const input = await screen.findByRole('textbox', { name: 'Event name' });
    await user.clear(input);
    await user.type(input, 'Demo Night');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    await waitFor(async () => expect(await db.get(base + '/settings/name')).toBe('Demo Night'));
  });

  it('is behind the staff PIN', async () => {
    sessionStorage.clear();
    renderPage();
    expect(await screen.findByLabelText('PIN')).toBeInTheDocument();
  });
});

describe('start fresh after a played event (#218)', () => {
  async function fillTeam() {
    const { teamId } = await createTeam(db, DEFAULT_TEAM_COLORS[0], EVENT);
    let last: Awaited<ReturnType<typeof addGuest>> | null = null;
    for (let i = 1; i <= 10; i++) last = await addGuest(db, 'Demo Person ' + i, teamId, EVENT);
    return last;
  }

  beforeEach(async () => {
    await db.set(base, null);
    await seedDemoEvent(db, { teams: 6, eventId: EVENT });
    await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
    expect((await startGame(db, EVENT)).ok).toBe(true);
    await waitFor(async () => expect(await earlyArrivalIsClosed(db, EVENT)).toBe(true));
    expect(await db.get(base + '/earlyArrival/closedAt')).not.toBeNull();
  });

  it('opens early arrival again: the first full team gets place 1 and 5 points', async () => {
    expect((await fillTeam())?.earlyArrival).toBeUndefined();
    const before = await db.get(base + '/earlyArrival');
    const r = await startFresh(db, EVENT, 11_000);
    expect(await db.get(base + '/earlyArrival')).toBeNull();
    expect(await db.get('events/' + r.archiveEventId + '/earlyArrival')).toEqual(before);
    expect((await fillTeam())?.earlyArrival).toMatchObject({ place: 1, points: 5 });
  });

  it('archives and clears the frozen winners, and a backup brings both back', async () => {
    const winners = { preparedAt: 1, teams: [{ teamId: 'team-01', total: 5 }] };
    await db.set(base + '/content/winners', winners);
    const early = await db.get(base + '/earlyArrival');
    const backup = await createBackup(db, EVENT, 12_000);
    const r = await startFresh(db, EVENT, 12_000);
    expect(await db.get('events/' + r.archiveEventId + '/content/winners')).toEqual(winners);
    expect(await db.get(base + '/content')).toEqual({ emoji: FAKE_EMOJI_QUESTIONS });

    await restoreBackup(db, EVENT, backup, 13_000);
    expect(await db.get(base + '/content/winners')).toEqual(winners);
    expect(await db.get(base + '/earlyArrival')).toEqual(early);
  });

  it('knows every top-level part of an event: cleared, or on the written list of parts that stay', async () => {
    const known: string[] = [...ARCHIVE_KEYS, ...KEPT_KEYS];
    expect(new Set(known).size).toBe(known.length);

    const played = Object.keys((await db.get<Record<string, unknown>>(base)) ?? {});
    const inRules = Object.keys(rules.rules.events.$eventId).filter((k) => !k.startsWith('.'));
    // Every path the app builds: eventPath('x/...'), eventBase(id) + '/x' and `events/${eventId}/x`.
    const inCode = Object.entries(sources)
      .filter(([file]) => !file.includes('.test.'))
      .flatMap(([, text]) => [
        ...text.matchAll(/eventPath\(\s*['"`]([A-Za-z]+)|eventBase\(\w*\) \+ '\/([A-Za-z]+)|events\/\$\{\w+\}\/([A-Za-z]+)/g),
      ])
      .map((m) => m[1] ?? m[2] ?? m[3]);
    expect(inCode).toContain('earlyArrival');
    const unknown = [...new Set([...played, ...inRules, ...inCode])].filter((k) => !known.includes(k));
    expect(unknown).toEqual([]);
  });
});
