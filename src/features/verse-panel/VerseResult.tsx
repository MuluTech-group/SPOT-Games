import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { formatReference } from '../../lib/domain/bible';
import { scoreLogPath } from '../../lib/domain/score';
import type { ScoreEntry } from '../../lib/domain/types';
import type { GamePanelProps } from '../team-page/GameArea';
import { useDbValue } from '../team-page/useDbValue';
import {
  VERSE_GAME_NAME,
  gradeOfEntry,
  loadVerseDraft,
  readSubmission,
  verseEntryId,
  versePhaseOf,
  verseStatusPath,
  verseSubmissionPath,
} from './verseData';
import './verse-panel.css';

/** One card on the team page after the verse locked: the result with its points, your answer and the correct answer. */
export default function VerseResult({ team, eventId, db = appDb }: GamePanelProps & { db?: Db }) {
  const status = useDbValue<unknown>(db, verseStatusPath(eventId));
  if (versePhaseOf(status.value) !== 'locked') return null;
  return <LockedResult team={team} eventId={eventId} db={db} />;
}

/** The result in words, and the color that goes with it. */
type Outcome = 'correct' | 'close' | 'wrong' | 'none' | 'checking';

const WORDS: Record<Outcome, string> = {
  correct: 'Correct!',
  close: 'Close!',
  wrong: 'Not correct',
  none: 'No answer',
  checking: 'Checking the answers…',
};

const TONES: Record<Outcome, 'correct' | 'close' | 'neutral'> = {
  correct: 'correct',
  close: 'close',
  wrong: 'neutral',
  none: 'neutral',
  checking: 'neutral',
};

function pointsText(points: number): string {
  return `+${points} ${points === 1 ? 'point' : 'points'}`;
}

function LockedResult({ team, eventId, db }: GamePanelProps & { db: Db }) {
  const stored = useDbValue<unknown>(db, verseSubmissionPath(team.id, eventId));
  const entry = useDbValue<ScoreEntry>(db, scoreLogPath(eventId) + '/' + verseEntryId(team.id)).value;
  if (!stored.loaded) return null;
  const submission = readSubmission(stored.value);
  const points = entry && !entry.undone ? entry.points : 0;
  const outcome: Outcome =
    submission === null ? 'none' : entry === null ? 'checking' : (gradeOfEntry(entry) ?? 'wrong');
  // The right reference is written on the score entry only when the verse is scored, and only a team
  // that sent an answer sees it, as before.
  const correctAnswer = submission && entry?.reference ? entry.reference : null;
  const checking = outcome === 'checking';
  return (
    <div
      className={'verse-panel verse-result is-' + TONES[outcome]}
      role="status"
      data-testid="verse-result"
      data-outcome={outcome}
    >
      <strong className="verse-result-title">{VERSE_GAME_NAME}</strong>
      <p className="verse-result-outcome" key={outcome + ':' + points}>
        <span className="verse-result-word" data-testid="verse-result-word">
          {WORDS[outcome]}
        </span>
        {checking ? null : (
          <span className="verse-result-points" data-testid="verse-result-points">
            {pointsText(points)}
          </span>
        )}
      </p>
      {checking ? null : (
        <div className="verse-result-answers">
          <div className="verse-result-answer">
            <span className="verse-result-label">Your answer</span>
            <strong data-testid="verse-your-reference">{submission ? formatReference(submission) : 'No answer'}</strong>
          </div>
          {correctAnswer ? (
            <div className="verse-result-answer">
              <span className="verse-result-label">Correct answer</span>
              <strong data-testid="verse-right-reference">{correctAnswer}</strong>
            </div>
          ) : null}
        </div>
      )}
      {loadVerseDraft(team.id, eventId) ? (
        <span data-testid="verse-too-late">
          The changes on this phone were not submitted before Game 1 started, so they do not count.
        </span>
      ) : null}
    </div>
  );
}
