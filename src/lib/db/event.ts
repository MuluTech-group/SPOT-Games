type Env = Record<string, string | boolean | undefined>;

/** Default event id when VITE_EVENT_ID is not set. */
export const DEFAULT_EVENT_ID = 'nye-2026';

/** Returns the active event id. */
export function readEventId(env: Env): string {
  const id = env.VITE_EVENT_ID;
  return typeof id === 'string' && id.trim() ? id.trim() : DEFAULT_EVENT_ID;
}

/** The active event id (VITE_EVENT_ID, default nye-2026). */
export const EVENT_ID = readEventId(import.meta.env as unknown as Env);

/** Path of the active event, e.g. events/nye-2026. */
export function eventPath(sub = '', eventId = EVENT_ID): string {
  return sub ? `events/${eventId}/${sub}` : `events/${eventId}`;
}
