import { useState } from 'react';
import { eventPath } from '../../lib/db/event';
import type { Db } from '../../lib/db/types';
import { readTimerSound } from '../../lib/domain/timerSound';

export function TimerSoundSwitch({ db, eventId, settings }: { db: Db; eventId: string; settings: unknown }) {
  const [error, setError] = useState<string | null>(null);

  async function save(value: boolean) {
    try {
      await db.update(eventPath('settings', eventId), { timerSound: value });
      setError(null);
    } catch (e) {
      setError('Could not save: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  return (
    <div>
      <label className="settings-check">
        <input
          type="checkbox"
          role="switch"
          checked={readTimerSound(settings)}
          onChange={(e) => void save(e.target.checked)}
          data-testid="timer-sound-toggle"
        />
        Timer sound on the big screen
      </label>
      <p className="muted">
        A soft tick in the last 5 seconds and one tone at the end. Only the big screen makes a sound, never the host page
        or a phone.
      </p>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
