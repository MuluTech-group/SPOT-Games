import { useEffect } from 'react';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { useDbValue } from '../team-page/useDbValue';
import {
  closeEarlyArrival,
  earlyArrivalCloseDone,
  earlyArrivalPath,
  type EarlyArrivalCloseRecord,
} from '../../lib/domain/teams';
import { effectivePhase, emojiGamePath, isPractice, normalizeGameState, type EmojiGameState } from './emojiData';

/**
 * True once Game 1 (Emoji) has started for real. Practice does not count.
 * A real question that was revealed, or that is closed early, also counts, so
 * the check still works later in the game and after it ends.
 */
export function realGameOneStarted(
  raw: (Partial<EmojiGameState> & { practice?: unknown; opensAt?: unknown }) | null | undefined,
  revealed: Record<string, unknown> | null | undefined,
  now: number,
): boolean {
  if (revealed && Object.values(revealed).some((v) => v === true)) return true;
  if (!raw || typeof raw !== 'object') return false;
  if (isPractice(raw)) return false;
  const state = normalizeGameState(raw);
  if (effectivePhase(state, now) !== 'closed') return true;
  // Closed early: answers were opened and then closed before the reveal.
  return state.opensAt !== null;
}

/**
 * Finishes closing early arrival when Game 1 started but the close did not
 * finish, for example because the host's device lost its connection right after
 * Start. It runs when early arrival is not closed yet although Game 1 started,
 * or when it closed but its points were not all written (`done` missing).
 * `closeEarlyArrival` writes each entry once with a fixed id, so it does no harm
 * when two host devices do it.
 */
export function useEarlyArrivalClose(db: Db, eventId: string): void {
  const early = useDbValue<EarlyArrivalCloseRecord>(db, earlyArrivalPath(eventId));
  const game = useDbValue<Partial<EmojiGameState>>(db, emojiGamePath(eventId));
  const revealed = useDbValue<Record<string, unknown>>(db, eventPath('games/emoji/revealed', eventId));
  const done = earlyArrivalCloseDone(early.value);
  const closed = early.value?.closedAt != null;
  const started = realGameOneStarted(game.value, revealed.value, db.now());
  const loaded = early.loaded && game.loaded && revealed.loaded;
  const unfinished = loaded && !done && (closed || started);
  useEffect(() => {
    if (!unfinished) return;
    const retry = () => void closeEarlyArrival(db, eventId).catch(() => undefined);
    retry();
    const timer = window.setInterval(retry, 5000);
    return () => window.clearInterval(timer);
  }, [db, eventId, unfinished]);
}
