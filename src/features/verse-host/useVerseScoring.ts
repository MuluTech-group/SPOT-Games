import { useEffect } from 'react';
import type { Db } from '../../lib/db/types';
import { useDbValue } from '../team-page/useDbValue';
import { scoreVerse, verseGamePath, versePhaseOf } from '../verse-panel/verseData';

/**
 * Finishes the scoring when the verse is locked but has no points yet, for
 * example because the host's device lost its connection right after Start.
 * Every device gets the same result, so it does no harm when two of them do it.
 */
export function useVerseScoring(db: Db, eventId: string): void {
  const game = useDbValue<{ status?: unknown; scored?: unknown }>(db, verseGamePath(eventId)).value;
  const unfinished = versePhaseOf(game?.status) === 'locked' && game?.scored !== true;
  useEffect(() => {
    if (!unfinished) return;
    const retry = () => void scoreVerse(db, eventId).catch(() => undefined);
    retry();
    const timer = window.setInterval(retry, 5000);
    return () => window.clearInterval(timer);
  }, [db, eventId, unfinished]);
}
