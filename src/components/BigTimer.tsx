import { useContext, useEffect, useRef } from 'react';
import type { Db } from '../lib/db/types';
import { useNow } from '../lib/db/useNow';
import { TimerSoundContext } from '../lib/domain/timerSound';

/** Last seconds that change color and grow slightly. */
const URGENT_SECONDS = 10;
/** Last seconds with a soft tick (big screen only). */
const TICK_SECONDS = 5;

const TIME_UP_TEXT = "Time's up";
const URGENT_TEXT = 'Hurry!';

/** Whole seconds left until endsAt on the shared clock, never below 0. */
function bigSecondsLeft(endsAt: number | null, now: number): number {
  if (endsAt === null) return 0;
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/** Part of the bar that is still full, from 1 (start) to 0 (deadline). */
function barFraction(opensAt: number | null, endsAt: number | null, now: number): number {
  if (endsAt === null) return 0;
  if (opensAt === null || endsAt <= opensAt) return now >= endsAt ? 0 : 1;
  return Math.min(1, Math.max(0, (endsAt - now) / (endsAt - opensAt)));
}

export interface BigTimerProps {
  db: Db;
  /** When the countdown started (shared clock). Used for the bar. */
  opensAt: number | null;
  /** Deadline on the shared clock. */
  endsAt: number | null;
  /** True while answers are being taken. False after an early close or lock: shows "Time's up". */
  running: boolean;
  answered: number;
  totalTeams: number;
}

/**
 * Big countdown for the projector views of the emoji game and Family Feud (T42).
 * Number and bar come from the shared server clock (useNow), so they match the phones.
 */
export function BigTimer({ db, opensAt, endsAt, running, answered, totalTeams }: BigTimerProps) {
  const now = useNow(db, 200);
  const left = bigSecondsLeft(endsAt, now);
  const over = endsAt !== null && now >= endsAt;

  const playTone = useContext(TimerSoundContext);
  const lastTickRef = useRef<number | null>(null);
  const wasOverRef = useRef<boolean>(over);

  // "running" is false after an early close or lock: the countdown is over then too.
  const finished = over || !running;
  const active = running && !over && endsAt !== null;
  const urgent = active && left <= URGENT_SECONDS;

  // Sounds: a soft tick once per second in the last 5 seconds, one tone when time runs out.
  useEffect(() => {
    if (playTone) {
      if (active && left <= TICK_SECONDS && left >= 1 && lastTickRef.current !== left) {
        playTone(880, 0.06, 0.15);
      }
      if (over && !wasOverRef.current) {
        playTone(440, 0.6, 0.25);
      }
    }
    lastTickRef.current = active ? left : null;
    wasOverRef.current = over;
  }, [playTone, active, left, over, finished]);

  const ended = finished;
  const showCountdown = endsAt !== null;
  const fraction = ended ? 0 : barFraction(opensAt, endsAt, now);

  return (
    <div className="big-timer" data-testid="big-timer" data-urgent={urgent ? 'true' : 'false'} data-time-up={ended ? 'true' : 'false'}>
      <style>{BIG_TIMER_CSS}</style>
      {showCountdown ? (
        <>
          <p
            className={'big-timer-number' + (urgent ? ' big-timer-urgent' : '') + (ended ? ' big-timer-done' : '')}
            data-testid="big-timer-number"
            role="timer"
            aria-live="off"
          >
            {ended ? <span className="big-timer-done-text">{TIME_UP_TEXT}</span> : left}
            {urgent ? (
              <span className="big-timer-hurry" data-testid="big-timer-hurry">
                {' '}
                {URGENT_TEXT}
              </span>
            ) : null}
          </p>
          <div
            className="big-timer-bar"
            data-testid="big-timer-bar"
            role="progressbar"
            aria-label="Time left"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((ended ? 0 : fraction) * 100)}
          >
            <div
              className={'big-timer-bar-fill' + (urgent ? ' big-timer-bar-urgent' : '')}
              data-testid="big-timer-bar-fill"
              style={{ width: (ended ? 0 : fraction) * 100 + '%' }}
            />
          </div>
        </>
      ) : null}
      <div className="big-timer-foot">
      <p className="big-timer-answered" data-testid="big-timer-answered">
        {answered} of {totalTeams} teams submitted
      </p>
      </div>
    </div>
  );
}

