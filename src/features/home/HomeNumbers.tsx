import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { isStaffMode, useStaffSignedIn } from '../../lib/db/staffAuth';
import type { Settings } from '../../lib/domain/types';
import { Icon, type IconName } from '../../components/Icon';
import { isUnlockedFor } from '../auth/pin';
import { useDbValue } from '../board/useBoard';
import { countChosenQuestions, countGames } from './homeData';
import type { HomeScores } from './useHomeScores';

interface NumbersProps {
  db: Db;
  eventId: string;
  settings: Settings | null;
  scores: HomeScores;
}

/** Four number tiles. "Points given" is left out while the scores are hidden. */
export default function HomeNumbers({ db, eventId, settings, scores }: NumbersProps) {
  const staffSignedIn = useStaffSignedIn();
  const staff = isStaffMode() ? staffSignedIn : isUnlockedFor(settings?.staffPinHash);

  return (
    <dl className="home-numbers" aria-label="Numbers of tonight">
      <NumberTile id="teams" label="Teams" icon="users" tone="blue" value={scores.teamCount} />
      <NumberTile id="games" label="Games" icon="smile" tone="green" value={countGames(settings)} />
      {staff ? (
        <QuestionsTile db={db} eventId={eventId} />
      ) : (
        <NumberTile id="questions" label="Questions" icon="help" tone="amber" value={null} note="Staff only" />
      )}
      {scores.hidden ? null : (
        <NumberTile
          id="points"
          label="Points given"
          icon="bars"
          tone="purple"
          value={scores.rows ? scores.rows.reduce((sum, row) => sum + row.total, 0) : null}
        />
      )}
    </dl>
  );
}

/** Mounted only for signed-in staff: the questions hold the answers, so nobody else loads them. */
function QuestionsTile({ db, eventId }: { db: Db; eventId: string }) {
  const emoji = useDbValue<unknown>(db, eventPath('content/emoji', eventId));
  const feud = useDbValue<unknown>(db, eventPath('content/feud', eventId));
  const value = emoji.loaded && feud.loaded ? countChosenQuestions(emoji.value, feud.value) : null;
  return <NumberTile id="questions" label="Questions" icon="help" tone="amber" value={value} />;
}

interface NumberTileProps {
  id: string;
  label: string;
  icon: IconName;
  tone: 'blue' | 'green' | 'amber' | 'purple';
  /** Null shows "-": not read yet. */
  value: number | null;
  /** Shown in place of the number. */
  note?: string;
}

function NumberTile({ id, label, icon, tone, value, note }: NumberTileProps) {
  return (
    <div className={'home-number home-tile-' + tone} data-testid={'home-number-' + id} >
      <Icon name={icon} size={30} />
      <dt>{label}</dt>
      <dd className={note ? 'home-number-note' : undefined}>{note ?? value ?? '-'}</dd>
    </div>
  );
}
