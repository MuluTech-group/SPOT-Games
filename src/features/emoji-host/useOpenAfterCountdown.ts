import { useEffect, useRef } from 'react';
import type { Db } from '../../lib/db/types';
import { useOnline } from '../team-page/useDbValue';
import { openAfterCountdown } from './emojiGame';
import type { EmojiGameState } from './emojiData';

/**
 * #247: when the 5 second countdown of "Start game" or "Start practice" ends while this host
 * page is open and online, the question opens by itself, with its full time.
 * Only a countdown that this page saw running counts. If the page was opened (or reloaded)
 * after the countdown ended, or it was offline when the countdown ended, nothing is opened
 * and the host gets the fallback "Start answers" button.
 */
export function useOpenAfterCountdown(
  db: Db,
  eventId: string,
  state: Pick<EmojiGameState, 'status' | 'countdownEndsAt'>,
  now: number,
): void {
  const online = useOnline(db);
  const watched = useRef<number | null>(null);
  const handled = useRef<number | null>(null);
  const { status, countdownEndsAt } = state;
  useEffect(() => {
    if (status !== 'countdown' || countdownEndsAt === null) return;
    if (now < countdownEndsAt) {
      if (online) watched.current = countdownEndsAt;
      else if (watched.current === countdownEndsAt) watched.current = null;
      return;
    }
    if (handled.current === countdownEndsAt) return;
    handled.current = countdownEndsAt;
    if (watched.current !== countdownEndsAt || !online) return;
    void openAfterCountdown(db, eventId, db.now()).catch(() => undefined);
  }, [db, eventId, status, countdownEndsAt, now, online]);
}
