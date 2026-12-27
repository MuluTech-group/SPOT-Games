import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { db as appDb } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import type { Db } from '../../lib/db/types';
import { useNow } from '../../lib/db/useNow';
import { BONUS_CHOICES, type BonusChoice } from '../../lib/domain/bonusRound';
import type { TimerSettings } from '../../lib/domain/types';
import {
  PRACTICE_LABEL,
  bonusGamePath,
  bonusPhase,
  bonusPointsPath,
  bonusReadyPath,
  bonusSecondsLeft,
  bonusTimerSeconds,
  readBonusPoints,
  readBonusState,
  type BonusState,
} from '../bonus-host/bonusData';
import { sendBonusReady } from '../bonus-host/bonusGame';
import type { GamePanelProps } from '../team-page/GameArea';
import { bonusSteps } from '../team-page/howToPlay';
import { useDbValue } from '../team-page/useDbValue';
import { useBonusAnswers } from './useBonusAnswers';
import './bonus-panel.css';

/** How long the tapped button shows its color before the next question comes. */
export const TAP_FLASH_MS = 200;
/** Taps this soon after the last one are a double tap, and never answer the next question. */
export const DOUBLE_TAP_MS = 350;

interface Props extends GamePanelProps {
  db?: Db;
}

/**
 * The bonus round on a leader's phone (#210). Reads only games/bonus, which never holds answers or
 * places. Never names the tied place: that would give the winners away.
 */
export default function BonusPanel({ team, eventId, db = appDb }: Props) {
  const game = useDbValue<unknown>(db, bonusGamePath(eventId));
  if (!game.loaded) return <p className="muted">Loading…</p>;
  const state = readBonusState(game.value);
  return (
    <div className="bonus-panel" data-testid="bonus-panel">
      {state.practice ? <p className="bonus-panel-practice">{PRACTICE_LABEL}</p> : null}
      {state.teamIds.includes(team.id) && state.roundId ? (
        <InRound key={state.roundId} db={db} eventId={eventId} teamId={team.id} state={state} roundId={state.roundId} />
      ) : state.status === 'done' ? (
        <p className="bonus-panel-text">The bonus round is over. Watch the big screen for the winners.</p>
      ) : (
        <p className="bonus-panel-text">Bonus round: watch the big screen!</p>
      )}
    </div>
  );
}

interface InRoundProps {
  db: Db;
  eventId: string;
  teamId: string;
  roundId: string;
  state: BonusState;
}

function InRound(props: InRoundProps) {
  const { db, state, teamId } = props;
  const now = useNow(db, 100);
  const phase = bonusPhase(state, now);

  if (phase === 'offered') return <Offered {...props} />;
  if (phase === 'countdown') {
    return (
      <div className="bonus-panel-card" data-testid="bonus-panel-countdown">
        <p>Get ready!</p>
        <p className="bonus-panel-big">{bonusSecondsLeft(state.opensAt, now)}</p>
        <p>One tap per question.</p>
      </div>
    );
  }
  if (phase === 'open' || phase === 'locked') {
    // The questions stay mounted after 0:00, so the last answers are still sent.
    return <Questions {...props} open={phase === 'open'} secondsLeft={bonusSecondsLeft(state.endsAt, now)} endsAt={state.endsAt ?? 0} />;
  }
  const mine = state.scores[teamId];
  return (
    <div className="bonus-panel-card" data-testid="bonus-panel-result">
      <p>Your bonus score</p>
      <p className="bonus-panel-big">{mine?.score ?? 0}</p>
      <p>
        {mine?.right ?? 0} right, {mine?.wrong ?? 0} wrong
      </p>
      <p className="bonus-panel-text">Watch the big screen for the winners.</p>
    </div>
  );
}

