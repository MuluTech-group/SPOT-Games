import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SoundBlockedNotice } from '../../components/SoundBlockedNotice';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { isSoundBlocked, readTimerSound, soundBlockedPath } from '../../lib/domain/timerSound';
import { TimerSoundSwitch } from '../settings/TimerSoundSwitch';
import { useBigScreenSound } from './useBigScreenSound';

const EVENT = 'sound-test';
let db: Db;
let contexts: FakeCtx[];
let tones: number;

/** A browser that allows sound only after a tap or a key press. */
class FakeCtx extends EventTarget {
  state = 'suspended';
  currentTime = 0;
  destination = {};
  allowed = false;
  constructor() {
    super();
    contexts.push(this);
  }
  resume() {
    if (this.allowed) {
      this.state = 'running';
      this.dispatchEvent(new Event('statechange'));
    }
    return Promise.resolve();
  }
  close() {
    return Promise.resolve();
  }
  createOscillator() {
    return { type: '', frequency: { value: 0 }, connect() {}, start: () => void tones++, stop() {} };
  }
  createGain() {
    return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
  }
}

beforeEach(() => {
  db = createMemoryDb();
  contexts = [];
  tones = 0;
  vi.stubGlobal('AudioContext', FakeCtx);
});
afterEach(() => vi.unstubAllGlobals());

const blocked = () => db.get<number>(soundBlockedPath(EVENT));

describe('timer sound of the big screen (#266)', () => {
  it('is on without the setting, and off only when switched off', () => {
    for (const s of [null, {}, { timerSound: true }]) expect(readTimerSound(s)).toBe(true);
    expect(readTimerSound({ timerSound: false })).toBe(false);
    expect(isSoundBlocked(1000, 2000)).toBe(true);
    expect(isSoundBlocked(1000, 100_000)).toBe(false);
    expect(isSoundBlocked(null, 0)).toBe(false);
  });

  it('tells the host while the browser blocks it, and the first tap turns it on', async () => {
    render(<SoundBlockedNotice db={db} eventId={EVENT} />);
    const { result } = renderHook(() => useBigScreenSound(db, EVENT, true));
    act(() => result.current(440, 0.1, 0.1));
    expect(tones).toBe(0);
    expect(await screen.findByTestId('sound-blocked', {}, { timeout: 3000 })).toHaveTextContent(
      'The big screen has no sound yet. Click once on the big screen.',
    );
    contexts[0].allowed = true;
    act(() => void fireEvent.pointerDown(window));
    await waitFor(() => expect(screen.queryByTestId('sound-blocked')).toBeNull());
    expect(await blocked()).toBeNull();
    act(() => result.current(440, 0.1, 0.1));
    expect(tones).toBe(1);
  });

  it.each(['pointerDown', 'pointerUp', 'click', 'keyDown'] as const)('one %s is enough, a finger counts when it leaves the screen', async (type) => {
    const { result } = renderHook(() => useBigScreenSound(db, EVENT, true));
    contexts[0].allowed = true;
    act(() => void fireEvent[type](window));
    await waitFor(() => {
      act(() => result.current(440, 0.1, 0.1));
      expect(tones).toBeGreaterThan(0);
    });
  });

  it('is silent when switched off, also while the screen is open, and clears the note', async () => {
    const { result, rerender } = renderHook(({ on }) => useBigScreenSound(db, EVENT, on), { initialProps: { on: true } });
    await waitFor(async () => expect(await blocked()).toEqual(expect.any(Number)), { timeout: 3000 });
    rerender({ on: false });
    await waitFor(async () => expect(await blocked()).toBeNull());
    act(() => result.current(440, 0.1, 0.1));
    expect(tones).toBe(0);
    expect(contexts).toHaveLength(1);
  });

  it('never breaks without audio in the browser', () => {
    for (const ctor of [undefined, class { constructor() { throw new Error('blocked'); } }]) {
      vi.stubGlobal('AudioContext', ctor);
      const { result, unmount } = renderHook(() => useBigScreenSound(db, EVENT, true));
      expect(() => result.current(440, 0.1, 0.1)).not.toThrow();
      unmount();
    }
  });

  it('has a switch in the settings', async () => {
    render(<TimerSoundSwitch db={db} eventId={EVENT} settings={null} />);
    const toggle = screen.getByRole('switch', { name: 'Timer sound on the big screen' });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(await db.get('events/' + EVENT + '/settings/timerSound')).toBe(false);
  });
});
