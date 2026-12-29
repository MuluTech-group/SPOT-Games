import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MemoryDb } from '../../lib/db/memoryDb';
import type { DbListener } from '../../lib/db/types';
import { EVENT_ID } from '../../lib/db/event';
import { joinedStorageKey, NAME_FORM_PROMPT, PHONE_ID_STORAGE_KEY, decideLeaderPhone, type LeaderPhone } from '../../lib/domain/leadership';
import { swapLeader } from '../../lib/domain/teams';
import { sendAnswer } from '../emoji-host/emojiGame';
import { startFresh } from '../event-tools/eventToolsData';
import { buildBackup } from '../event-tools/backup';
import { presencePath } from './leaderPresence';
import TeamPage from './index';

const base = 'events/' + EVENT_ID;
const recordPath = base + '/leaderPhones/t1';
const message = 'Another phone is now the leader phone of Blue-3. If that is wrong, go to the check-in desk.';

class TrackingDb extends MemoryDb {
  refused = false;
  active = new Map<string, number>();

  override async get<T>(path: string): Promise<T | null> {
    if (this.refused && path.startsWith(base + '/leaderPhones')) throw Object.assign(new Error('Permission denied'), { code: 'PERMISSION_DENIED' });
    return super.get<T>(path);
  }

  override async runTransaction<T>(path: string, updater: (current: T | null) => T | undefined) {
    if (this.refused && path.startsWith(base + '/leaderPhones')) throw Object.assign(new Error('Permission denied'), { code: 'PERMISSION_DENIED' });
    return super.runTransaction<T>(path, updater);
  }

  override subscribe<T>(path: string, listener: DbListener<T>, onRefused?: (error: unknown) => void) {
    if (this.refused && path.startsWith(base + '/leaderPhones')) {
      queueMicrotask(() => onRefused?.(new Error('Permission denied')));
      return () => undefined;
    }
    this.active.set(path, (this.active.get(path) ?? 0) + 1);
    const stop = super.subscribe(path, listener);
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.active.set(path, (this.active.get(path) ?? 1) - 1);
      stop();
    };
  }

  listening(part: string): number {
    let n = 0;
    for (const [path, count] of this.active) if (path.includes(part)) n += count;
    return n;
  }
}

async function seeded() {
  const db = new TrackingDb();
  await db.set(base + '/teams/t1', { color: 'blue', number: 3, teamNumber: 3, name: 'Blue-3', code: 'BLUE03', leaderGuestId: 'g1', createdAt: 1 });
  await db.set(base + '/guests', {
    g1: { fullName: 'Fake Leader One', teamId: 't1', isLeader: true, checkedInAt: 1 },
    g2: { fullName: 'Fake Leader Two', teamId: 't1', isLeader: false, checkedInAt: 2 },
  });
  return db;
}

function open(db: TrackingDb) {
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={['/t/BLUE03']}>
        <Routes>
          <Route path="/t/:code" element={<TeamPage db={db} eventId={EVENT_ID} />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
}

const snapshot = () => Object.fromEntries(Object.keys(window.localStorage).map((k) => [k, window.localStorage.getItem(k) as string]));
function restore(saved: Record<string, string>) {
  window.localStorage.clear();
  for (const [k, v] of Object.entries(saved)) window.localStorage.setItem(k, v);
}

async function active(db: TrackingDb) {
  const view = open(db);
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Games' })).toBeInTheDocument());
  return view;
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.clear();
});

