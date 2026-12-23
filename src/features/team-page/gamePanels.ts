import type { GamePanelEntry } from './GameArea';
import DemoPanel, { DEMO_GAME_ID } from './DemoPanel';
import VersePanel, { VERSE_GAME_ID } from '../verse-panel';
import EmojiPanel from '../emoji-panel';
import FamilyFeudPanel from '../family-feud-panel';

/**
 * Registry of game panels on the leader page.
 * Keep one entry per line, sorted alphabetically by id, so later game tickets
 * only add their own line.
 */
export const gamePanels: GamePanelEntry[] = [
  { id: DEMO_GAME_ID, label: 'Demo game', Panel: DemoPanel },
  { id: 'emoji', label: 'Emoji Bible Puzzles', Panel: EmojiPanel },
  { id: 'family-feud', label: 'Family Feud', Panel: FamilyFeudPanel },
  { id: VERSE_GAME_ID, label: 'Scrambled verse', Panel: VersePanel },
];
