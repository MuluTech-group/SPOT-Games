import { StrictMode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db, DbListener } from '../../lib/db/types';
import type { ScoreLogMap, WithId } from './teamPageData';
import type { Team } from '../../lib/domain/types';
import VerseResult from '../verse-panel/VerseResult';
import { FAKE_VERSES, lockVerse, openVerse, submitVerse } from '../verse-panel/verseData';
import GameArea, { type GamePanelEntry } from './GameArea';
import ScoreHistory from './ScoreHistory';
import { gamePanels } from './gamePanels';
import { gameStatusPath } from './gameStatus';

// T129 (#321): the verse result hides while another game is open. Fake data only.
const EVENT = 'verse-hides-test';
const base = 'events/' + EVENT;
const EMPTY = 'No game is open right now.';

function makeTeam(n: number): Team {
  return {
    color: 'red',
    number: n,
    teamNumber: n,
    packetNumber: n,
    name: 'Team ' + n + ' Red',
    code: 'CODE' + n,
    leaderGuestId: null,
    createdAt: n,
  };
}
const team1: WithId<Team> = { ...makeTeam(1), id: 't1' };

let db: Db;
let panels: GamePanelEntry[];

beforeEach(async () => {
  localStorage.clear();
  db = createMemoryDb();
  await db.set(base + '/content/verse', FAKE_VERSES);
  await db.set(base + '/teams', { t1: makeTeam(1), t2: makeTeam(2) });
  // The real registry decides when each game is open; plain panels stand in for the games.
  const testDb = db;
  panels = gamePanels.map((entry) => ({
    ...entry,
    Panel: () => <p>{entry.label} panel</p>,
    WhenClosed: entry.WhenClosed ? (p) => <VerseResult {...p} db={testDb} /> : undefined,
  }));
});

async function lock(answer = true) {
  await openVerse(db, EVENT);
  if (answer) {
    const { book, chapter, verse } = FAKE_VERSES[0];
    await submitVerse(db, 't1', { book, chapter, verse }, EVENT);
  }
  await lockVerse(db, EVENT);
}

async function setStatus(id: string, status: unknown, target: Db = db) {
  await act(async () => {
    await target.set(gameStatusPath(EVENT, id), status);
  });
}

function onlyGame(id: string) {
  const slots = [...document.querySelectorAll('.game-area .game-slot')].map((el) => el.getAttribute('data-game-id'));
  expect(slots).toEqual([id]);
  expect(screen.queryByTestId('verse-result')).toBeNull();
  expect(screen.queryByText(EMPTY)).toBeNull();
}

async function showsResult() {
  const card = await screen.findByTestId('verse-result');
  expect(card).toBeInTheDocument();
  expect(document.querySelectorAll('.game-area .game-slot')).toHaveLength(0);
  expect(screen.queryByText(EMPTY)).toBeNull();
  return card;
}

/** A db whose game statuses arrive only when the test delivers them. */
function delayedDb() {
  const held = new Map<string, () => void>();
  const delivered = new Set<string>();
  const paths = new Set(gamePanels.map((p) => gameStatusPath(EVENT, p.id)));
  const wrapper: Db = Object.create(db);
  wrapper.subscribe = <T,>(path: string, listener: DbListener<T>) => {
    if (!paths.has(path)) return db.subscribe(path, listener);
    let latest: { value: T | null } | null = null;
    const stop = db.subscribe<T>(path, (value) => {
      latest = { value };
      if (delivered.has(path)) listener(value);
    });
    held.set(path, () => {
      delivered.add(path);
      if (latest) listener(latest.value);
    });
    return () => {
      stop();
      held.delete(path);
    };
  };
  return {
    db: wrapper,
    deliver: async (id: string) => {
      await act(async () => {
        held.get(gameStatusPath(EVENT, id))?.();
      });
    },
  };
}

