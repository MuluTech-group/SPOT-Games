import { Link } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { useDbValue } from '../board/useBoard';
import { nextStepAfter, nightPlanPath, normalizeNightPlan } from './nightPlanData';

export interface NightPlanBackLinkProps {
  db?: Db;
  eventId?: string;
  currentPath?: string;
}

/** Small link back to /host's Night plan, showing the next step's name. */
export function NightPlanBackLink({ db = appDb, eventId = EVENT_ID, currentPath }: NightPlanBackLinkProps) {
  const raw = useDbValue<unknown>(db, nightPlanPath(eventId));
  const steps = normalizeNightPlan(raw.value);
  const next = nextStepAfter(steps, currentPath);

  return (
    <p className="night-plan-back" data-testid="night-plan-back-link">
      <Link to="/host">Night plan</Link>
      {next ? (
        <>
          {' · Next: '}
          <strong>{next.name}</strong>
        </>
      ) : null}
    </p>
  );
}
