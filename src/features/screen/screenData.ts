import { phaseOf as emojiPhaseOf } from '../emoji-host/emojiData';
import { phaseOf as feudPhaseOf } from '../family-feud-host/feudData';
import { versePhaseOf } from '../verse-panel/verseData';
import { readBonusState } from '../bonus-host/bonusData';
import { normalizePublic } from '../winners/winnersData';

/** What the host chose for the big screen, stored at /events/{eventId}/display/screen. */
export type ScreenMode = 'automatic' | 'leaderboard' | 'blank' | 'welcome';

export const SCREEN_MODES: readonly ScreenMode[] = ['automatic', 'leaderboard', 'welcome', 'blank'];

export const SCREEN_MODE_LABELS: Record<ScreenMode, string> = {
  automatic: 'Automatic',
  leaderboard: 'Leaderboard',
  blank: 'Blank',
  welcome: 'Welcome',
};

/** What the /screen page shows. */
export type ScreenView = 'bonus' | 'emoji' | 'family-feud' | 'verse' | 'winners' | 'leaderboard' | 'blank' | 'welcome';

export const OFFLINE_BADGE_TEXT = 'Offline';

/** Reads display/screen. Anything missing or unknown means Automatic. */
export function normalizeScreenMode(raw: unknown): ScreenMode {
  return raw === 'leaderboard' || raw === 'blank' || raw === 'welcome' ? raw : 'automatic';
}

/** Inputs of the Automatic choice, as stored in the database. */
export interface AutomaticInputs {
  emojiStatus: unknown;
  feudStatus: unknown;
  verseStatus: unknown;
  winners: unknown;
  /** Everything at games/bonus. */
  bonus?: unknown;
}

/**
 * Automatic choice:
 * 1. the bonus round while it runs;
 * 2. the projector view of the game that is open now: emoji, then Family Feud, then the verse;
 * 3. during the winners ceremony, the winners screen;
 * 4. the bonus round before its start and after it, while the host shows it;
 * 5. otherwise the leaderboard.
 * Emoji and Family Feud count as open while open, locked or revealed.
 */
export function automaticView(inputs: AutomaticInputs): ScreenView {
  const bonus = readBonusState(inputs.bonus);
  if (bonus.status === 'running') return 'bonus';
  if (emojiPhaseOf(inputs.emojiStatus) !== 'closed') return 'emoji';
  if (feudPhaseOf(inputs.feudStatus) !== 'closed') return 'family-feud';
  if (versePhaseOf(inputs.verseStatus) === 'open') return 'verse';
  if (normalizePublic(inputs.winners as Parameters<typeof normalizePublic>[0]).step !== 'idle') return 'winners';
  if (bonus.onScreen && (bonus.status === 'offered' || bonus.status === 'done')) return 'bonus';
  return 'leaderboard';
}

/** The manual choice (Leaderboard or Blank) wins over Automatic. */
export function resolveScreenView(mode: ScreenMode, inputs: AutomaticInputs): ScreenView {
  if (mode === 'leaderboard') return 'leaderboard';
  if (mode === 'blank') return 'blank';
  if (mode === 'welcome') return 'welcome';
  return automaticView(inputs);
}

/** How long the leaderboard and then the QR code for lost pages stay on the big screen (#264). */
export const LEADERBOARD_MS = 24_000;
export const LEADERBOARD_QR_MS = 8_000;
