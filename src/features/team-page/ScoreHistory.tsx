import { useState } from 'react';
import type { Db } from '../../lib/db/types';
import type { ScoringSettings } from '../../lib/domain/types';
import { bonusGamePath, bonusPointsPath, readBonusPoints, readBonusState } from '../bonus-host/bonusData';
import { emojiAnswerPath, emojiPlayedAtPath, type EmojiAnswer } from '../emoji-host/emojiData';
import { feudSubmissionPath, type FeudSubmission } from '../family-feud-host/feudData';
import { readSubmission, verseEntryId, versePhaseOf, verseStatusPath, verseSubmissionsPath } from '../verse-panel/verseData';
import { formatReference } from '../../lib/domain/bible';
import { formatPoints, scoreCalculation, type ScoreGroup, type ScoreRow } from './scoreCalculation';
import { useDbValue } from './useDbValue';
import type { ScoreLogMap } from './teamPageData';

/** The whole calculation of the team's points (#310): every game, every question, and the total. */
export default function ScoreHistory({
  db,
  eventId,
  teamId,
  scoreLog,
  scoring,
}: {
  db: Db;
  eventId: string;
  teamId: string;
  scoreLog: ScoreLogMap;
  scoring?: ScoringSettings;
}) {
  const emojiPlayedAt = useDbValue<unknown>(db, emojiPlayedAtPath(eventId)).value;
  const verseStatus = useDbValue<unknown>(db, verseStatusPath(eventId)).value;
  const verseAnswer = useDbValue<{ book?: unknown }>(db, verseSubmissionsPath(eventId) + '/' + teamId);
  // Phones may not read whether the verse was scored, so a team that did send an answer has no row until then.
  const verseMissed = versePhaseOf(verseStatus) === 'locked' && verseAnswer.loaded && !verseAnswer.value?.book;
  const verseSubmission = readSubmission(verseAnswer.value);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const groups = scoreCalculation(scoreLog, teamId, { scoring, emojiPlayedAt, verseMissed });
  const total = Math.round(groups.reduce((sum, g) => sum + g.points, 0) * 100) / 100;
  // The game that was scored last is open until the leader closes it.
  const latest = groups.reduce<ScoreGroup | null>((a, g) => (a === null || g.lastAt >= a.lastAt ? g : a), null)?.id;

  return (
    <section className="team-section team-history-section" aria-labelledby="team-history-title">
      <h2 id="team-history-title">Score history</h2>
      {groups.length === 0 ? <p className="muted">No score entries yet.</p> : null}
      {groups.map((g) => (
        <details
          key={g.id}
          className="team-history-group"
          data-testid={'score-group-' + g.id}
          open={toggled[g.id] ?? g.id === latest}
          onToggle={(e) => {
            const open = e.currentTarget.open;
            if (open !== (toggled[g.id] ?? g.id === latest)) setToggled((prev) => ({ ...prev, [g.id]: open }));
          }}
        >
          <summary>
            <span>{g.name}</span>
            <Points points={g.points} />
          </summary>
          <ul className="team-history">
            {g.rows.map((row) => (
              <li key={row.key} className={row.undone ? 'is-undone' : undefined}>
                <span className="team-history-activity">
                  {row.label}
                  {row.undone ? <small> (undone, not counted)</small> : null}
                  <Detail db={db} eventId={eventId} teamId={teamId} row={row} />
                  {g.id === 'verse' && row.key === verseEntryId(teamId) && verseSubmission ? (
                    <small data-testid="score-history-verse-answer">Your answer: {formatReference(verseSubmission)}</small>
                  ) : null}
                </span>
                <Points points={row.points} />
              </li>
            ))}
          </ul>
        </details>
      ))}
      {groups.length > 0 ? (
        <p className="team-history-total" data-testid="score-history-total">
          <span>Total</span>
          <strong>{total}</strong>
        </p>
      ) : null}
      <BonusCalculation db={db} eventId={eventId} teamId={teamId} />
    </section>
  );
}

function Points({ points }: { points: number }) {
  const sign = points < 0 ? ' is-negative' : points === 0 ? ' is-zero' : '';
  return <span className={'team-history-points' + sign}>{formatPoints(points)}</span>;
}

function Detail({ db, eventId, teamId, row }: { db: Db; eventId: string; teamId: string; row: ScoreRow }) {
  if (row.question?.game === 'emoji') return <EmojiDetail db={db} eventId={eventId} teamId={teamId} question={row.question} />;
  if (row.question) return <FeudDetail db={db} eventId={eventId} teamId={teamId} question={row.question} />;
  return row.detail ? <small>{row.detail}</small> : null;
}

interface DetailProps {
  db: Db;
  eventId: string;
  teamId: string;
  question: NonNullable<ScoreRow['question']>;
}

const withBonus = (text: string, bonus: number) => (bonus > 0 ? text + ', speed bonus +' + bonus : text);

function EmojiDetail({ db, eventId, teamId, question }: DetailProps) {
  const answer = useDbValue<EmojiAnswer>(db, emojiAnswerPath(eventId, question.id, teamId));
  if (question.base > 0) return <small>{withBonus('Correct +' + question.base, question.bonus)}</small>;
  if (!answer.loaded) return null;
  return <small>{answer.value?.choice ? 'Wrong answer' : 'No answer'}</small>;
}

function FeudDetail({ db, eventId, teamId, question }: DetailProps) {
  const sent = useDbValue<FeudSubmission>(db, feudSubmissionPath(eventId, question.id, teamId));
  if (!sent.loaded) return null;
  const right = Object.values(sent.value?.result?.rows ?? {}).filter((r) => r && r.points > 0);
  if (question.base > 0) {
    // Only when it is the calculation of these points, for example not in the moment of a new scoring.
    const fits = right.reduce((sum, r) => sum + r.points, 0) === question.base;
    return <small>{withBonus(fits ? right.map((r) => r.points).join(' + ') : 'Right answers +' + question.base, question.bonus)}</small>;
  }
  const answered = Object.values(sent.value?.boxes ?? {}).some((b) => typeof b === 'string' && b.trim() !== '');
  return <small>{answered ? 'No right answers' : 'No answer'}</small>;
}

/** The bonus round only decides ties, so it stands apart from the total. */
function BonusCalculation({ db, eventId, teamId }: { db: Db; eventId: string; teamId: string }) {
  const state = readBonusState(useDbValue<unknown>(db, bonusGamePath(eventId)).value);
  const points = readBonusPoints(useDbValue<unknown>(db, bonusPointsPath(eventId)).value);
  const mine = state.scores[teamId];
  if (state.status !== 'done' || state.practice || !mine) return null;
  return (
    <div className="team-history-bonus" data-testid="score-group-bonus">
      <h3>
        <span>Bonus round</span>
        <Points points={mine.score} />
      </h3>
      <ul className="team-history">
        <li>
          <span className="team-history-activity">
            Right answers<small>{mine.right} × +{points.right}</small>
          </span>
          <Points points={mine.right * points.right} />
        </li>
        <li>
          <span className="team-history-activity">
            Wrong answers<small>{mine.wrong} × {formatPoints(-points.wrong)}</small>
          </span>
          <Points points={-mine.wrong * points.wrong} />
        </li>
      </ul>
      <p className="muted">It only decides the tie. It is not in your total.</p>
    </div>
  );
}
