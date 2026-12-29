import { describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import TeamPage from '../team-page';
import BoardPage from '../board';
import HostPage from '../host';
import {
  nicknameConfirmMessage,
  NICKNAME_TAKEN_MESSAGE,
  removeNickname,
  saveNickname,
  setNicknamesOn,
} from '../../lib/domain/nickname';
import TeamLabel from '../../components/TeamLabel';
import type { Team } from '../../lib/domain/types';

const EVENT = 'test-event';
const base = 'events/' + EVENT;

async function seeded() {
  const db = createMemoryDb();
  await seedDemoEvent(db, { teams: 4, eventId: EVENT });
  return db;
}

async function teamsOf(db: ReturnType<typeof createMemoryDb>) {
  const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
  return Object.entries(teams).map(([id, team]) => ({ id, ...team }));
}

function renderTeam(db: ReturnType<typeof createMemoryDb>, code: string) {
  return render(
    <MemoryRouter initialEntries={['/t/' + code]}>
      <Routes>
        <Route path="/t/:code" element={<TeamPage db={db} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderBoard(db: ReturnType<typeof createMemoryDb>) {
  return render(
    <MemoryRouter initialEntries={['/board']}>
      <BoardPage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
}

describe('TeamLabel', () => {
  it('renders the plain team name when there is no nickname', () => {
    const { container } = render(<TeamLabel team={{ name: 'Team 7 Blue', teamNumber: 7 }} />);
    expect(container.textContent).toBe('Blue-7');
    expect(container.querySelector('[data-testid="team-label"]')).toBeNull();
  });

  it('renders nicknames as plain text, never as HTML', () => {
    const { container } = render(
      <TeamLabel team={{ name: 'Team 7 Blue', teamNumber: 7 }} nickname="<b>Lions</b>" />,
    );
    expect(container.textContent).toBe('<b>Lions</b>');
    expect(container.querySelector('b')).toBeNull();
  });
});

describe('team nicknames', () => {
  it('lets the leader save a nickname once, after confirming', async () => {
    const db = await seeded();
    const [team] = await teamsOf(db);
    renderTeam(db, team.code);
    const input = await screen.findByTestId('nickname-input');
    await userEvent.type(input, 'Lions');
    await userEvent.click(screen.getByTestId('nickname-save'));
    expect(await screen.findByText(nicknameConfirmMessage('Lions'))).toBeInTheDocument();
    expect(await db.get(base + '/nicknames/' + team.id)).toBeNull();
    await userEvent.click(screen.getByTestId('nickname-confirm-yes'));
    expect(await screen.findByTestId('nickname-saved')).toHaveTextContent('Saved. Your team is now Lions.');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Lions');
    expect(screen.queryByTestId('nickname-input')).toBeNull();
    const saved = await db.get<{ text: string }>(base + '/nicknames/' + team.id);
    expect(saved?.text).toBe('Lions');
    const index = await db.get<Record<string, string>>(base + '/nicknameIndex');
    expect(Object.values(index ?? {})).toContain(team.id);
  });

  it('updates the leaderboard without a reload when a nickname is saved or removed', async () => {
    const db = await seeded();
    const teams = await teamsOf(db);
    const team = teams[0];
    renderBoard(db);
    expect(await screen.findByText(team.name)).toBeInTheDocument();
    await act(async () => {
      await saveNickname(db, team.id, 'Lions', EVENT);
    });
    const guestName = 'Lions';
    expect(await screen.findByText(guestName)).toBeInTheDocument();
    await act(async () => {
      await removeNickname(db, team.id, EVENT);
    });
    expect(await screen.findByText(team.name)).toBeInTheDocument();
    expect(screen.queryByText(guestName)).toBeNull();
  });

  it('hides nicknames everywhere when the host turns the switch off', async () => {
    const db = await seeded();
    const teams = await teamsOf(db);
    await saveNickname(db, teams[0].id, 'Lions', EVENT);
    renderBoard(db);
    const guestName = 'Lions';
    expect(await screen.findByText(guestName)).toBeInTheDocument();
    await act(async () => {
      await setNicknamesOn(db, EVENT, false);
    });
    expect(await screen.findByText(teams[0].name)).toBeInTheDocument();
    expect(screen.queryByText(guestName)).toBeNull();
  });

  it('lets only one of two teams keep the same name saved at the same moment', async () => {
    const db = await seeded();
    const teams = await teamsOf(db);
    const results = await Promise.allSettled([
      saveNickname(db, teams[0].id, 'Lions', EVENT),
      saveNickname(db, teams[1].id, 'li ons', EVENT),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect((bad[0] as PromiseRejectedResult).reason.message).toBe(NICKNAME_TAKEN_MESSAGE);
  });

  it('shows only the nickname on the host list, and host controls remove it', async () => {
    const db = await seeded();
    const hash = await hashPin('2468');
    await db.update(base + '/settings', { staffPinHash: hash });
    markUnlocked(hash);
    const teams = await teamsOf(db);
    await saveNickname(db, teams[0].id, 'Lions', EVENT);
    render(
      <MemoryRouter>
        <HostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    await screen.findAllByTestId('host-nickname-row');
    const rows = screen.getAllByTestId('host-nickname-row');
    const mine = rows.find((r) => r.getAttribute('data-team') === teams[0].id)!;
    expect(mine).toHaveTextContent('Lions');
    expect(mine).not.toHaveTextContent('(Lions)');
    await userEvent.click(within(mine).getByRole('button', { name: 'Remove nickname of ' + teams[0].name }));
    await userEvent.click(within(mine).getByRole('button', { name: 'Yes, remove' }));
    expect(await within(mine).findByRole('button', { name: 'Allow again for ' + teams[0].name })).toBeInTheDocument();
    expect(await db.get(base + '/nicknames/' + teams[0].id)).toBeNull();
    expect(await db.get(base + '/nicknameBlocks/' + teams[0].id)).toBe(true);
    await expect(saveNickname(db, teams[0].id, 'Tigers', EVENT)).rejects.toThrow(/host removed/i);
    await userEvent.click(within(mine).getByRole('button', { name: 'Allow again for ' + teams[0].name }));
    await expect.poll(async () => db.get(base + '/nicknameBlocks/' + teams[0].id)).toBeNull();
    await saveNickname(db, teams[0].id, 'Tigers', EVENT);
    expect((await db.get<{ text: string }>(base + '/nicknames/' + teams[0].id))?.text).toBe('Tigers');
  });
});
