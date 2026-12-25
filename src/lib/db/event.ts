import { USE_EMULATOR, eventIdFromSearch } from './emulator';

type Env = Record<string, string | boolean | undefined>;

/** Default event id when VITE_EVENT_ID is not set. */
export const DEFAULT_EVENT_ID = 'nye-2026';

/** Returns the active event id. */
export function readEventId(env: Env): string {
  const id = env.VITE_EVENT_ID;
  return typeof id === 'string' && id.trim() ? id.trim() : DEFAULT_EVENT_ID;
}

/** The active event id (VITE_EVENT_ID, default nye-2026). */
const EVENT_KEY = 'spot-e2e-event';

function activeEventId(): string {
  if (USE_EMULATOR && typeof window !== 'undefined' && window.location) {
    // ?event= wins and is remembered for this tab, so links inside the app keep the same event.
    const fromUrl = eventIdFromSearch(window.location.search);
    try {
      if (fromUrl) {
        window.sessionStorage.setItem(EVENT_KEY, fromUrl);
        return fromUrl;
      }
      const saved = window.sessionStorage.getItem(EVENT_KEY) ?? '';
      if (/^[A-Za-z0-9_-]{1,64}$/.test(saved)) return saved;
    } catch {
      if (fromUrl) return fromUrl;
    }
  }
  return readEventId(import.meta.env as unknown as Env);
}

/** The active event id (VITE_EVENT_ID, default nye-2026; ?event= only in an emulator build). */
export const EVENT_ID = activeEventId();

/** Path of the active event, e.g. events/nye-2026. */
export function eventPath(sub = '', eventId = EVENT_ID): string {
  return sub ? `events/${eventId}/${sub}` : `events/${eventId}`;
}
