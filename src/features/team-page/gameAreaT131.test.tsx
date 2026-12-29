import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import type { Team } from '../../lib/domain/types';
import type { WithId } from './teamPageData';
import GameArea, { type GamePanelEntry } from './GameArea';
import { gamePanels } from './gamePanels';
import VersePanel from '../verse-panel';
import EmojiPanel from '../emoji-panel';
import FamilyFeudPanel from '../family-feud-panel';
import BonusPanel from '../bonus-panel';
import VerseResult from '../verse-panel/VerseResult';
import { FAKE_VERSES, lockVerse, openVerse } from '../verse-panel/verseData';

// T131 (#323): the play area stands out while a game is open. Fake data only.
const EVENT = 'play-area-test';
const team: WithId<Team> = {
  id: 't1',
  color: 'white',
  number: 1,
  teamNumber: 1,
  packetNumber: 1,
  name: 'Team 1 White',
  code: 'CODE1',
  leaderGuestId: null,
  createdAt: 1,
} as WithId<Team>;

function gameData(id: string, practice: boolean, teamId: string): Record<string, unknown> | string {
  const now = Date.now();
  if (id === 'verse') return { status: 'open' };
  if (id === 'emoji') {
    return {
      status: 'open',
      practice,
      practiceRound: 1,
      currentQuestionId: 'q1',
      opensAt: now - 1000,
      endsAt: now + 120_000,
      question: {
        id: 'q1',
        level: 'easy',
        emojis: '🚢 🦁 🐘 🌈',
        options: { A: 'Fake option A', B: 'Fake option B', C: 'Fake option C', D: 'Fake option D' },
      },
    };
  }
  if (id === 'family-feud') {
    return {
      status: 'open',
      practice,
      practiceRound: 1,
      questionId: 'q1',
      questionText: 'Name a made-up thing',
      boxCount: 4,
      opensAt: now - 1000,
      endsAt: now + 120_000,
    };
  }
  return {
    status: 'running',
    roundId: 'r1',
    practice,
    teamIds: { [teamId]: true },
    onScreen: true,
    opensAt: now - 1000,
    endsAt: now + 120_000,
    questions: [
      {
        question: 'Which made-up animal built a large boat before the rain came?',
        choices: { A: 'Fake option A', B: 'Fake option B', C: 'Fake option C', D: 'Fake option D' },
      },
    ],
  };
}

let db: Db;
let panels: GamePanelEntry[];

beforeEach(() => {
  localStorage.clear();
  db = createMemoryDb();
  const testDb = db;
  const actual: Record<string, GamePanelEntry['Panel']> = {
    verse: (p) => <VersePanel {...p} db={testDb} />,
    emoji: (p) => <EmojiPanel {...p} db={testDb} />,
    'family-feud': (p) => <FamilyFeudPanel {...p} db={testDb} />,
    bonus: (p) => <BonusPanel {...p} db={testDb} />,
  };
  panels = gamePanels.map((entry) => ({ ...entry, Panel: actual[entry.id] ?? entry.Panel }));
});

afterEach(() => cleanup());

async function set(id: string, value: unknown) {
  await act(async () => {
    await db.set('events/' + EVENT + '/games/' + id, value);
  });
}

const area = () => screen.getByRole('region', { name: 'Games' });

const games = [
  { id: 'verse', label: 'Unscramble the verse', practice: false },
  { id: 'emoji', label: 'Emoji Bible Puzzles', practice: false },
  { id: 'emoji', label: 'Emoji Bible Puzzles', practice: true },
  { id: 'family-feud', label: 'Family Feud', practice: false },
  { id: 'family-feud', label: 'Family Feud', practice: true },
  { id: 'bonus', label: 'Bonus round', practice: false },
  { id: 'bonus', label: 'Bonus round', practice: true },
];

