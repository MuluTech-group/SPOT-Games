import type { GamePanelEntry } from './GameArea';
import DemoPanel, { DEMO_GAME_ID } from './DemoPanel';
import VersePanel, { VERSE_GAME_ID } from '../verse-panel';
import VerseResult from '../verse-panel/VerseResult';
import BonusPanel from '../bonus-panel';
import { isBonusOnPhones } from '../bonus-host/bonusData';
import EmojiPanel from '../emoji-panel';
import FamilyFeudPanel from '../family-feud-panel';
import { HOW_TO_PLAY } from './howToPlay';

/**
 * Registry of game panels on the leader page.
 * Keep one entry per line, sorted alphabetically by id, so later game tickets
 * only add their own line. Every game needs its How to Play steps.
 */
export const gamePanels: GamePanelEntry[] = [
  { id: 'bonus', label: 'Bonus round', Panel: BonusPanel, isOpen: isBonusOnPhones, ownHowToPlay: true, howToPlay: HOW_TO_PLAY.bonus },
  { id: DEMO_GAME_ID, label: 'Demo game', Panel: DemoPanel, howToPlay: HOW_TO_PLAY.demo },
  { id: 'emoji', label: 'Emoji Bible Puzzles', Panel: EmojiPanel, howToPlay: HOW_TO_PLAY.emoji },
  { id: 'family-feud', label: 'Family Feud', Panel: FamilyFeudPanel, howToPlay: HOW_TO_PLAY.familyFeud },
  { id: VERSE_GAME_ID, label: 'Unscramble the verse', Panel: VersePanel, WhenClosed: VerseResult, howToPlay: HOW_TO_PLAY.verse },
];
