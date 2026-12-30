import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import { FAKE_EMOJI_QUESTIONS } from '../emoji-host/emojiData';
import { lockQuestion as lockEmoji, nextQuestion as nextEmoji, openQuestion as openEmoji, revealQuestion as revealEmoji } from '../emoji-host/emojiGame';
import { FAKE_FEUD_QUESTIONS } from '../family-feud-host/feudData';
import {
  lockQuestion as lockFeud,
  nextQuestion as nextFeud,
  openQuestion as openFeud,
  revealQuestion as revealFeud,
} from '../family-feud-host/feudGame';
import { FAKE_VERSES } from '../verse-panel/verseData';
import { endCeremony, prepare, showNext } from '../winners/winnersGame';
import HostPage from '../host';
import ScreenPage from './index';
import { automaticView, normalizeScreenMode, resolveScreenView } from './screenData';

// T29: one big-screen page that follows the night. Fake data only.
const EVENT = 'screen-test';
const base = 'events/' + EVENT;

type Db = ReturnType<typeof createMemoryDb>;
let db: Db;

async function unlock(d: Db) {
  const hash = await hashPin('2468');
  await d.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

beforeEach(async () => {
  sessionStorage.clear();
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 6, eventId: EVENT });
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
  await db.set(base + '/content/verse', FAKE_VERSES);
  await unlock(db);
});

afterEach(() => {
  delete (navigator as unknown as Record<string, unknown>).wakeLock;
});

