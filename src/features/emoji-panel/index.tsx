import { useState } from 'react';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import { useNow } from '../../lib/db/useNow';
import type { ScoreEntry } from '../../lib/domain/types';
import type { GamePanelProps } from '../team-page/GameArea';
import { useDbValue } from '../team-page/useDbValue';
import {
  CHOICES,
  PRACTICE_LABEL,
  countdownSecondsLeft,
  effectivePhase,
  emojiAnswerPath,
  emojiGamePath,
  emojiPracticeAnswersPath,
  isPractice,
  normalizeGameState,
  practiceRoundOf,
  readPublicQuestion,
  secondsLeft,
  teamQuestionPoints,
  type Choice,
  type EmojiAnswer,
  type EmojiGameState,
} from '../emoji-host/emojiData';
import { submitAnswer, type SubmitResult } from '../emoji-host/emojiGame';
import '../emoji-host/emoji-host.css';

export interface EmojiPanelProps extends GamePanelProps {
  db?: Db;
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
  const answerPath = practice
    ? emojiPracticeAnswersPath(eventId) + '/' + team.id
    : state.currentQuestionId
      ? emojiAnswerPath(eventId, state.currentQuestionId, team.id)
      : eventPath('submissions/emoji/_none/_none', eventId);
  const answer = useDbValue<EmojiAnswer>(db, answerPath);
  const log = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const now = useNow(db, 250);
  const phase = effectivePhase(state, now);

  const [lastResult, setLastResult] = useState<{ key: string; value: SubmitResult } | null>(null);
  const [busy, setBusy] = useState(false);

  const key = practice ? 'practice-' + practiceRound : (state.currentQuestionId ?? '');
  const result = lastResult?.key === key ? lastResult.value : null;
  const mine = answer.value;
  const canAnswer = phase === 'open' && !mine && !busy && Boolean(question);

  const tap = async (choice: Choice) => {
    if (!question || !canAnswer) return;
    setBusy(true);
    try {
      const r = await submitAnswer(db, eventId, question.id, team.id, choice);
      setLastResult({ key, value: r });
    } finally {
      setBusy(false);
    }
  };

  if (!game.loaded) return <p className="muted">Loading…</p>;

  return (
    <div className="game-panel emoji-panel" data-testid="emoji-panel" data-phase={phase}>
      <h3>Emoji Bible Puzzles</h3>
      {practice && phase !== 'closed' ? (
        <p className="emoji-practice-label" data-testid="emoji-panel-practice"><strong>{PRACTICE_LABEL}</strong></p>
      ) : null}

      {phase === 'closed' ? <p>Waiting for the next question…</p> : null}

      {phase === 'countdown' ? (
        <div className="emoji-panel-countdown" data-testid="emoji-panel-countdown">
          <p>Emoji Puzzles is starting. Get ready!</p>
          <p className="emoji-panel-countdown-num" data-testid="emoji-panel-countdown-num">
            {countdownSecondsLeft(state.countdownEndsAt, now)}
          </p>
        </div>
      ) : null}

      {phase === 'shown' ? (
        <p className="emoji-panel-look" data-testid="emoji-panel-look">Look at the big screen</p>
      ) : null}

      {phase === 'open' && question ? (
        <>
          <p className="emoji-panel-emojis" data-testid="emoji-panel-emojis">{question.emojis}</p>
          <p className="emoji-panel-timer" data-testid="emoji-panel-timer">
            {secondsLeft(state.endsAt, now)} s
          </p>
          <div className="emoji-panel-choices" role="group" aria-label="Answers">
            {CHOICES.map((c) => (
              <button
                key={c}
                type="button"
                className={'emoji-choice' + (mine?.choice === c ? ' emoji-choice-mine' : '')}
                onClick={() => tap(c)}
                disabled={!canAnswer}
                aria-pressed={mine?.choice === c}
              >
                <strong>{c}</strong> {question.options?.[c]}
              </button>
            ))}
          </div>
          {mine ? <p role="status">Answer locked in</p> : null}
          {result === 'late' ? <p role="alert">Too late: the timer has ended.</p> : null}
          {result === 'not-open' ? <p role="alert">This question is not open.</p> : null}
        </>
      ) : null}

      {phase === 'locked' ? (
        <div data-testid="emoji-panel-locked">
          <p role="status">Answers locked. Watch the big screen.</p>
          {mine ? <p className="muted">Your answer: {mine.choice}</p> : null}
        </div>
      ) : null}

      {phase === 'revealed' && question ? (
        <div data-testid="emoji-panel-result">
          <p>
            Answer: <strong>{question.answer}</strong>. {question.answer ? question.options?.[question.answer] : null}
          </p>
          {mine ? (
            mine.choice === question.answer ? (
              <p role="status">
                {practice
                  ? 'Correct! Practice, no points.'
                  : 'Correct! You earned ' + teamQuestionPoints(log.value, question.id, team.id) + ' point(s).'}
              </p>
            ) : (
              <p role="status">Wrong. You answered {mine.choice}.</p>
            )
          ) : (
            <p role="status">No answer from your team.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