/* Styles live here so the shared component needs no extra file. Mobile first; sizes follow the smaller of vw/vh. */
const BIG_TIMER_CSS = `
.big-timer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: min(1vh, 0.5rem);
  width: 100%;
  margin: min(1vh, 0.5rem) auto;
  box-sizing: border-box;
}
.big-timer-number {
  margin: 0;
  font-size: clamp(3rem, min(14vw, 17vh), 12rem);
  font-size: clamp(3rem, min(14cqi, 17vh), 12rem);
  font-weight: 900;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--on-primary);
  transition: transform 0.3s ease, font-size 0.3s ease;
}
.big-timer-urgent {
  color: var(--on-primary);
  font-size: clamp(3.4rem, min(16vw, 23vh), 15rem);
  font-size: clamp(3.4rem, min(16cqi, 23vh), 15rem);
  transform: scale(1.08);
}
.big-timer-hurry {
  font-size: 0.45em;
  font-weight: 800;
  text-decoration: underline;
  vertical-align: middle;
}
.big-timer-done {
  color: var(--on-primary);
}
.big-timer-done-text {
  display: block;
  line-height: 1;
  padding-bottom: 0.15em;
  text-decoration: underline;
  text-underline-offset: 0.08em;
}
/* No empty bar under "Time's up" on any screen width. */
.big-timer-done ~ .big-timer-bar {
  display: none;
}
.big-timer-bar {
  width: min(80%, 60rem);
  height: clamp(0.8rem, 2.5vh, 2.2rem);
  border: 3px solid var(--track);
  border-radius: 999px;
  overflow: hidden;
  background: var(--track);
  box-sizing: border-box;
}
.big-timer-bar-fill {
  height: 100%;
  background: var(--timer);
  transition: width 0.2s linear;
}
.big-timer-bar-urgent {
  background: repeating-linear-gradient(135deg, var(--on-primary) 0 12px, var(--track) 12px 18px);
}
.big-timer-answered {
  margin: 0;
  font-size: clamp(1.2rem, min(3.2vw, 5vh), 3rem);
  font-size: clamp(1.2rem, min(3.2cqi, 5vh), 3rem);
  font-weight: 700;
}
/* Wide screens: countdown and bar side by side, answered count under them, to keep the height small on 720p projectors. */
@media (min-width: 700px) {
  .big-timer {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    justify-items: center;
    align-items: center;
    column-gap: 3vw;
    column-gap: 3cqi;
    row-gap: min(0.6vh, 0.4rem);
    max-width: 90rem;
  }
  .big-timer-number {
    grid-column: 1;
    grid-row: 1;
  }
  .big-timer-bar {
    grid-column: 2;
    grid-row: 1;
    width: 100%;
  }
  .big-timer-foot {
    grid-column: 1 / span 2;
    grid-row: 2;
  }
  /* At "Time's up" the bar is hidden: pin the text to row 1 and the answered count to row 2, so the count never lands beside or under the text. */
  .big-timer-done {
    grid-column: 1 / span 2;
    grid-row: 1;
  }
  .big-timer-done ~ .big-timer-bar {
    display: none;
  }
}
.big-timer-foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 0.3rem 1rem;
}
/* Short screens (720p projectors): tighter gaps so the game stays on screen. */
@media (min-width: 700px) and (max-height: 820px) {
  .big-timer {
    margin: 0 auto;
    row-gap: 0.2rem;
  }
  .big-timer-number {
    font-size: clamp(3rem, 14vh, 12rem);
  }
  .big-timer-urgent {
    font-size: clamp(3.4rem, 16vh, 15rem);
  }
}
@media (min-width: 700px) and (max-height: 820px) and (prefers-reduced-motion: reduce) {
  .big-timer-urgent {
    font-size: clamp(3rem, 14vh, 12rem);
  }
}
@media (prefers-reduced-motion: reduce) {
  .big-timer-number,
  .big-timer-bar-fill {
    transition: none;
  }
  .big-timer-urgent {
    transform: none;
    font-size: clamp(3rem, min(14vw, 20vh), 13rem);
    font-size: clamp(3rem, min(14cqi, 20vh), 13rem);
  }
}

/* T69 (#183): the timer in a rounded box (--primary), the bar (--timer on --track). */
.big-timer-number {
  color: var(--on-primary);
  background: var(--primary);
  border-radius: var(--radius-panel);
  padding: 0.08em 0.32em 0.12em;
  min-width: 1.6em;
  text-align: center;
  box-sizing: border-box;
}
.big-timer-urgent {
  color: var(--on-primary);
  background: var(--timer);
}
.big-timer-done {
  color: var(--on-primary);
  background: var(--timer);
}
.big-timer-bar {
  border: 0;
  background: var(--track);
}
.big-timer-bar-fill {
  background: var(--timer);
  border-radius: 999px;
}
.big-timer-bar-urgent {
  background: repeating-linear-gradient(135deg, var(--timer) 0 12px, var(--track) 12px 18px);
}
.big-timer-answered {
  color: var(--text-soft);
}
`;