describe('GameArea: verse result while another game is open (T129)', () => {
  it('shows the verse form while the verse is open, then only the result card as the main thing', async () => {
    await openVerse(db, EVENT);
    render(<GameArea team={team1} eventId={EVENT} db={db} panels={panels} />);
    onlyGame('verse');
    await act(async () => void (await lockVerse(db, EVENT)));
    const card = await showsResult();
    expect(card).toHaveClass('verse-panel', 'verse-result');
    expect(card).toHaveAttribute('role', 'status');
    const area = screen.getByRole('region', { name: 'Games' });
    expect([...area.children].filter((el) => el.tagName !== 'H2')).toEqual([card]);
  });

  it('shows the empty message when no game is open and there is no verse result', async () => {
    render(<GameArea team={team1} eventId={EVENT} db={db} panels={panels} />);
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(screen.queryByTestId('verse-result')).toBeNull();
  });

  const games = [
    { name: 'emoji', id: 'emoji', status: 'open' },
    { name: 'emoji locked', id: 'emoji', status: { status: 'locked', state: 'open' } },
    { name: 'Family Feud', id: 'family-feud', status: 'open' },
    { name: 'Family Feud countdown', id: 'family-feud', status: { status: 'countdown', state: 'open' } },
    { name: 'Family Feud revealed', id: 'family-feud', status: { status: 'revealed', state: 'open' } },
    { name: 'bonus offered', id: 'bonus', status: 'offered' },
    { name: 'bonus running', id: 'bonus', status: 'running' },
    { name: 'bonus done', id: 'bonus', status: 'done' },
    { name: 'demo game', id: 'demo', status: 'open' },
  ];

  it.each(games)('hides the card while $name is open and brings it back when it closes', async ({ id, status }) => {
    await lock();
    render(
      <StrictMode>
        <GameArea team={team1} eventId={EVENT} db={db} panels={panels} />
      </StrictMode>,
    );
    await showsResult();
    const before = await db.get(base + '/scoreLog');
    await setStatus(id, status);
    onlyGame(id);
    await setStatus(id, 'closed');
    const card = await showsResult();
    expect(card).toHaveTextContent('Correct!');
    expect(await db.get(base + '/scoreLog')).toEqual(before);
  });

  it.each(['emoji', 'family-feud', 'bonus'])('hides the card during %s practice', async (id) => {
    await lock();
    render(<GameArea team={team1} eventId={EVENT} db={db} panels={panels} />);
    await showsResult();
    await act(async () => {
      await db.set(base + '/games/' + id, { status: 'open', practice: true });
    });
    await setStatus(id, id === 'bonus' ? 'running' : 'open');
    onlyGame(id);
    if (id === 'bonus') {
      await setStatus(id, 'done');
      onlyGame(id);
    }
    await setStatus(id, 'closed');
    await showsResult();
  });

  it.each(['skipped', 'closed'])('brings the card back when the bonus round is %s', async (end) => {
    await lock();
    await db.set(gameStatusPath(EVENT, 'bonus'), 'offered');
    render(<GameArea team={team1} eventId={EVENT} db={db} panels={panels} />);
    onlyGame('bonus');
    await setStatus('bonus', end);
    await showsResult();
  });

  it('keeps the card hidden until the last of two open games closes', async () => {
    await lock();
    render(<GameArea team={team1} eventId={EVENT} db={db} panels={panels} />);
    await showsResult();
    await setStatus('emoji', 'open');
    await setStatus('family-feud', 'open');
    await setStatus('emoji', 'closed');
    onlyGame('family-feud');
    await setStatus('family-feud', 'closed');
    await showsResult();
  });

  describe.each([true, false])('while loading (verse locked: %s)', (locked) => {
    it.each(gamePanels.map((p) => p.id))('shows nothing until the last status, %s, has loaded', async (last) => {
      if (locked) await lock();
      const delayed = delayedDb();
      render(<GameArea team={team1} eventId={EVENT} db={delayed.db} panels={panels} />);
      expect(screen.queryByTestId('verse-result')).toBeNull();
      expect(screen.queryByText(EMPTY)).toBeNull();
      for (const p of gamePanels) {
        if (p.id !== last) await delayed.deliver(p.id);
        expect(screen.queryByTestId('verse-result')).toBeNull();
        expect(screen.queryByText(EMPTY)).toBeNull();
      }
      await delayed.deliver(last);
      if (locked) await showsResult();
      else expect(screen.getByText(EMPTY)).toBeInTheDocument();
    });
  });

  it('after a reload during the bonus round, never shows the card before the bonus round', async () => {
    await lock();
    await db.set(gameStatusPath(EVENT, 'bonus'), 'running');
    const delayed = delayedDb();
    const { container } = render(<GameArea team={team1} eventId={EVENT} db={delayed.db} panels={panels} />);
    let flashed = false;
    const observer = new MutationObserver(() => {
      if (container.querySelector('[data-testid="verse-result"]') || container.textContent?.includes(EMPTY)) flashed = true;
    });
    observer.observe(container, { childList: true, subtree: true, characterData: true });
    for (const p of [...gamePanels].reverse()) {
      if (p.id !== 'bonus') {
        await delayed.deliver(p.id);
        expect(screen.queryByTestId('verse-result')).toBeNull();
        expect(screen.queryByText(EMPTY)).toBeNull();
      }
    }
    await delayed.deliver('bonus');
    onlyGame('bonus');
    await new Promise((resolve) => setTimeout(resolve, 0));
    observer.disconnect();
    expect(flashed).toBe(false);
  });

  it('keeps the verse in Score history while another game is open, with the answer or no answer', async () => {
    await lock();
    const log = await db.get<ScoreLogMap>(base + '/scoreLog');
    const team2: WithId<Team> = { ...makeTeam(2), id: 't2' };
    render(
      <>
        <div data-testid="phone-1">
          <ScoreHistory db={db} eventId={EVENT} teamId={team1.id} scoreLog={log} />
        </div>
        <div data-testid="phone-2">
          <ScoreHistory db={db} eventId={EVENT} teamId={team2.id} scoreLog={log} />
        </div>
      </>,
    );
    await setStatus('bonus', 'running');
    const first = screen.getByTestId('phone-1');
    const second = screen.getByTestId('phone-2');
    expect(first.querySelector('[data-testid="score-group-verse"]')).toHaveTextContent('Your answer: Ruth 1:1');
    expect(first.querySelector('[data-testid="score-group-verse"]')).toHaveTextContent('+10');
    expect(second.querySelector('[data-testid="score-group-verse"]')).toHaveTextContent(/no answer/i);
  });
});