function renderScreen(d: Db = db) {
  return render(
    <MemoryRouter initialEntries={['/screen']}>
      <Routes>
        <Route path="/screen" element={<ScreenPage db={d} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderHost(d: Db = db) {
  return render(
    <MemoryRouter initialEntries={['/host']}>
      <Routes>
        <Route path="/host" element={<HostPage db={d} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function viewIs(name: string) {
  await screen.findByTestId('screen-page');
  await vi.waitFor(() => expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', name));
}

const set = (path: string, value: unknown) => act(async () => void (await db.set(base + '/' + path, value)));

describe('screen choice logic', () => {
  const none = { emojiStatus: null, feudStatus: null, verseStatus: null, winners: null };

  it('reads display/screen, defaulting to Automatic', () => {
    expect(normalizeScreenMode(undefined)).toBe('automatic');
    expect(normalizeScreenMode('nonsense')).toBe('automatic');
    expect(normalizeScreenMode('leaderboard')).toBe('leaderboard');
    expect(normalizeScreenMode('blank')).toBe('blank');
  });

  it('Automatic: emoji, then Family Feud, then verse, then winners, then leaderboard', () => {
    expect(automaticView(none)).toBe('leaderboard');
    expect(automaticView({ ...none, winners: { step: 'prepared' } })).toBe('winners');
    expect(automaticView({ ...none, winners: { step: 'idle' } })).toBe('leaderboard');
    expect(automaticView({ ...none, verseStatus: 'open' })).toBe('verse');
    expect(automaticView({ ...none, verseStatus: 'locked' })).toBe('leaderboard');
    expect(automaticView({ ...none, feudStatus: 'open' })).toBe('family-feud');
    expect(automaticView({ ...none, feudStatus: { status: 'locked', state: 'open' } })).toBe('family-feud');
    expect(automaticView({ ...none, feudStatus: { status: 'revealed', state: 'open' } })).toBe('family-feud');
    expect(automaticView({ ...none, feudStatus: 'closed' })).toBe('leaderboard');
    expect(automaticView({ ...none, emojiStatus: 'open', feudStatus: 'open', verseStatus: 'open' })).toBe('emoji');
    expect(automaticView({ ...none, emojiStatus: { status: 'revealed', state: 'open' } })).toBe('emoji');
  });

  it('the manual choice wins over Automatic', () => {
    const open = { ...none, emojiStatus: 'open' };
    expect(resolveScreenView('automatic', open)).toBe('emoji');
    expect(resolveScreenView('leaderboard', open)).toBe('leaderboard');
    expect(resolveScreenView('blank', open)).toBe('blank');
  });
});

describe('/screen page', () => {
  it('is behind the staff PIN, asked once', async () => {
    sessionStorage.clear();
    renderScreen();
    expect(await screen.findByLabelText('PIN')).toBeInTheDocument();
    expect(screen.queryByTestId('screen-page')).not.toBeInTheDocument();
  });

  it('shows the leaderboard when no game is open, following the hide and top N settings', async () => {
    renderScreen();
    await viewIs('leaderboard');
    expect(await screen.findByTestId('board-page')).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getAllByTestId('board-row')).toHaveLength(6));

    await set('display/boardTopN', 3);
    await vi.waitFor(() => expect(screen.getAllByTestId('board-row')).toHaveLength(3));

    await set('display/boardHidden', true);
    expect(await screen.findByTestId('board-hidden')).toBeInTheDocument();
  });

  it('opening, revealing and closing the emoji game changes the screen', async () => {
    renderScreen();
    await viewIs('leaderboard');

    await act(async () => void (await openEmoji(db, EVENT, 'fake-1')));
    await viewIs('emoji');
    expect(await screen.findByTestId('emoji-screen')).toBeInTheDocument();
    expect(screen.queryByTestId('board-page')).not.toBeInTheDocument();

    await act(async () => void (await lockEmoji(db, EVENT)));
    await viewIs('emoji');
    await act(async () => void (await revealEmoji(db, EVENT)));
    await viewIs('emoji');
    expect(await screen.findByTestId('emoji-screen-answer')).toBeInTheDocument();

    await act(async () => void (await nextEmoji(db, EVENT)));
    await set('games/emoji/status', 'closed');
    await viewIs('leaderboard');
    expect(await screen.findByTestId('board-page')).toBeInTheDocument();
  });

  it('opening, revealing and closing Family Feud changes the screen', async () => {
    renderScreen();
    await viewIs('leaderboard');

    await act(async () => void (await openFeud(db, EVENT, 'fake-feud-1')));
    await viewIs('family-feud');
    expect(await screen.findByTestId('feud-screen')).toBeInTheDocument();

    await act(async () => void (await lockFeud(db, EVENT)));
    await viewIs('family-feud');
    await act(async () => void (await revealFeud(db, EVENT)));
    await viewIs('family-feud');
    expect(await screen.findByTestId('feud-screen-board')).toBeInTheDocument();

    await act(async () => void (await nextFeud(db, EVENT)));
    await set('games/family-feud/status', 'closed');
    await viewIs('leaderboard');
  });

  it('shows the scrambled verse name and where to submit, never the verse', async () => {
    await set('games/verse/status', 'open');
    renderScreen();
    await viewIs('verse');
    const verse = screen.getByTestId('screen-verse');
    expect(verse).toHaveTextContent('Unscramble the verse');
    expect(verse).toHaveTextContent("submit on your leader's phone");
    expect(document.body.textContent).not.toContain(FAKE_VERSES[0].text);
    expect(document.body.textContent).not.toContain('ipsum');

    await set('games/verse/status', 'locked');
    await viewIs('leaderboard');
  });

  it('shows the winners screen during the winners ceremony', async () => {
    renderScreen();
    await viewIs('leaderboard');
    await act(async () => void (await prepare(db, EVENT)));
    await viewIs('winners');
    expect(await screen.findByTestId('winners-screen')).toBeInTheDocument();
    await act(async () => void (await showNext(db, EVENT)));
    await viewIs('winners');
    await act(async () => void (await endCeremony(db, EVENT)));
    await viewIs('leaderboard');
  });

  it('the manual choice wins over Automatic, and Automatic gives control back', async () => {
    await act(async () => void (await openEmoji(db, EVENT, 'fake-1')));
    renderScreen();
    await viewIs('emoji');

    await set('display/screen', 'leaderboard');
    await viewIs('leaderboard');
    expect(await screen.findByTestId('board-page')).toBeInTheDocument();

    await set('display/screen', 'blank');
    await viewIs('blank');
    expect(screen.getByTestId('screen-blank')).toBeInTheDocument();
    expect(screen.queryByTestId('emoji-screen')).not.toBeInTheDocument();

    await set('display/screen', 'automatic');
    await viewIs('emoji');
  });

  it('keeps the last view with a small offline badge when the connection drops', async () => {
    await act(async () => void (await openEmoji(db, EVENT, 'fake-1')));
    renderScreen();
    await viewIs('emoji');
    expect(screen.queryByTestId('screen-offline')).not.toBeInTheDocument();

    await act(async () => db.setOnline(false));
    expect(await screen.findByTestId('screen-offline')).toHaveTextContent('Offline');
    // The game closes while offline: the last view stays on screen.
    await set('games/emoji/status', 'closed');
    await viewIs('emoji');
    expect(screen.getByTestId('emoji-screen')).toBeInTheDocument();

    await act(async () => db.setOnline(true));
    await viewIs('leaderboard');
    expect(screen.queryByTestId('screen-offline')).not.toBeInTheDocument();
  });

  it('asks for a screen wake lock and releases it when the page closes', async () => {
    const release = vi.fn(async () => undefined);
    const request = vi.fn(async () => ({ release }));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    const { unmount } = renderScreen();
    await viewIs('leaderboard');
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith('screen'));
    unmount();
    await vi.waitFor(() => expect(release).toHaveBeenCalled());
  });

  it('works when the Wake Lock API is not supported', async () => {
    renderScreen();
    await viewIs('leaderboard');
  });
});

describe('no answer before reveal', () => {
  it('emoji: the big screen shows the answer only after the reveal', async () => {
    await act(async () => void (await openEmoji(db, EVENT, 'fake-2'))); // answer B, reference Fake 1:2
    renderScreen();
    await viewIs('emoji');
    const emojiScreen = await screen.findByTestId('emoji-screen');
    expect(emojiScreen).toHaveTextContent('Fake B'); // the options are shown
    expect(screen.queryByTestId('emoji-screen-answer')).not.toBeInTheDocument();
    expect(emojiScreen.textContent).not.toContain('Answer:');
    expect(emojiScreen.textContent).not.toMatch(/Answer [A-D]/);
    expect(emojiScreen.textContent).not.toContain('Fake 1:2');
    expect(emojiScreen.querySelector('.emoji-correct')).toBeNull();

    await act(async () => void (await lockEmoji(db, EVENT)));
    expect(screen.queryByTestId('emoji-screen-answer')).not.toBeInTheDocument();
    expect(screen.getByTestId('emoji-screen').textContent).not.toContain('Answer:');
    expect(screen.getByTestId('emoji-screen').textContent).not.toMatch(/Answer [A-D]/);
    expect(screen.getByTestId('emoji-screen').querySelector('.emoji-correct')).toBeNull();

    await act(async () => void (await revealEmoji(db, EVENT)));
    const answer = await screen.findByTestId('emoji-screen-answer');
    expect(answer.textContent).toBe('Answer B - Fake 1:2');
    expect(answer).toHaveTextContent('Fake 1:2');
  });

  it('emoji: the next question starts without the previous answer', async () => {
    await act(async () => void (await openEmoji(db, EVENT, 'fake-1')));
    await act(async () => void (await lockEmoji(db, EVENT)));
    await act(async () => void (await revealEmoji(db, EVENT)));
    renderScreen();
    await viewIs('emoji');
    await screen.findByTestId('emoji-screen-answer');
    await act(async () => void (await nextEmoji(db, EVENT)));
    await act(async () => void (await openEmoji(db, EVENT, 'fake-3'))); // answer C
    await vi.waitFor(() => expect(screen.getByTestId('emoji-screen-emojis')).toHaveTextContent('3'));
    expect(screen.queryByTestId('emoji-screen-answer')).not.toBeInTheDocument();
    expect(screen.getByTestId('emoji-screen').textContent).not.toContain('Fake 1:3');
  });

  it('Family Feud: the big screen shows the answers only after the reveal', async () => {
    await act(async () => void (await openFeud(db, EVENT, 'fake-feud-1')));
    renderScreen();
    await viewIs('family-feud');
    const feudScreen = await screen.findByTestId('feud-screen');
    expect(feudScreen).toHaveTextContent('Name a fake fruit');
    for (const a of ['Fake apple', 'Fake banana', 'Fake cherry', 'Fake date', 'Fake elderberry']) {
      expect(feudScreen.textContent).not.toContain(a);
    }
    expect(screen.queryByTestId('feud-screen-board')).not.toBeInTheDocument();

    await act(async () => void (await lockFeud(db, EVENT)));
    expect(screen.getByTestId('feud-screen').textContent).not.toContain('Fake apple');

    await act(async () => void (await revealFeud(db, EVENT)));
    const board = await screen.findByTestId('feud-screen-board');
    expect(board).toHaveTextContent('Fake apple');
    expect(board).toHaveTextContent('Fake elderberry');
  });

  it('winners: the big screen shows only the places revealed so far', async () => {
    await act(async () => void (await prepare(db, EVENT)));
    renderScreen();
    await viewIs('winners');
    const winners = await screen.findByTestId('winners-screen');
    expect(winners).toHaveAttribute('data-step', 'prepared');
    expect(screen.queryByTestId('winners-place-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('winners-place-2')).not.toBeInTheDocument();
    expect(screen.queryByTestId('winners-place-3')).not.toBeInTheDocument();
  });
});

describe('host control "Big screen"', () => {
  it('offers Automatic / Leaderboard / Blank and saves the choice at display/screen', async () => {
    const user = userEvent.setup();
    renderHost();
    const group = await screen.findByTestId('host-screen-choice');
    expect(within(group).getByText('Big screen')).toBeInTheDocument();
    expect(within(group).getByRole('radio', { name: 'Automatic' })).toBeChecked();

    await user.click(within(group).getByRole('radio', { name: 'Leaderboard' }));
    await vi.waitFor(async () => expect(await db.get(base + '/display/screen')).toBe('leaderboard'));
    await vi.waitFor(() => expect(within(group).getByRole('radio', { name: 'Leaderboard' })).toBeChecked());

    await user.click(within(group).getByRole('radio', { name: 'Blank' }));
    await vi.waitFor(async () => expect(await db.get(base + '/display/screen')).toBe('blank'));

    await user.click(within(group).getByRole('radio', { name: 'Automatic' }));
    await vi.waitFor(async () => expect(await db.get(base + '/display/screen')).toBe('automatic'));
    // Other display settings are kept.
    await db.update(base + '/display', { boardTopN: 4 });
    await user.click(within(group).getByRole('radio', { name: 'Blank' }));
    await vi.waitFor(async () => expect(await db.get(base + '/display/screen')).toBe('blank'));
    expect(await db.get(base + '/display/boardTopN')).toBe(4);
  });

  it('shows the updated hidden scores message on /screen when scores are hidden', async () => {
    await db.set(base + '/display/boardHidden', true);
    renderScreen();
    await viewIs('leaderboard');
    expect(await screen.findByText('Scores are hidden until the winners are announced')).toBeInTheDocument();
  });
});
