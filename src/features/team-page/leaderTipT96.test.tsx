import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import TeamPage from './index';

const EVENT = 'test-event';
const base = 'events/' + EVENT;

describe('T96: the leader tip and an open game', () => {
  beforeEach(() => window.localStorage.clear());

  it('hides the tip while a game is open, and shows it again after, until "Got it"', async () => {
    const db = createMemoryDb();
    await db.set(base + '/teams', {
      a: { color: 'red', number: 1, name: 'Red', code: 'AAAAAA', leaderGuestId: null, createdAt: 0 },
    });
    const setGame = (status: string) => act(async () => void (await db.set(base + '/games/emoji/status', status)));
    render(
      <MemoryRouter initialEntries={['/t/AAAAAA']}>
        <Routes>
          <Route path="/t/:code" element={<TeamPage db={db} eventId={EVENT} />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('leader-tip')).toBeInTheDocument();
    await setGame('open');
    expect(screen.queryByTestId('leader-tip')).toBeNull();
    await setGame('closed');
    await userEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByTestId('leader-tip')).toBeNull();
  });
});
