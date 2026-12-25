import { describe, expect, it } from 'vitest';
import { emulatorRequested, eventIdFromSearch } from './emulator';

describe('emulator switch', () => {
  it('is on only when requested and not in a Netlify build', () => {
    expect(emulatorRequested({ VITE_USE_FIREBASE_EMULATOR: '1' }, false)).toBe(true);
    expect(emulatorRequested({ VITE_USE_FIREBASE_EMULATOR: '1' }, true)).toBe(false);
    expect(emulatorRequested({}, false)).toBe(false);
    expect(emulatorRequested({ VITE_USE_FIREBASE_EMULATOR: 'true' }, false)).toBe(false);
  });

  it('reads a safe event id from the address', () => {
    expect(eventIdFromSearch('?event=e2e-1_A')).toBe('e2e-1_A');
    expect(eventIdFromSearch('?event=../bad')).toBe('');
    expect(eventIdFromSearch('')).toBe('');
  });
});