describe('GameArea: the play area stands out (T131)', () => {
  it.each(games)('highlights $id (practice: $practice), names it once and calms down when it closes', async ({ id, label, practice }) => {
    render(<GameArea team={team} eventId={EVENT} db={db} panels={panels} />);
    expect(await screen.findByText('No game is open right now.')).toBeInTheDocument();
    expect(area()).not.toHaveClass('game-area--playing');
    expect(area().querySelector('.game-play-title')).toBeNull();

    await set(id, gameData(id, practice, team.id));
    expect(area()).toHaveClass('game-area', 'game-area--playing');
    const title = await screen.findByRole('heading', { name: label, level: 3 });
    expect(title).toHaveClass('game-play-title');
    expect(screen.getAllByText(label, { exact: true })).toHaveLength(1);
    expect(area().querySelectorAll('.game-play-title')).toHaveLength(1);
    // Only a panel without its own title gets one from the play area.
    expect(area().querySelectorAll('.game-slot-title')).toHaveLength(id === 'bonus' ? 1 : 0);
    if (practice) expect(await screen.findByText('Practice, no points')).toBeInTheDocument();

    await set(id, { status: 'closed' });
    expect(area().className).toBe('game-area');
    expect(area().querySelector('.game-play-title')).toBeNull();
    expect(screen.queryByText(label)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Games', level: 2 })).toBeInTheDocument();
    expect(screen.getByText('No game is open right now.')).toBeInTheDocument();
  });

  it.each(['offered', 'running', 'done'])('highlights the bonus round while it is %s', async (status) => {
    await set('bonus', { status, practice: false });
    render(<GameArea team={team} eventId={EVENT} db={db} panels={panels} />);
    expect(await screen.findByRole('heading', { name: 'Bonus round' })).toBeInTheDocument();
    expect(area()).toHaveClass('game-area--playing');
    await set('bonus', { status: 'skipped' });
    expect(area()).not.toHaveClass('game-area--playing');
  });

  it('names every open game once and stays highlighted until the last one closes', async () => {
    await set('verse', { status: 'open' });
    await set('bonus', gameData('bonus', false, team.id));
    render(<GameArea team={team} eventId={EVENT} db={db} panels={panels} />);
    expect(await screen.findByRole('heading', { name: 'Bonus round' })).toBeInTheDocument();
    expect(screen.getAllByText('Bonus round')).toHaveLength(1);
    expect(screen.getAllByText('Unscramble the verse')).toHaveLength(1);
    await set('bonus', { status: 'closed' });
    expect(area()).toHaveClass('game-area--playing');
    await set('verse', { status: 'closed' });
    expect(area()).not.toHaveClass('game-area--playing');
  });

  it('is calm while it shows the result of a closed verse', async () => {
    await db.set('events/' + EVENT + '/content/verse', FAKE_VERSES);
    await openVerse(db, EVENT);
    await lockVerse(db, EVENT);
    const testDb = db;
    panels = panels.map((entry) => (entry.WhenClosed ? { ...entry, WhenClosed: (p) => <VerseResult {...p} db={testDb} /> } : entry));
    render(<GameArea team={team} eventId={EVENT} db={db} panels={panels} />);
    expect(await screen.findByTestId('verse-result')).toBeInTheDocument();
    expect(area().className).toBe('game-area');
    expect(area().querySelector('.game-play-title')).toBeNull();
  });

  it.each([
    { id: 'emoji', status: { open: true }, message: 'Waiting for the next question…', icon: 'clock' },
    { id: 'emoji', status: { status: 'shown', state: 'open' }, message: 'Look at the big screen', icon: 'screen' },
    { id: 'family-feud', status: 'open', message: 'Waiting for the next question…', icon: 'clock' },
    { id: 'family-feud', status: { status: 'shown', state: 'open' }, message: 'Look at the big screen', icon: 'screen' },
    { id: 'bonus', status: 'offered', message: 'Bonus round: watch the big screen!', icon: 'screen' },
  ].flatMap((c) => [{ ...c, practice: false }, { ...c, practice: true }]))(
    'shows "$message" as a card with an icon in $id (practice: $practice)',
    async ({ id, status, message, icon, practice }) => {
      await set(id, { status, practice });
      render(<GameArea team={team} eventId={EVENT} db={db} panels={panels} />);
      const text = await screen.findByText(message);
      const card = text.closest('.game-waiting');
      expect(card).not.toBeNull();
      expect(card).toHaveTextContent(message);
      const svg = card!.querySelector('svg');
      expect(svg).toHaveAttribute('data-icon', icon);
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    },
  );
});
