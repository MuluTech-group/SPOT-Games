import type { CSSProperties } from 'react';
import { GamePointsBoxes } from '../../components/GamePointsBoxes';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import { useNow } from '../../lib/db/useNow';
import type { ScoreEntry } from '../../lib/domain/types';
import type { GamePanelProps } from '../team-page/GameArea';
import { useDbValue, useOnline } from '../team-page/useDbValue';
import {
  CHOICES,
  PRACTICE_LABEL,
  countdownSecondsLeft,
  effectivePhase,
  emojiAnswerPath,
  emojiGamePath,
  emojiPracticeAnswersPath,
  isPractice,
  isPracticeAnswerOfRound,
  normalizeGameState,
  practiceRoundOf,
  readPublicQuestion,
  secondsLeft,
  teamQuestionBonus,
  teamQuestionPoints,
  type EmojiAnswer,
  type EmojiGameState,
} from '../emoji-host/emojiData';
import { emojiLine } from '../emoji-host/emojiLayout';
import GameWaiting from '../team-page/GameWaiting';
import { useEmojiAnswer, type EmojiAnswerState } from './useEmojiAnswer';
import './emoji-panel.css';

export interface EmojiPanelProps extends GamePanelProps {
  db?: Db;
}

export const NOT_SENT_IN_TIME = 'Your last tap was not sent before time ran out, so it does not count.';

function pointsText(points: number): string {
  return '+' + points + (points === 1 ? ' point' : ' points');
}

/** One line under the Submit button that says if the database has the answer. */
function statusText(mine: EmojiAnswerState): string {
  if (mine.choice === null) return 'You can change your answer until you submit.';
  if (mine.unsent) return 'Not sent yet. Keep this page open.';
  return mine.submitted ? 'Your answer is in.' : 'Saved. You can change it until you submit.';
}

function timerPercent(opensAt: number | null, endsAt: number | null, now: number): number {
  if (opensAt === null || endsAt === null || endsAt <= opensAt) return 0;
  return Math.max(0, Math.min(100, ((endsAt - now) / (endsAt - opensAt)) * 100));
}

/**
 * Leader panel for Emoji Bible Puzzles. Mounted by GameArea while the game is open.
 * Reads only games/emoji (never content/emoji) and this team's own answer.
 */
