import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent, DEFAULT_TEAM_COLORS } from '../../lib/domain/seed';
import { createTeam } from '../../lib/domain/teams';
import { hashPin, markUnlocked } from '../auth/pin';
import type { Team } from '../../lib/domain/types';
import TeamPage from '../team-page';
import { ARCHIVE_KEYS, startFresh } from './eventToolsData';
import EventToolsPage from './index';

const EVENT = 'event-tools-test';
const base = 'events/' + EVENT;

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
