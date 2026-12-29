import type { GamePanelEntry } from './GameArea';
import DemoPanel, { DEMO_GAME_ID } from './DemoPanel';
import VersePanel, { VERSE_GAME_ID } from '../verse-panel';
import VerseResult from '../verse-panel/VerseResult';
import { versePhaseOf } from '../verse-panel/verseData';
import BonusPanel from '../bonus-panel';
import { isBonusOnPhones } from '../bonus-host/bonusData';
import EmojiPanel from '../emoji-panel';
import FamilyFeudPanel from '../family-feud-panel';

/**
 * Registry of game panels on the leader page.
 * Keep one entry per line, sorted alphabetically by id, so later game tickets
 * only add their own line. The steps of every game are in howToPlay.ts.
 */
export const gamePanels: GamePanelEntry[] = [
  { id: 'bonus', label: 'Bonus round', Panel: BonusPanel, isOpen: isBonusOnPhones },
  { id: DEMO_GAME_ID, label: 'Demo game', Panel: DemoPanel, hasOwnTitle: true },
  { id: 'emoji', label: 'Emoji Bible Puzzles', Panel: EmojiPanel, hasOwnTitle: true },
  { id: 'family-feud', label: 'Family Feud', Panel: FamilyFeudPanel, hasOwnTitle: true },
  { id: VERSE_GAME_ID, label: 'Unscramble the verse', Panel: VersePanel, hasOwnTitle: true, WhenClosed: VerseResult, hasClosedContent: (status) => versePhaseOf(status) === 'locked' },
];
