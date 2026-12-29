import { useDbValue } from '../features/team-page/useDbValue';
import type { Db } from '../lib/db/types';
import { useNow } from '../lib/db/useNow';
import { isSoundBlocked, soundBlockedPath } from '../lib/domain/timerSound';

/** Host pages: the browser of the big screen blocks the timer sound until somebody clicks there. */
export function SoundBlockedNotice({ db, eventId }: { db: Db; eventId: string }) {
  const at = useDbValue<unknown>(db, soundBlockedPath(eventId)).value;
  const now = useNow(db, 1000);
  if (!isSoundBlocked(at, now)) return null;
  return (
    <p className="sound-blocked-notice" role="status" data-testid="sound-blocked">
      The big screen has no sound yet. Click once on the big screen.
    </p>
  );
}
