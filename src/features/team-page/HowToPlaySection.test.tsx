import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { HOW_TO_PLAY } from './howToPlay';
import { HowToPlaySection } from './HowToPlaySection';
import TeamPage from './index';

const EVENT = 'how-to-test';
const base = 'events/' + EVENT;
let db: MemoryDb;

beforeEach(async () => {
  window.localStorage.clear();
  db = createMemoryDb();
  await db.set(base + '/teams/t1', { name: 'Blue-1', color: 'blue', teamNumber: 1, code: 'AAAAAA', leaderGuestId: 'g1', createdAt: 1 });
  await db.set(base + '/guests/g1', { fullName: 'Test Leader', teamId: 't1', isLeader: true, checkedInAt: 1 });
});

const set = (path: string, value: unknown) => act(() => db.set(base + '/' + path, value));
const main = () => screen.getByRole('button', { name: 'How to play' });
const games = () => within(screen.getByTestId('how-to-play')).getAllByRole('button').slice(1);
const openGames = () => games().filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.textContent);

describe('How to play (#265)', () => {
  it('is closed at first, and has every game in the order of the night, one open at a time', async () => {
    const user = userEvent.setup();
    render(<HowToPlaySection db={db} eventId={EVENT} />);
    expect(main()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Family Feud' })).toBeNull();
    await user.click(main());
    expect(games().map((b) => b.textContent)).toEqual(['Unscramble the verse', 'Emoji puzzles', 'Family Feud', 'Bonus round']);
    expect(openGames()).toEqual([]);
    for (const game of ['verse', 'emoji', 'familyFeud', 'bonus'] as const) {
      await user.click(screen.getByRole('button', { name: HOW_TO_PLAY[game].label }));
      expect(openGames()).toEqual([HOW_TO_PLAY[game].label]);
      for (const step of HOW_TO_PLAY[game].steps) expect(screen.getByText(step)).toBeVisible();
    }
    await user.keyboard('{Enter}');
    expect(openGames()).toEqual([]);
  });

  it.each([
    ['verse', 'open', 'Unscramble the verse'],
    ['emoji', { status: 'locked', state: 'open' }, 'Emoji puzzles'],
    ['family-feud', 'open', 'Family Feud'],
    ['bonus', 'offered', 'Bonus round'],
  ])('while %s is on, it says "Now" and opens first', async (id, status, label) => {
    const user = userEvent.setup();
    render(<HowToPlaySection db={db} eventId={EVENT} />);
    await set('games/' + id + '/status', status);
    expect(main()).toHaveAttribute('aria-expanded', 'false');
    await user.click(main());
    expect(openGames()).toEqual([label + 'Now']);
    expect(screen.getAllByText('Now')).toHaveLength(1);
  });

  it('the bonus round follows the saved timer and points, also while it is open (T91)', async () => {
    const user = userEvent.setup();
    render(<HowToPlaySection db={db} eventId={EVENT} />);
    await user.click(main());
    await user.click(screen.getByRole('button', { name: 'Bonus round' }));
    expect(screen.getByText('You have 60 seconds for as many questions as you can.')).toBeVisible();
    expect(screen.getByText('Right gives 3 points, wrong takes 1 away.')).toBeVisible();
    await set('settings/timers', { timers: [{ id: 'bonus', label: 'Bonus round', seconds: 12 }] });
    await set('settings/bonusPoints', { right: 1, wrong: 0 });
    expect(screen.getByText('You have 12 seconds for as many questions as you can.')).toBeVisible();
    expect(screen.getByText('Right gives 1 point, wrong takes nothing away.')).toBeVisible();
  });
});

describe('How to play on the team page (#265)', () => {
  const open = () =>
    render(
      <MemoryRouter initialEntries={['/t/AAAAAA']}>
        <Routes>
          <Route path="/t/:code" element={<TeamPage db={db} eventId={EVENT} />} />
        </Routes>
      </MemoryRouter>,
    );

  it('is there once without a game and in a game, and nothing but a tap changes it', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole('button', { name: 'How to play' });
    await user.click(main());
    await set('games/verse/status', 'open');
    expect(screen.getAllByRole('button', { name: /how to play/i })).toHaveLength(1);
    expect(main()).toHaveAttribute('aria-expanded', 'true');
    expect(openGames()).toEqual([]);
    await set('games/verse/status', 'locked');
    expect(main()).toHaveAttribute('aria-expanded', 'true');
  });

  it('a phone that was signed out can still read it', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByRole('button', { name: 'How to play' });
    await set('leaderPhones/t1', { phone: 'newer-phone', guestId: 'g1', at: Date.now() + 5000 });
    await screen.findByTestId('team-signed-out');
    await user.click(main());
    await user.click(screen.getByRole('button', { name: 'Emoji puzzles' }));
    expect(screen.getByText(HOW_TO_PLAY.emoji.steps[0])).toBeVisible();
  });
});