describe('One leader phone per team (T115)', () => {
  it('makes the newest phone the leader and keeps the old phone signed out after a reload', async () => {
    const db = await seeded();
    const a = await active(db);
    const phoneA = snapshot();
    const first = await db.get<LeaderPhone>(recordPath);
    expect(first).toEqual({ phone: phoneA[PHONE_ID_STORAGE_KEY], guestId: 'g1', at: expect.any(Number) });
    a.unmount();

    // Reloading the current leader phone changes nothing.
    const a2 = await active(db);
    expect(await db.get(recordPath)).toEqual(first);
    a2.unmount();

    window.localStorage.clear();
    const b = await active(db);
    const second = await db.get<LeaderPhone>(recordPath);
    expect(second?.phone).toBe(window.localStorage.getItem(PHONE_ID_STORAGE_KEY));
    expect(second?.phone).not.toBe(first?.phone);
    b.unmount();

    restore(phoneA);
    open(db);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Games' })).not.toBeInTheDocument();
    expect(screen.queryByText('Team members')).not.toBeInTheDocument();
    expect(document.querySelector('form')).toBeNull();
    cleanup();

    open(db);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(await db.get(recordPath)).toEqual(second);
  });

  it('signs out an open phone, stops presence and game listeners, and lets it return with the current leader name', async () => {
    const db = await seeded();
    const user = userEvent.setup();
    await db.set(base + '/submissions/verse/t1', { book: 'Ruth', chapter: 1, verse: 1, text: 'Ruth 1:1', at: 1 });
    await active(db);
    await waitFor(async () => expect(await db.get(presencePath(EVENT_ID, 't1'))).toMatchObject({ phone: window.localStorage.getItem(PHONE_ID_STORAGE_KEY) }));
    expect(db.listening('/games/')).toBeGreaterThan(0);

    await act(async () => {
      await db.set(recordPath, { phone: 'fake-other-phone', guestId: 'g1', at: db.now() + 1 });
    });
    expect(await screen.findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(db.listening('/games/')).toBe(0));

    await db.set(presencePath(EVENT_ID, 't1'), null);
    const writes = vi.spyOn(db, 'set');
    await new Promise((r) => setTimeout(r, 20));
    expect(writes.mock.calls.filter(([path]) => path === presencePath(EVENT_ID, 't1'))).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: "Type the current leader's full name" }));
    const form = screen.getByLabelText(NAME_FORM_PROMPT);
    await user.type(form, 'Fake Leader Two');
    await user.click(screen.getByRole('button', { name: 'Become team leader' }));
    expect(await screen.findByTestId('leadership-name-error')).toBeInTheDocument();

    await user.clear(form);
    await user.type(form, '  fake leader ONE ');
    await user.click(screen.getByRole('button', { name: 'Become team leader' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Games' })).toBeInTheDocument());
    expect((await db.get<LeaderPhone>(recordPath))?.phone).toBe(window.localStorage.getItem(PHONE_ID_STORAGE_KEY));
  });

  it('signs out the old phone when check-in changes the leader, also if the leader changes back', async () => {
    const db = await seeded();
    const a = await active(db);
    await act(() => swapLeader(db, 't1', 'g2'));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(await db.get(presencePath(EVENT_ID, 't1'))).toBeNull();
    await act(() => swapLeader(db, 't1', 'g1'));
    a.unmount();
    open(db);
    expect(await screen.findByText(message)).toBeInTheDocument();
    cleanup();

    // A new phone of the new leader becomes the leader phone.
    window.localStorage.clear();
    await active(db);
    const view = screen.getByTestId('team-banner');
    expect(within(view).getByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('gives a team without a record to the first phone that already had the page', async () => {
    const db = await seeded();
    window.localStorage.setItem(joinedStorageKey(EVENT_ID, 't1'), '1');
    const a = await active(db);
    const first = await db.get<LeaderPhone>(recordPath);
    expect(first?.phone).toBe(window.localStorage.getItem(PHONE_ID_STORAGE_KEY));
    a.unmount();

    window.localStorage.clear();
    window.localStorage.setItem(joinedStorageKey(EVENT_ID, 't1'), '1');
    open(db);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(await db.get(recordPath)).toEqual(first);
  });

  it('works as before when the new rules are not published yet', async () => {
    const db = await seeded();
    db.refused = true;
    const a = await active(db);
    a.unmount();
    window.localStorage.clear();
    await active(db);
    expect(screen.queryByTestId('team-signed-out')).not.toBeInTheDocument();
    await waitFor(async () => expect(typeof (await db.get(presencePath(EVENT_ID, 't1')))).toBe('number'));
  });

  it('does not let a late save from an old phone overwrite the new phone', async () => {
    const db = await seeded();
    const now = Date.now();
    await db.set(base + '/games/emoji', { status: 'open', currentQuestionId: 'q1', opensAt: now - 1000, endsAt: now + 60000 });
    const a = await active(db);
    const first = (await db.get<LeaderPhone>(recordPath))!;
    const answer = base + '/submissions/emoji/q1/t1';
    await db.set(answer, { choice: 'B', at: now, leaderPhoneAt: first.at + 1 });
    // Keep the old phone's session as if the save started before it heard about the change.
    const { setPhoneSession } = await import('../../lib/domain/leaderPhone');
    setPhoneSession(db, EVENT_ID, 't1', first);
    await expect(sendAnswer(db, EVENT_ID, 'q1', 't1', { choice: 'A', at: now, submit: false })).resolves.toBe('already-answered');
    expect(await db.get(answer)).toMatchObject({ choice: 'B' });
    a.unmount();
  });

  it('archives and backs up the leader phone records', async () => {
    const db = await seeded();
    const record = { phone: 'fake-phone', guestId: 'g1', at: 100 };
    await db.set(recordPath, record);
    const backup = buildBackup(await db.get<Record<string, unknown>>(base), 200);
    expect(backup.data.leaderPhones).toEqual({ t1: record });
    const reset = await startFresh(db, EVENT_ID, 300);
    expect(await db.get(recordPath)).toBeNull();
    expect(await db.get('events/' + reset.archiveEventId + '/leaderPhones/t1')).toEqual(record);
  });

  it('decides what a phone does when it opens the page', () => {
    const record = { phone: 'a', guestId: 'g1', at: 1 };
    const common = { record, phone: 'a', leaderId: 'g1', note: null, legacyJoined: false, legacyPassed: false, pendingTransfer: false };
    expect(decideLeaderPhone(common)).toBe('active');
    expect(decideLeaderPhone({ ...common, leaderId: 'g2', note: { state: 'active', guestId: 'g1' } })).toBe('signed-out');
    expect(decideLeaderPhone({ ...common, phone: 'b' })).toBe('claim');
    expect(decideLeaderPhone({ ...common, phone: 'b', pendingTransfer: true })).toBe('wait-for-pass');
    expect(decideLeaderPhone({ ...common, record: null })).toBe('take-empty');
  });
});
