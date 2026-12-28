import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { markUnlocked } from '../auth/pin';
import { countChosenQuestions, countGames } from './homeData';
import HomePage from './index';

// T77 (#191). Fake data only.
const EVENT = 'home-extras';
const base = 'events/' + EVENT;

async function seed(): Promise<Db> {
  const db = createMemoryDb();
  const teams: Record<string, unknown> = {};
  const scoreLog: Record<string, unknown> = {};
  for (let i = 1; i <= 9; i++) {
    teams['t' + i] = { name: 'Red-' + i, color: 'red', teamNumber: i, code: 'CODE' + i, leaderGuestId: null, createdAt: i };
    scoreLog['s' + i] = { teamId: 't' + i, points: 1000 + i, activityId: 'manual', at: i };
  }
  scoreLog.undone = { teamId: 't1', points: 500, activityId: 'manual', at: 99, undone: true };
  await db.set(base, {
    settings: { name: 'Fake night', staffPinHash: 'fake-hash', teamColors: [{ id: 'red', name: 'Red', hex: '#b91c1c' }] },
    teams,
    scoreLog,
    content: {
      emoji: [{ id: 'a' }, { id: 'b', selected: true }, { id: 'c', selected: false }],
      feud: { x: { question: 'Fake X', ready: true, answers: [] }, y: { question: 'Fake Y', ready: false, answers: [] } },
    },
  });
  return db;
}

function renderHome(db: Db) {
  return render(
    <MemoryRouter>
      <HomePage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
}

const number = (id: string) => screen.getByTestId('home-number-' + id).querySelector('dd');

function expectNoScores(container: HTMLElement) {
  expect(screen.queryByTestId('home-number-points')).toBeNull();
  expect(screen.queryAllByTestId('home-board-row')).toEqual([]);
  expect(container.textContent).not.toMatch(/Red-\d|100\d|9045/);
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('number tiles and small leaderboard', () => {
  it('shows teams, games, points given, and the first 7 teams with "View all"', async () => {
    renderHome(await seed());
    await waitFor(() => expect(number('points')).toHaveTextContent(/^9045$/));
    expect(number('teams')).toHaveTextContent(/^9$/);
    expect(number('games')).toHaveTextContent(/^3$/);
    const rows = screen.getAllByTestId('home-board-row');
    expect(rows.map((r) => r.textContent)).toEqual([
      'Red-91009', 'Red-81008', 'Red-71007', '4Red-61006', '5Red-51005', '6Red-41004', '7Red-31003',
    ]);
    expect(within(screen.getByTestId('home-board')).getByRole('link', { name: 'View all' })).toHaveAttribute('href', '/board');
  });

  it('with scores hidden, no points and no order are on the page, and both come back after', async () => {
    const db = await seed();
    await db.set(base + '/display/boardHidden', true);
    const { container } = renderHome(db);
    await screen.findByText('Scores are hidden until the winners are announced');
    expectNoScores(container);
    expect(number('teams')).toHaveTextContent(/^9$/);
    await act(async () => void (await db.set(base + '/display/boardHidden', false)));
    expect(screen.getAllByTestId('home-board-row')).toHaveLength(7);
    await act(async () => void (await db.set(base + '/display/boardHidden', true)));
    expectNoScores(container);
  });

  it('hides them too while the bonus round decides a tie, as the leaderboard does', async () => {
    const db = await seed();
    await db.set(base + '/games/bonus/status', 'offered');
    const { container } = renderHome(db);
    await screen.findByText('Scores are hidden until the winners are announced');
    expectNoScores(container);
  });

  it('shows no points before it knows whether they are hidden', async () => {
    const db = await seed();
    const slow: Db = {
      ...db,
      subscribe: (path, listener) => (path.endsWith('/display') ? () => undefined : db.subscribe(path, listener)),
    };
    const { container } = renderHome(slow);
    await waitFor(() => expect(number('teams')).toHaveTextContent(/^9$/));
    expect(container.textContent).not.toMatch(/Red-\d|100\d|9045/);
  });
});

describe('questions tile', () => {
  it('never reads the questions for a visitor who is not staff', async () => {
    const db = await seed();
    const subscribe = vi.spyOn(db, 'subscribe');
    renderHome(db);
    await waitFor(() => expect(number('teams')).toHaveTextContent(/^9$/));
    expect(number('questions')).toHaveTextContent(/^Staff only$/);
    expect(subscribe.mock.calls.filter(([path]) => path.includes('/content'))).toEqual([]);
  });

  it('counts the chosen questions for staff', async () => {
    markUnlocked('fake-hash');
    renderHome(await seed());
    await waitFor(() => expect(number('questions')).toHaveTextContent(/^3$/));
  });

  it('counts selected emoji questions and ready Family Feud questions, also when there are none', () => {
    expect(countChosenQuestions(null, null)).toBe(0);
    expect(countChosenQuestions([{ id: 'a' }, { id: 'b', selected: false }], { x: { ready: true, question: 'Fake' } })).toBe(2);
  });

  it('counts the games of the night plan, without the bonus round', () => {
    expect(countGames(null)).toBe(3);
    const steps = ['/checkin', '/host/emoji', '/host/emoji', '/host/bonus', '/host/winners'].map((path, i) => ({ id: 's' + i, name: 'Step ' + i, path }));
    expect(countGames({ nightPlan: { steps } })).toBe(1);
  });
});

describe('share link', () => {
  it('copies the address of the big screen', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderHome(await seed());
    fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
    expect(await screen.findByText('Link copied.')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(window.location.origin + '/screen');
  });

  it('shows the address when the browser does not allow copying', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    renderHome(await seed());
    fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
    expect(await screen.findByText('Copy this link: ' + window.location.origin + '/screen')).toBeInTheDocument();
  });
});
