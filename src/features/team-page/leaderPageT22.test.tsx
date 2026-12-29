import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Team } from '../../lib/domain/types';
import TeamPage, { RANK_HIDDEN_MESSAGE } from './index';
import { readFileSync } from 'node:fs';

const teamPageCss = readFileSync('src/features/team-page/team-page.css', 'utf8');
import { PRESENCE_INTERVAL_MS, isBoardHidden, writePresence } from './leaderPresence';

const EVENT = 'test-event';
const base = 'events/' + EVENT;

type Db = ReturnType<typeof createMemoryDb>;

function team(name: string, code: string, color = 'blue'): Team {
  return { color, number: 1, name, code, leaderGuestId: null, createdAt: 0 };
}

async function seededDb(): Promise<Db> {
  const db = createMemoryDb();
  await db.set(base + '/teams', {
    a: team('Blue', 'AAAAAA', 'blue'),
    b: team('Red', 'BBBBBB', 'red'),
  });
  return db;
}

function renderPage(db: Db, code: string) {
  return render(
    <MemoryRouter initialEntries={['/t/' + code]}>
      <Routes>
        <Route path="/t/:code" element={<TeamPage db={db} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Visual order of the page sections (CSS order, then DOM position). */
function visualOrder(container: HTMLElement): string[] {
  const page = container.querySelector('.team-page')!;
  const items: { name: string; order: number; index: number }[] = [];
  Array.from(page.children).forEach((el, index) => {
    let name = 'other';
    if (el.classList.contains('team-banner')) name = 'banner';
    else if (el.classList.contains('team-members-section')) name = 'members';
    else if (el.classList.contains('game-area')) name = 'game';
    else if (el.classList.contains('how-to-play')) name = 'how-to-play';
    else if (el.classList.contains('team-history-section')) name = 'history';
    else if (el.classList.contains('team-nickname-card')) name = 'nickname';
    const order = Number(getComputedStyle(el).order) || 0;
    items.push({ name, order, index });
  });
  return items.sort((x, y) => x.order - y.order || x.index - y.index).map((i) => i.name);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('game first while a game is open', () => {
  it('keeps the old order when no game is open and moves the game up when one opens, keeping typed text', async () => {
    // vitest runs with css: false, so load the real stylesheet by hand.
    const style = document.createElement('style');
    style.textContent = teamPageCss;
    document.head.appendChild(style);
    const db = await seededDb();
    const { container } = renderPage(db, 'AAAAAA');
    await screen.findByTestId('team-score');
    expect(visualOrder(container)).toEqual(['banner', 'members', 'game', 'how-to-play', 'history', 'nickname']);

    await act(async () => {
      await db.set(base + '/games/verse/status', 'open');
      await db.update(base + '/teams/a', { packetNumber: 1 });
    });
    const input = (await screen.findByRole('combobox', { name: 'Book' })) as HTMLInputElement;
    await userEvent.type(input, 'Rut');
    expect(container.querySelector('.team-page')).toHaveAttribute('data-game-open', 'true');
    const order = visualOrder(container);
    expect(order.indexOf('game')).toBe(order.indexOf('banner') + 1);
    // How to play stays right under the game (#265).
    expect(order.indexOf('how-to-play')).toBe(order.indexOf('game') + 1);
    expect(order.indexOf('members')).toBeGreaterThan(order.indexOf('game'));
    expect(order.indexOf('history')).toBeGreaterThan(order.indexOf('game'));
    expect(input.value).toBe('Rut');
    expect(screen.getByRole('combobox', { name: 'Book' })).toBe(input);

    await act(async () => {
      await db.set(base + '/games/verse/status', 'closed');
    });
    expect(container.querySelector('.team-page')).toHaveAttribute('data-game-open', 'false');
    expect(visualOrder(container)).toEqual(['banner', 'members', 'game', 'how-to-play', 'history', 'nickname']);
  });
});

describe('T94: a game opens on a phone that was scrolled', () => {
  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
  const openVerse = (db: Db) => act(async () => void (await db.set(base + '/games/verse/status', 'open')));

  it('brings the team banner under the top bar, once', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    const db = await seededDb();
    renderPage(db, 'AAAAAA');
    const banner = await screen.findByTestId('team-banner');
    expect(scrolled).toEqual([]);
    await openVerse(db);
    expect(scrolled).toEqual([banner]);
    await act(async () => void (await db.set(base + '/games/emoji/status', 'open')));
    expect(scrolled).toEqual([banner]);
  });

  it('does not move the page while the leader is typing', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const db = await seededDb();
    renderPage(db, 'AAAAAA');
    (await screen.findByLabelText(/^Nickname/)).focus();
    await openVerse(db);
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe('rank follows the board', () => {
  it('treats boardHidden like the board does', () => {
    expect(isBoardHidden(null)).toBe(false);
    expect(isBoardHidden({ boardHidden: false })).toBe(false);
    expect(isBoardHidden({ boardHidden: true })).toBe(true);
    expect(isBoardHidden({ boardHidden: 'true' })).toBe(true);
  });

  it('hides the rank while scores are hidden on the board and shows it again after', async () => {
    const db = await seededDb();
    await db.set(base + '/scoreLog', { s1: { teamId: 'b', points: 3, activityId: 'emoji-easy', reason: 'Fake', at: 1 } });
    renderPage(db, 'AAAAAA');
    await screen.findByTestId('team-rank');
    await act(async () => {
      await db.set(base + '/display/boardHidden', true);
    });
    expect(screen.queryByTestId('team-rank')).not.toBeInTheDocument();
    expect(screen.getByTestId('team-rank-hidden')).toHaveTextContent(RANK_HIDDEN_MESSAGE);
    expect(screen.getByTestId('team-score')).toHaveTextContent('0');
    await act(async () => {
      await db.set(base + '/display/boardHidden', false);
    });
    expect(screen.getByTestId('team-rank')).toHaveTextContent('of 2');
    expect(screen.queryByTestId('team-rank-hidden')).not.toBeInTheDocument();
  });

  it('shows "-" for the rank while no team has points', async () => {
    const db = await seededDb();
    renderPage(db, 'AAAAAA');
    expect((await screen.findByTestId('team-rank')).textContent).toBe('-');
    await act(async () => {
      await db.set(base + '/scoreLog', { s1: { teamId: 'b', points: 3, activityId: 'emoji-easy', reason: 'Fake', at: 1 } });
    });
    expect(screen.getByTestId('team-rank')).toHaveTextContent('2 of 2');
  });
});

describe('leader presence', () => {
  it('writes the shared-clock time on open and about every 30 seconds', async () => {
    vi.useFakeTimers();
    const db = await seededDb();
    db.setTimeOffset(5_000);
    renderPage(db, 'AAAAAA');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const first = await db.get<number>(base + '/presence/a');
    expect(typeof first).toBe('number');
    expect(Math.abs((first ?? 0) - db.now())).toBeLessThan(1000);
    expect(await db.get(base + '/presence/b')).toBeNull();

    await db.set(base + '/presence/a', 1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRESENCE_INTERVAL_MS);
    });
    expect(await db.get<number>(base + '/presence/a')).toBeGreaterThan(1);
  });

  it('stops writing when the page closes', async () => {
    vi.useFakeTimers();
    const db = await seededDb();
    const view = renderPage(db, 'AAAAAA');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    view.unmount();
    await db.set(base + '/presence/a', 1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRESENCE_INTERVAL_MS * 3);
    });
    expect(await db.get(base + '/presence/a')).toBe(1);
  });

  it('does not write presence for an unknown team code', async () => {
    const db = await seededDb();
    renderPage(db, 'NOPE99');
    await screen.findByText('Team not found - ask check-in');
    expect(await db.get(base + '/presence')).toBeNull();
  });

  it('never throws when the write fails', async () => {
    const db = await seededDb();
    vi.spyOn(db, 'set').mockRejectedValue(new Error('denied'));
    await expect(writePresence(db, EVENT, 'a')).resolves.toBeUndefined();
    vi.spyOn(db, 'set').mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(writePresence(db, EVENT, 'a')).resolves.toBeUndefined();
  });
});

describe('screen wake lock', () => {
  function mockWakeLock() {
    const releases: number[] = [];
    const request = vi.fn(async () => ({
      release: async () => {
        releases.push(1);
      },
    }));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    return { request, releases };
  }

  afterEach(() => {
    delete (navigator as unknown as Record<string, unknown>).wakeLock;
  });

  it('asks for a wake lock while a game is open, again when visible, and releases it when closed', async () => {
    const { request, releases } = mockWakeLock();
    const db = await seededDb();
    renderPage(db, 'AAAAAA');
    await screen.findByTestId('team-score');
    expect(request).not.toHaveBeenCalled();

    await act(async () => {
      await db.set(base + '/games/demo/status', 'open');
    });
    expect(request).toHaveBeenCalledWith('screen');
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(request).toHaveBeenCalledTimes(2);

    await act(async () => {
      await db.set(base + '/games/demo/status', 'closed');
    });
    expect(releases.length).toBeGreaterThan(0);
  });

  it('does nothing when the Wake Lock API is not supported', async () => {
    const db = await seededDb();
    renderPage(db, 'AAAAAA');
    await screen.findByTestId('team-score');
    await act(async () => {
      await db.set(base + '/games/demo/status', 'open');
    });
    expect(screen.getByTestId('demo-panel')).toBeInTheDocument();
  });
});
