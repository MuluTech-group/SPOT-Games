import { useState } from 'react';
import type { Db } from '../../lib/db/types';
import { BONUS_PLACES, readBonusPlaces, type BonusPlaces } from '../../lib/domain/bonusRound';
import type { Settings } from '../../lib/domain/types';
import { settingsPath } from '../auth/settingsStore';

/** Which ties the bonus round decides: the top 5 places, or only the top 3. */
export function BonusPlacesChoice({ db, eventId, settings }: { db: Db; eventId: string; settings: Settings }) {
  const [error, setError] = useState<string | null>(null);
  const current = readBonusPlaces(settings.bonusPlaces);

  async function save(value: BonusPlaces) {
    try {
      await db.update(settingsPath(eventId), { bonusPlaces: value });
      setError(null);
    } catch (e) {
      setError('Could not save: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  return (
    <div role="radiogroup" aria-labelledby="bonus-places-title">
      {BONUS_PLACES.map((n) => (
        <label key={n} className="settings-check">
          <input type="radio" name="bonus-places" checked={current === n} onChange={() => void save(n)} />
          Top {n}
        </label>
      ))}
      <p className="muted">
        Teams tied for one of these places after Family Feud are called to the bonus round by themselves. A change counts
        right away, but not for a round that is running.
      </p>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