function Offered({ db, eventId, teamId, roundId, state }: InRoundProps) {
  const ready = useDbValue<number>(db, bonusReadyPath(eventId, roundId) + '/' + teamId);
  const [failed, setFailed] = useState(false);
  const timers = useDbValue<Partial<TimerSettings>>(db, eventPath('settings/timers', eventId));
  const points = useDbValue<unknown>(db, bonusPointsPath(eventId));
  const steps = bonusSteps(bonusTimerSeconds(timers.value), readBonusPoints(points.value));
  return (
    <div className="bonus-panel-card" data-testid="bonus-panel-offered">
      <p className="bonus-panel-title">
        <Icon name="bolt" size={22} /> {state.practice ? 'Practice for the bonus round' : 'Your team is tied for a top 3 place!'}
      </p>
      <p>You are in the bonus round.</p>
      {timers.loaded && points.loaded ? (
        <ol className="bonus-panel-rules">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
      {ready.value ? (
        <p role="status" className="bonus-panel-ready">
          <Icon name="check" size={20} /> You are ready. Wait for the start.
        </p>
      ) : (
        <button
          type="button"
          className="btn btn-primary bonus-panel-main"
          onClick={() => {
            setFailed(false);
            sendBonusReady(db, eventId, roundId, teamId).catch(() => setFailed(true));
          }}
        >
          We're ready
        </button>
      )}
      {failed ? <p role="alert">That did not work. Tap again.</p> : null}
    </div>
  );
}

function Questions({
  db,
  eventId,
  teamId,
  roundId,
  state,
  open,
  secondsLeft,
  endsAt,
}: InRoundProps & { open: boolean; secondsLeft: number; endsAt: number }) {
  const answers = useBonusAnswers(db, eventId, teamId, roundId, endsAt);
  const [tapped, setTapped] = useState<{ question: number; choice: BonusChoice } | null>(null);
  const lastTap = useRef(-Infinity);

  useEffect(() => {
    if (!tapped) return;
    const t = setTimeout(() => setTapped(null), TAP_FLASH_MS);
    return () => clearTimeout(t);
  }, [tapped]);

  if (!open) {
    return (
      <div className="bonus-panel-card" data-testid="bonus-panel-time">
        <p className="bonus-panel-title">Time!</p>
        <p role="status">{answers.unsent ? 'Sending your last answers. Keep this page open.' : 'Your answers are in. Watch the big screen.'}</p>
      </div>
    );
  }
  if (!answers.loaded) return <p className="muted">Loading…</p>;

  const next = state.questions.findIndex((_, i) => !answers.isAnswered(i));
  const index = tapped ? tapped.question : next;
  const question = state.questions[index];

  function tap(choice: BonusChoice, at: number) {
    // The clock is checked at the tap itself, because the page only redraws every 100 ms.
    if (tapped || at - lastTap.current < DOUBLE_TAP_MS || db.now() >= endsAt) return;
    lastTap.current = at;
    answers.answer(index, choice);
    setTapped({ question: index, choice });
  }

  return (
    <>
      <div className="bonus-panel-head">
        <p>{question ? 'Question ' + (index + 1) : 'Bonus round'}</p>
        <p className="bonus-panel-timer" data-testid="bonus-panel-timer">
          {secondsLeft} s
        </p>
      </div>
      {question ? (
        <>
          <p className="bonus-panel-question" data-testid="bonus-panel-question">
            {question.question}
          </p>
          <div className="bonus-panel-choices" role="group" aria-label="Answers">
            {BONUS_CHOICES.map((c) => (
              <button
                key={index + c}
                type="button"
                className={'bonus-choice' + (tapped?.choice === c ? ' is-tapped' : '')}
                data-choice={c}
                onClick={(e) => tap(c, e.timeStamp)}
              >
                <span className="bonus-choice-letter">{c}</span> <span className="bonus-choice-text">{question.choices[c]}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="bonus-panel-text" role="status">
          You answered all of them! Watch the big screen.
        </p>
      )}
    </>
  );
}
