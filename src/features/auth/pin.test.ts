import { beforeEach, describe, expect, it } from 'vitest';
import { clearUnlocked, hashPin, isUnlockedFor, isValidPin, markUnlocked, verifyPin } from './pin';

describe('PIN hashing', () => {
  it('computes the SHA-256 hex digest of the PIN', async () => {
    // Known SHA-256 of "1234".
    expect(await hashPin('1234')).toBe('03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4');
    expect(await hashPin('0000')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives different hashes for different PINs and never returns the plain PIN', async () => {
    const a = await hashPin('1234');
    const b = await hashPin('1235');
    expect(a).not.toBe(b);
    expect(a).not.toContain('1234');
  });

  it('verifies a PIN against its stored hash', async () => {
    const hash = await hashPin('4821');
    expect(await verifyPin('4821', hash)).toBe(true);
    expect(await verifyPin('4822', hash)).toBe(false);
    expect(await verifyPin('4821', '')).toBe(false);
    expect(await verifyPin('4821', null)).toBe(false);
  });

  it('accepts only PINs of at least 4 digits', () => {
    expect(isValidPin('1234')).toBe(true);
    expect(isValidPin('123456')).toBe(true);
    expect(isValidPin('123')).toBe(false);
    expect(isValidPin('12a4')).toBe(false);
    expect(isValidPin('')).toBe(false);
  });
});

describe('session unlock state', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('is locked until marked unlocked, and only for the same hash', async () => {
    const hash = await hashPin('1234');
    expect(isUnlockedFor(hash)).toBe(false);
    markUnlocked(hash);
    expect(isUnlockedFor(hash)).toBe(true);
    expect(isUnlockedFor(await hashPin('9999'))).toBe(false);
    expect(isUnlockedFor('')).toBe(false);
    clearUnlocked();
    expect(isUnlockedFor(hash)).toBe(false);
  });

  it('never stores the plain PIN', async () => {
    markUnlocked(await hashPin('1234'));
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('"1234"');
  });
});
