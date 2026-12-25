import { useState } from 'react';
import { eventPath } from '../../lib/db/event';
import type { Db } from '../../lib/db/types';
import { readComebackCount, readComebackEnabled } from './comeback';

export function ComebackSwitch({
  db,
  eventId,
  settings,
}: {
  db: Db;
  eventId: string;
  settings: unknown;
}) {
  const [error, setError] = useState<string | null>(null);
  const on = readComebackEnabled(settings);
  const count = readComebackCount(settings);

  async function save(value: boolean) {
    try {
      await db.update(eventPath('settings', eventId), { comebackQuestions: value });
      setError(null);
    } catch (e) {
      setError('Could not save: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  return (
    <div className="comeback-switch" data-testid="comeback-switch">
      <label className="settings-check">
        <input
          type="checkbox"
          role="switch"
          checked={on}
          onChange={(e) => void save(e.target.checked)}
          data-testid="comeback-toggle"
        />
        Comeback questions
      </label>
      <p className="muted">
        Off by default. When on, teams in the bottom half get double points on the last {count} Family Feud questions.
        A change counts from the next question.
      </p>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
