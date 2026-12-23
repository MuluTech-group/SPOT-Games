import { EVENT_ID } from '../../lib/db/event';
import { isDemoMode } from '../../lib/db';

/** Event ids (VITE_EVENT_ID) where rehearsal mode may run. */
export const REHEARSAL_EVENT_IDS: readonly string[] = ['dev', 'test'];

export interface RehearsalEnv {
  /** The active event id (VITE_EVENT_ID). */
  eventId: string;
  /** True in DEMO MODE (no Firebase config, in-memory data). */
  isDemoMode: boolean;
}

/** The environment of the running app. */
export function currentRehearsalEnv(): RehearsalEnv {
  return { eventId: EVENT_ID, isDemoMode };
}

/**
 * Rehearsal mode is only for non-production: allowed when VITE_EVENT_ID is
 * "dev" or "test", or in DEMO MODE. Everywhere else the page shows
 * "Not available" and nothing is written.
 */
export function isRehearsalAllowed(env: RehearsalEnv = currentRehearsalEnv()): boolean {
  if (env.isDemoMode) return true;
  const id = typeof env.eventId === 'string' ? env.eventId.trim().toLowerCase() : '';
  return REHEARSAL_EVENT_IDS.includes(id);
}