export default function EmojiPanel({ team, eventId, db = appDb }: EmojiPanelProps) {
  const game = useDbValue<Partial<EmojiGameState>>(db, emojiGamePath(eventId));
  const state = normalizeGameState(game.value);
  const practice = isPractice(game.value);
  const practiceRound = practiceRoundOf(game.value);
  const question = readPublicQuestion(game.value, state.currentQuestionId);
  const puzzle = emojiLine(question?.emojis ?? '');
  const answerPath = practice
    ? emojiPracticeAnswersPath(eventId) + '/' + team.id
    : state.currentQuestionId
      ? emojiAnswerPath(eventId, state.currentQuestionId, team.id)
      : eventPath('submissions/emoji/_none/_none', eventId);
  const answer = useDbValue<EmojiAnswer>(db, answerPath);
  const log = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const now = useNow(db, 250);
  const phase = effectivePhase(state, now);

  const mine = useEmojiAnswer({
    db,
    eventId,
    teamId: team.id,
    questionId: question?.id ?? null,
    roundKey: state.currentQuestionId + ':' + (practice ? practiceRound : (state.opensAt ?? 0)),
    // #150: an answer saved with the id of another practice round is not this round's answer.
    stored: practice && !isPracticeAnswerOfRound(answer.value, practiceRound) ? null : answer.value,
    open: phase === 'open',
    online: useOnline(db),
    practiceRound: practice ? practiceRound : undefined,
    overwrittenByOldRound: practice && answer.value !== null && !isPracticeAnswerOfRound(answer.value, practiceRound),
  });
  const correct = mine.choice !== null && !mine.unsent && mine.choice === question?.answer;
  const bonus = question ? teamQuestionBonus(log.value, question.id, team.id) : 0;
  const points = question ? teamQuestionPoints(log.value, question.id, team.id) - bonus : 0;
  const pct = timerPercent(state.opensAt, state.endsAt, now);

  if (!game.loaded) return <p className="muted">Loading…</p>;

  return (
    <div className="game-panel emoji-panel" data-testid="emoji-panel" data-phase={phase}>
      <GamePointsBoxes db={db} eventId={eventId} gameId="emoji" place="phone" />
      <div className="emoji-panel-head">
        <div className="emoji-panel-title-wrap">
          <h3 className="game-play-title">Emoji Bible Puzzles</h3>
          {practice && phase !== 'closed' ? (
            <p className="emoji-practice-label" data-testid="emoji-panel-practice">
              <strong>{PRACTICE_LABEL}</strong>
            </p>
          ) : null}
        </div>
        {phase === 'open' && question ? (
          <p className="emoji-panel-timer" data-testid="emoji-panel-timer">
            {secondsLeft(state.endsAt, now)} s
          </p>
        ) : null}
      </div>

      {phase === 'closed' ? <GameWaiting kind="clock" className="emoji-panel-message">Waiting for the next question…</GameWaiting> : null}

      {phase === 'countdown' ? (
        <div className="emoji-panel-countdown" data-testid="emoji-panel-countdown">
          <p>Emoji Puzzles is starting. Get ready!</p>
          <p className="emoji-panel-countdown-num" data-testid="emoji-panel-countdown-num">
            {countdownSecondsLeft(state.countdownEndsAt, now)}
          </p>
        </div>
      ) : null}

      {phase === 'shown' ? (
        <GameWaiting className="emoji-panel-look" testId="emoji-panel-look">Look at the big screen</GameWaiting>
      ) : null}

      {phase === 'open' && question ? (
        <>
          <div className="emoji-panel-bar" aria-hidden="true">
            <div className="emoji-panel-bar-fill" style={{ width: pct + '%' }} />
          </div>
          <p
            className="emoji-panel-emojis"
            data-testid="emoji-panel-emojis"
            style={{ '--emoji-count': String(puzzle.count) } as CSSProperties}
          >
            {puzzle.line}
          </p>
          <div className="emoji-panel-choices" role="group" aria-label="Answers">
            {CHOICES.map((c) => (
              <button
                key={c}
                type="button"
                className={'emoji-choice' + (mine.choice === c ? ' emoji-choice-mine' : '')}
                data-choice={c}
                onClick={() => mine.choose(c)}
                disabled={mine.submitted}
                aria-pressed={mine.choice === c}
              >
                <span className="emoji-choice-letter">{c}</span>{' '}
                <span className="emoji-choice-text">{question.options?.[c]}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-primary emoji-submit"
            onClick={mine.submit}
            disabled={mine.choice === null || mine.submitted}
          >
            {mine.choice === null
              ? 'Choose an answer'
              : (mine.submitted ? 'Submitted: ' : 'Submit answer ') + mine.choice}
          </button>
          <p role="status" className="emoji-panel-status" data-testid="emoji-panel-status">
            {statusText(mine)}
          </p>
        </>
      ) : null}

      {phase === 'locked' ? (
        <div className="emoji-panel-state-card" data-testid="emoji-panel-locked">
          <p role="status">Answers locked. Watch the big screen.</p>
          {mine.unsent ? (
            <p role="alert" className="emoji-panel-alert">{NOT_SENT_IN_TIME}</p>
          ) : mine.choice ? (
            <p className="muted">Your answer: {mine.choice}</p>
          ) : null}
        </div>
      ) : null}

      {phase === 'revealed' && question ? (
        <div className="emoji-panel-state-card" data-testid="emoji-panel-result">
          <p>
            Answer: <strong>{question.answer}</strong>. {question.answer ? question.options?.[question.answer] : null}
          </p>
          <p role="status" className={mine.unsent ? 'emoji-panel-alert' : correct ? 'emoji-panel-correct' : undefined}>
            {mine.unsent
              ? NOT_SENT_IN_TIME
              : mine.choice === null
                ? 'No answer from your team.'
                : !correct
                  ? 'Wrong. You answered ' + mine.choice + '.'
                  : practice
                    ? 'Correct! Practice, no points.'
                    : 'Correct! ' + pointsText(points) + (bonus > 0 ? ', +' + bonus + ' speed bonus' : '')}
          </p>
        </div>
      ) : null}
    </div>
  );
}
