import { useEffect, useState } from 'react';
import { useNow } from '../../lib/db/useNow';
import type { GamePanelProps } from '../team-page/GameArea';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import type { ScoreEntry } from '../../lib/domain/types';
import {
  CHOICES,
  PRACTICE_LABEL,
  emojiAnswerPath,
  isPractice,
  readPublicQuestion,
  emojiGamePath,
  normalizeGameState,
  secondsLeft,
  teamQuestionPoints,
  type Choice,
  type EmojiAnswer,
  type EmojiGameState,
  type PublicEmojiQuestion,
} from '../emoji-host/emojiData';
import { submitAnswer, type SubmitResult } from '../emoji-host/emojiGame';
import '../emoji-host/emoji-host.css';

interface EmojiPanelProps extends GamePanelProps {
  /** Database to use (defaults to the app-wide db). Used by tests. */
  db?: Db;
}

function useValue<T>(db: Db, path: string): { value: T | null; loaded: boolean } {
  const [state, setState] = useState<{ path: string; value: T | null; loaded: boolean }>({
    path,
    value: null,
    loaded: false,
  });
  useEffect(() => db.subscribe<T>(path, (value) => setState({ path, value, loaded: true })), [db, path]);
  if (state.path !== path) return { value: null, loaded: false };
  return { value: state.value, loaded: state.loaded };
}

/**
 * Leader panel for Emoji Bible Puzzles. Registered in team-page/gamePanels.ts.
 * The first tap is final. On reconnect it re-reads the game state, and answers
 * after endsAt are rejected.
 */
export default function EmojiPanel({ team, eventId, db = appDb }: EmojiPanelProps) {
  const game = useValue<Partial<EmojiGameState>>(db, emojiGamePath(eventId));
  const state = normalizeGameState(game.value);
  const practice = isPractice(game.value);
  const questionId = state.currentQuestionId;
  // Only the public question in games/emoji (never content/emoji): no answer or
  // reference until the host reveals.
  const question: PublicEmojiQuestion | null = readPublicQuestion(game.value, questionId);
  // Only this team's own answer, stored outside games/emoji.
  const answer = useValue<EmojiAnswer>(
    db,
    questionId ? emojiAnswerPath(eventId, questionId, team.id) : eventPath('submissions/emoji/_none/_none', eventId),
  );
  const log = useValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const now = useNow(db, 500);
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [busy, setBusy] = useState(false);

  const timeUp = state.endsAt !== null && now > state.endsAt;
  const mine = answer.value;
  const canAnswer = state.status === 'open' && !timeUp && !mine && question !== null && !busy;

  const tap = (choice: Choice) => {
    if (!questionId || !canAnswer) return;
    setBusy(true);
    submitAnswer(db, eventId, questionId, team.id, choice)
      .then((r) => setResult(r))
      .catch(() => setResult(null))
      .finally(() => setBusy(false));
  };

  if (!game.loaded) return <p className="muted">Loading…</p>;

  return (
    <div className="game-panel emoji-panel" data-testid="emoji-panel">
      <h3>Emoji Bible Puzzles</h3>
      {practice && state.status !== 'closed' ? (
        <p className="emoji-practice-label" data-testid="emoji-panel-practice"><strong>{PRACTICE_LABEL}</strong></p>
      ) : null}
      {state.status === 'closed' || !question ? <p>Waiting for the next question…</p> : null}

      {question && state.status !== 'closed' ? (
        <>
          <p className="emoji-panel-emojis" data-testid="emoji-panel-emojis">{question.emojis}</p>
          {state.status === 'open' && !timeUp ? (
            <p className="emoji-panel-timer" data-testid="emoji-panel-timer">{secondsLeft(state.endsAt, now)} s</p>
          ) : null}

          {state.status !== 'revealed' ? (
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
          ) : null}

          {mine && state.status !== 'revealed' ? <p role="status">Answer locked in</p> : null}
          {!mine && state.status === 'open' && timeUp ? <p role="status">Time's up. Answers are closed.</p> : null}
          {!mine && state.status === 'locked' ? <p role="status">Answers are locked.</p> : null}
          {result === 'late' ? <p role="alert">Too late: the timer has ended.</p> : null}
          {result === 'not-open' ? <p role="alert">This question is not open.</p> : null}

          {state.status === 'revealed' ? (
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
        </>
      ) : null}
    </div>
  );
}
