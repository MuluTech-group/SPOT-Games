import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { JOIN_NOT_A_LEADER, JOIN_SAME_NAME } from '../../lib/domain/joinTeam';
import { getPhoneId } from '../../lib/domain/leaderPhone';
import type { LeaderPhone } from '../../lib/domain/leadership';
import JoinPage from './index';

// Fake data only.
const EVENT = 'join-test';
const base = 'events/' + EVENT;
const guest = (fullName: string, teamId: string, isLeader = false) => ({ fullName, teamId, isLeader, checkedInAt: 1 });
const team = (code: string, leaderGuestId: string | null) => ({ name: 'Red-1', color: 'red', code, leaderGuestId, createdAt: 1, teamNumber: 1 });

let db: MemoryDb;

beforeEach(async () => {
  window.localStorage.clear();
  db = createMemoryDb();
  await db.set(base + '/teams', { t1: team('AAA111', 'g1'), t2: team('BBB222', 'g3') });
  await db.set(base + '/guests', {
    g1: guest('Test Zoë-Ann Leader', 't1', true),
    g2: guest('Test Member', 't1'),
    g3: guest('Test Other Leader', 't2', true),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function Team() {
  return <p>Team page {useParams().code}</p>;
}

function open() {
  render(
    <MemoryRouter initialEntries={['/join']}>
      <Routes>
        <Route path="/join" element={<JoinPage db={db} eventId={EVENT} />} />
        <Route path="/t/:code" element={<Team />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function signIn(name: string) {
  const user = userEvent.setup();
  await user.clear(screen.getByLabelText('Your full name'));
  await user.type(screen.getByLabelText('Your full name'), name);
  await user.click(screen.getByRole('button', { name: 'Open my team' }));
}

const phoneOf = (teamId: string) => db.get<LeaderPhone>(base + '/leaderPhones/' + teamId);

describe('/join (#264)', () => {
  it('opens the team of a current leader, and this phone becomes the leader phone', async () => {
    await db.set(base + '/leaderPhones/t1', { phone: 'old-phone', guestId: 'g1', at: 5 });
    open();
    await signIn('  test zoe ann LEADER ');
    expect(await screen.findByText('Team page AAA111')).toBeInTheDocument();
    expect(await phoneOf('t1')).toMatchObject({ phone: getPhoneId(), guestId: 'g1' });
    expect(await phoneOf('t2')).toBeNull();
  });

  it.each([
    ['a guest who is no leader', 'Test Member'],
    ['an unknown name', 'Test Nobody'],
    ['a first name alone', 'Test'],
  ])('refuses %s with the same text, and writes nothing', async (_, name) => {
    open();
    const write = [vi.spyOn(db, 'set'), vi.spyOn(db, 'update'), vi.spyOn(db, 'runTransaction')];
    const subscribe = vi.spyOn(db, 'subscribe');
    await signIn(name);
    expect(await screen.findByRole('alert')).toHaveTextContent(JOIN_NOT_A_LEADER);
    for (const spy of [...write, subscribe]) expect(spy).not.toHaveBeenCalled();
  });

  it('after "Pass leadership" only the new leader gets in', async () => {
    await db.set(base + '/leadership/t1', { current: { guestId: 'g2', at: 9 } });
    open();
    await signIn('Test Zoë-Ann Leader');
    expect(await screen.findByRole('alert')).toHaveTextContent(JOIN_NOT_A_LEADER);
    await signIn('Test Member');
    expect(await screen.findByText('Team page AAA111')).toBeInTheDocument();
    expect((await phoneOf('t1'))?.guestId).toBe('g2');
  });

  it('two current leaders with one name both go to the desk', async () => {
    await db.set(base + '/guests/g3/fullName', 'Test Zoe Ann Leader');
    open();
    await signIn('Test Zoë-Ann Leader');
    expect(await screen.findByRole('alert')).toHaveTextContent(JOIN_SAME_NAME);
    expect(await phoneOf('t1')).toBeNull();
  });

  it('waits 30 seconds after 5 wrong names, also after a reload', async () => {
    open();
    const start = Date.now();
    vi.useFakeTimers({ now: start, toFake: ['Date', 'setInterval', 'clearInterval'] });
    const button = () => screen.getByRole('button', { name: /Open/ });
    for (let i = 1; i <= 5; i++) {
      expect(button()).toBeEnabled();
      fireEvent.change(screen.getByLabelText('Your full name'), { target: { value: 'Test Nobody ' + i } });
      fireEvent.click(button());
      await screen.findByRole('alert');
      await act(async () => undefined);
    }
    expect(button()).toBeDisabled();
    expect(screen.getByTestId('join-wait')).toHaveTextContent('Try again in 30 seconds.');
    document.body.innerHTML = '';
    open();
    expect(button()).toBeDisabled();
    act(() => void vi.advanceTimersByTime(30_500));
    expect(button()).toBeEnabled();
  });

  it('the leader phone goes straight to its team page, a phone that was signed out does not', async () => {
    open();
    await signIn('Test Zoë-Ann Leader');
    await screen.findByText('Team page AAA111');
    document.body.innerHTML = '';
    open();
    expect(await screen.findByText('Team page AAA111')).toBeInTheDocument();

    await db.set(base + '/leaderPhones/t1', { phone: 'newer-phone', guestId: 'g1', at: Date.now() + 1000 });
    document.body.innerHTML = '';
    const get = vi.spyOn(db, 'get');
    open();
    await waitFor(() => expect(get).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.getByLabelText('Your full name')).toBeInTheDocument();
  });

  it('works without the leader phone rules, and says when the network fails', async () => {
    vi.spyOn(db, 'runTransaction').mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'PERMISSION_DENIED' }));
    open();
    const get = vi.spyOn(db, 'get').mockRejectedValueOnce(new Error('offline'));
    await signIn('Test Other Leader');
    expect(await screen.findByRole('alert')).toHaveTextContent('Check the Wi-Fi and try again.');
    get.mockRestore();
    await signIn('Test Other Leader');
    expect(await screen.findByText('Team page BBB222')).toBeInTheDocument();
  });
});
