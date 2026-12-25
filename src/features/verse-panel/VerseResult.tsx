import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { scoreLogPath } from '../../lib/domain/score';
import type { ScoreEntry } from '../../lib/domain/types';
import type { GamePanelProps } from '../team-page/GameArea';
import { useDbValue } from '../team-page/useDbValue';
import {
  VERSE_CORRECT_ACTIVITY_ID,
  VERSE_GAME_NAME,
  loadVerseDraft,
  readSubmission,
  verseEntryId,
  versePhaseOf,
  verseStatusPath,
  verseSubmissionPath,
} from './verseData';
import './verse-panel.css';

/** One line on the team page after the verse locked: right or wrong, and the points. */
export default function VerseResult({ team, eventId, db = appDb }: GamePanelProps & { db?: Db }) {
  const status = useDbValue<unknown>(db, verseStatusPath(eventId));
  if (versePhaseOf(status.value) !== 'locked') return null;
  return <LockedResult team={team} eventId={eventId} db={db} />;
}

function LockedResult({ team, eventId, db }: GamePanelProps & { db: Db }) {
  const stored = useDbValue<unknown>(db, verseSubmissionPath(team.id, eventId));
  const entry = useDbValue<ScoreEntry>(db, scoreLogPath(eventId) + '/' + verseEntryId(team.id)).value;
  if (!stored.loaded) return null;
  const submission = readSubmission(stored.value);
  const points = entry && !entry.undone ? entry.points : 0;
  const result =
    submission === null
      ? 'No answer was submitted.'
      : entry === null
        ? 'Checking the answers…'
        : (entry.activityId === VERSE_CORRECT_ACTIVITY_ID ? 'Correct! ' : 'Not correct, but you tried: ') +
          `+${points} ${points === 1 ? 'point' : 'points'}`;
  return (
    <div className="verse-panel verse-result" role="status" data-testid="verse-result">
      <strong>{VERSE_GAME_NAME}</strong>
      <span>{result}</span>
      {loadVerseDraft(team.id, eventId) ? (
        <span data-testid="verse-too-late">
          The changes on this phone were not submitted before Game 1 started, so they do not count.
        </span>
      ) : null}
    </div>
  );
}
