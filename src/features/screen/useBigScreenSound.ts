import { useCallback, useEffect, useRef } from 'react';
import type { Db } from '../../lib/db/types';
import { SOUND_BLOCKED_EVERY_MS, soundBlockedPath, type PlayTone } from '../../lib/domain/timerSound';

type AudioCtor = new () => AudioContext;

function audioCtor(): AudioCtor | null {
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** A mouse counts from pointerdown, a finger only when it leaves the screen (pointerup, click). */
const FIRST_USE = ['pointerdown', 'pointerup', 'click', 'keydown'] as const;

/**
 * The sound of the big screen (#266). Browsers allow sound only after a tap or a key press on the
 * page: the PIN sign-in counts, and else the first tap or key press turns it on. Guests see nothing.
 * While the browser blocks the sound, the host pages are told. Never throws.
 */
export function useBigScreenSound(db: Db, eventId: string, on: boolean): PlayTone {
  const audio = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!on) return;
    let ctx: AudioContext;
    try {
      const Ctor = audioCtor();
      if (!Ctor) return;
      ctx = new Ctor();
    } catch {
      return; // No audio in this browser: the timer works without it.
    }
    audio.current = ctx;
    let told = false;
    const tell = (blocked: boolean) => {
      if (!blocked && !told) return;
      told = blocked;
      db.set(soundBlockedPath(eventId), blocked ? db.now() : null).catch(() => undefined);
    };
    const wake = () => {
      if (ctx.state !== 'running') ctx.resume().catch(() => undefined);
    };
    const check = () => tell(ctx.state !== 'running');
    wake();
    // A moment for the browser to start the sound by itself.
    const first = window.setTimeout(check, 1000);
    const timer = window.setInterval(check, SOUND_BLOCKED_EVERY_MS);
    ctx.addEventListener?.('statechange', check);
    for (const type of FIRST_USE) window.addEventListener(type, wake);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      ctx.removeEventListener?.('statechange', check);
      for (const type of FIRST_USE) window.removeEventListener(type, wake);
      tell(false);
      audio.current = null;
      ctx.close?.().catch(() => undefined);
    };
  }, [db, eventId, on]);

  return useCallback((freq, seconds, volume) => {
    const ctx = audio.current;
    if (!ctx || ctx.state !== 'running') return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime;
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + seconds + 0.02);
    } catch {
      // The timer keeps working silently.
    }
  }, []);
}
