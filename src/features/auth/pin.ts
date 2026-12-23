/**
 * Staff PIN helpers: validation, SHA-256 hashing via Web Crypto, and the
 * per-browser-session unlocked state. The plain PIN is never stored.
 */

/** Minimum length of a staff PIN. */
export const MIN_PIN_LENGTH = 4;

/** sessionStorage key holding the hash of the PIN that unlocked this session. */
export const UNLOCK_STORAGE_KEY = 'spot-games.staffUnlocked';

/** Delay after a wrong PIN before the next try is allowed (ms). */
export const WRONG_PIN_DELAY_MS = 1000;

/** True when the PIN is at least {@link MIN_PIN_LENGTH} digits. */
export function isValidPin(pin: string): boolean {
  return new RegExp('^\\d{' + MIN_PIN_LENGTH + ',}$').test(pin);
}

/** SHA-256 hex digest of the PIN, computed with Web Crypto. */
export async function hashPin(pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(pin);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** True when the PIN's hash equals the stored hash (and a hash is stored). */
export async function verifyPin(pin: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!storedHash) return false;
  return (await hashPin(pin)) === storedHash.toLowerCase();
}

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Remembers in this browser session that the given PIN hash was unlocked. */
export function markUnlocked(hash: string): void {
  try {
    storage()?.setItem(UNLOCK_STORAGE_KEY, hash);
  } catch {
    /* storage unavailable: the unlock only lasts while the page is open */
  }
}

/** True when this browser session was unlocked with the current PIN hash. */
export function isUnlockedFor(hash: string | null | undefined): boolean {
  if (!hash) return false;
  try {
    return storage()?.getItem(UNLOCK_STORAGE_KEY) === hash;
  } catch {
    return false;
  }
}

/** Locks this browser session again. */
export function clearUnlocked(): void {
  try {
    storage()?.removeItem(UNLOCK_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
