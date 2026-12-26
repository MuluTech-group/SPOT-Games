/**
 * Local Firebase emulator switch for end to end tests (T53, #125).
 *
 * It is on only when the build sets VITE_USE_FIREBASE_EMULATOR=1 AND the build is not a
 * Netlify build. Netlify sets NETLIFY=true while it builds, and vite.config.ts turns that
 * into the constant __NETLIFY_BUILD__, so a deployed site can never point at an emulator.
 */
type Env = Record<string, string | boolean | undefined>;

declare const __NETLIFY_BUILD__: boolean | undefined;

export const EMULATOR_HOST = '127.0.0.1';
export const EMULATOR_DB_PORT = Number((import.meta.env as unknown as Env).VITE_EMULATOR_DB_PORT) || 9000;
export const EMULATOR_AUTH_PORT = Number((import.meta.env as unknown as Env).VITE_EMULATOR_AUTH_PORT) || 9099;

/** Pure check, so tests can cover every combination. */
export function emulatorRequested(env: Env, netlifyBuild: boolean): boolean {
  return !netlifyBuild && env.VITE_USE_FIREBASE_EMULATOR === '1';
}

const netlifyBuild = typeof __NETLIFY_BUILD__ !== 'undefined' && __NETLIFY_BUILD__ === true;

/** True when this build talks to the local Firebase emulators. */
export const USE_EMULATOR = emulatorRequested(import.meta.env as unknown as Env, netlifyBuild);

/**
 * Event id from ?event= in the address, only in an emulator build, so each end to end
 * test can use its own event. Returns '' when there is none or it has bad characters.
 */
export function eventIdFromSearch(search: string): string {
  const id = new URLSearchParams(search).get('event') ?? '';
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : '';
}
