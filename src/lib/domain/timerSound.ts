import { createContext } from 'react';
import { eventPath } from '../db/event';

/** settings/timerSound: the timer sound of the big screen. On unless staff switched it off (#266). */
export function readTimerSound(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object') return true;
  return (settings as { timerSound?: unknown }).timerSound !== false;
}

/**
 * display/soundBlockedAt: the big screen writes the time here now and then while the browser blocks
 * its sound, and clears it when the sound works. The host pages then ask for one click.
 */
export const soundBlockedPath = (eventId: string) => eventPath('display/soundBlockedAt', eventId);

/** How often a big screen without sound says so. */
export const SOUND_BLOCKED_EVERY_MS = 20_000;

/** An older note is from a big screen that was closed. */
export function isSoundBlocked(raw: unknown, now: number): boolean {
  return typeof raw === 'number' && now - raw < SOUND_BLOCKED_EVERY_MS * 2.5;
}

/** Plays a short tone. */
export type PlayTone = (freq: number, seconds: number, volume: number) => void;

/** Given by the big screen (/screen) only, so a host page or a phone never makes a sound. */
export const TimerSoundContext = createContext<PlayTone | null>(null);
