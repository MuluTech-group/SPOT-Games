import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import type { Db } from '../../lib/db/types';
import { useNow } from '../../lib/db/useNow';
import { finalRaceOrder, isTieOrderStale, raceOrder, rankWithTieOrder } from '../../lib/domain/bonusRound';
import { compareTeams } from '../../lib/domain/teams';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { PinGate } from '../auth/PinGate';
import { useDbValue } from '../board/useBoard';
import { feudGamePath, HOST_PROJECTOR_WARNING } from '../family-feud-host/feudData';
import { NightPlanBackLink } from '../host/NightPlanBackLink';
import { isLeaderConnected, type PresenceMap } from '../host/hostData';
import { useDisplayWakeLock } from '../screen/useWakeLock';
import { normalizePublic, winnersPublicPath } from '../winners/winnersData';
import { BonusCard } from './BonusCard';
import { TieList } from './TieList';
import {
  BONUS_MIN_QUESTIONS,
  PRACTICE_LABEL,
  bonusContentPath,
  bonusGamePath,
  bonusPhase,
  bonusReadyPath,
  bonusSecondsLeft,
  inBonusCooldown,
  readBonusQuestions,
  readBonusState,
  readyBonusQuestions,
  type BonusPhase,
} from './bonusData';
import {
  endBonusPractice,
  runBonusAgain,
  setBonusOnScreen,
  skipBonusRound,
  startBonusPractice,
  startBonusRound,
  stopBonusRound,
  teamTotals,
  type ActionResult,
} from './bonusGame';
import { useBonusRunner } from './bonusRunner';
import { useOpenTies } from './useTies';
import './bonus-host.css';

interface PageProps {
  db?: Db;
  eventId?: string;
}

const PHASE_TEXT: Record<BonusPhase, string> = {
  closed: 'No tie',
  offered: 'Waiting for Start',
  countdown: 'Starting',
  open: 'Running',
  locked: 'Time is up, counting late answers',
  done: 'Result is in',
  skipped: 'Skipped',
};

/** Bonus round host page (/host/bonus), behind the staff PIN (#209). */
export default function BonusHostPage({ db = appDb, eventId = EVENT_ID }: PageProps) {
  return (
    <PinGate title="Bonus round" db={db} eventId={eventId}>
      <BonusHost db={db} eventId={eventId} />
    </PinGate>
  );
}

function BonusHost({ db, eventId }: Required<PageProps>) {
  useBonusRunner(db, eventId);
  useDisplayWakeLock(true);
  const state = readBonusState(useDbValue<unknown>(db, bonusGamePath(eventId)).value);
  const content = useDbValue<unknown>(db, bonusContentPath(eventId)).value;
  const ready = useDbValue<Record<string, number>>(db, bonusReadyPath(eventId, state.roundId ?? '_none')).value;
  const presence = useDbValue<PresenceMap>(db, eventPath('presence', eventId)).value;
  const winnersStep = normalizePublic(useDbValue<object>(db, winnersPublicPath(eventId)).value).step;
  const feudEnd = useDbValue<unknown>(db, feudGamePath(eventId) + '/endedAt');
  const { ties, teams, places } = useOpenTies(db, eventId);
  const now = useNow(db, 250);
  const phase = bonusPhase(state, now);
  const questionCount = readyBonusQuestions(readBonusQuestions(content)).length;

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState<'again' | 'stop' | null>(null);

  const run = async (action: () => Promise<ActionResult>) => {
    if (busy) return;
    setBusy(true);
    setConfirming(null);
    try {
      setMessage((await action()).message);
    } catch {
      setMessage('Could not save. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  const step = { phase, roundId: state.roundId };
  const offered = phase === 'offered';
  const running = phase === 'countdown' || phase === 'open' || phase === 'locked';
  const beforeFeudEnd = phase === 'closed' && feudEnd.loaded && typeof feudEnd.value !== 'number';
  const statusText = beforeFeudEnd ? 'Waiting for Family Feud to end' : PHASE_TEXT[phase];
  const readyCount = state.teamIds.filter((id) => ready?.[id]).length;

  return (
    <section className="page bonus-host">
      <h1>
        <Icon name="crown" size={28} /> Bonus round
      </h1>
      <NightPlanBackLink db={db} eventId={eventId} currentPath="/host/bonus" />
      <p className="host-projector-warning" data-testid="host-projector-warning">
        <strong>{HOST_PROJECTOR_WARNING}</strong>
      </p>
      <p className="muted">
        <a href="/screen" target="_blank" rel="noreferrer">Open big screen (/screen)</a>
      </p>
      {message ? (
        <p role="status" data-testid="bonus-message">
          {message}
        </p>
      ) : null}
      {offered || running || state.practice ? null : <BonusCard db={db} eventId={eventId} />}

      <section className="bonus-host-card" aria-labelledby="bonus-now-title" data-testid="bonus-status" data-phase={phase}>
        <h2 id="bonus-now-title">Game</h2>
        <p>
          Status:{' '}
          <strong className="bonus-status" data-testid="bonus-game-status">
            {statusText}
            {state.practice ? ' · ' + PRACTICE_LABEL : ''}
          </strong>
        </p>
        {phase === 'closed' ? (
          <>
            <p data-testid="bonus-no-tie">Only for teams that are tied for a top {places} place after Family Feud</p>
            <p className="muted">
              {beforeFeudEnd
                ? 'When Family Feud ends, any tied teams are called here by themselves. Until then you can try a practice round below.'
                : 'You can try a practice round below with any teams you pick.'}
            </p>
            <div className="bonus-buttons">
              <button type="button" className="btn btn-primary bonus-main" data-testid="bonus-start" disabled>
                Start
              </button>
            </div>
          </>
        ) : null}

        {offered ? (
          <>
            <TieList
              db={db}
              eventId={eventId}
              ties={ties}
              teams={teams}
              note={(id) => <ReadyNote ready={Boolean(ready?.[id])} connected={isLeaderConnected(presence, id, now)} />}
            />
            <p>
              {readyCount} of {state.teamIds.length} teams are ready. You can start without waiting.
            </p>
            <p className={questionCount < BONUS_MIN_QUESTIONS ? 'bonus-warning' : 'muted'} data-testid="bonus-question-count">
              {questionCount} questions are ready.
              {questionCount < BONUS_MIN_QUESTIONS ? ' A fast team can run out. Add more on the ' : ' '}
              {questionCount < BONUS_MIN_QUESTIONS ? <Link to="/host/questions">question board</Link> : null}
            </p>
            <div className="bonus-buttons">
              <button
                type="button"
                className="btn btn-primary bonus-main"
                data-testid="bonus-start"
                disabled={busy || inBonusCooldown(state, now) || questionCount === 0}
                onClick={() => run(() => startBonusRound(db, eventId, db.now(), step))}
              >
                Start
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || inBonusCooldown(state, now)}
                onClick={() => run(() => skipBonusRound(db, eventId, db.now(), step))}
              >
                Skip
              </button>
            </div>
          </>
        ) : null}

        {running ? (
          <>
            {phase === 'locked' ? null : (
              <p className="bonus-host-timer" data-testid="bonus-host-timer">
                {bonusSecondsLeft(phase === 'countdown' ? state.opensAt : state.endsAt, now)}
              </p>
            )}
            <Confirm
              open={confirming === 'stop'}
              label="Stop the round"
              question="Stop now? No result is saved, and you can start again."
              yes="Yes, stop"
              busy={busy}
              onOpen={(on) => setConfirming(on ? 'stop' : null)}
              onYes={() => run(() => stopBonusRound(db, eventId))}
            />
          </>
        ) : null}

        {running || phase === 'done' ? <Scores db={db} eventId={eventId} final={phase === 'done'} teams={teams} /> : null}

        {phase === 'done' && state.practice ? (
          <button type="button" className="btn btn-primary bonus-main" disabled={busy} onClick={() => run(() => endBonusPractice(db, eventId))}>
            End practice
          </button>
        ) : null}
        {phase === 'done' && !state.practice ? (
          <div className="bonus-buttons">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => setBonusOnScreen(db, eventId, !state.onScreen))}>
              {state.onScreen ? 'Show the leaderboard on the big screen' : 'Show the result on the big screen'}
            </button>
            <Link className="btn" to="/host/winners">
              Go to winners
            </Link>
            {winnersStep === 'idle' ? (
              <Confirm
                open={confirming === 'again'}
                label="Run again"
                question="Run the round again? This result is deleted."
                yes="Yes, run again"
                busy={busy}
                onOpen={(on) => setConfirming(on ? 'again' : null)}
                onYes={() => run(() => runBonusAgain(db, eventId))}
              />
            ) : null}
          </div>
        ) : null}
      </section>

      {running || state.practice ? null : <Practice teams={teams} db={db} eventId={eventId} busy={busy} run={run} />}
    </section>
  );
}

function ReadyNote({ ready, connected }: { ready: boolean; connected: boolean }) {
  return (
    <span className={'bonus-ready' + (ready ? ' is-ready' : connected ? '' : ' is-offline')}>
      {ready ? 'Ready' : connected ? 'Not ready yet' : 'Phone is offline'}
    </span>
  );
}

function Confirm({
  open,
  label,
  question,
  yes,
  busy,
  onOpen,
  onYes,
}: {
  open: boolean;
  label: string;
  question: string;
  yes: string;
  busy: boolean;
  onOpen: (open: boolean) => void;
  onYes: () => void;
}) {
  if (!open) {
    return (
      <button type="button" className="btn" disabled={busy} onClick={() => onOpen(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="bonus-confirm" role="group" aria-label={question}>
      <p>{question}</p>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={onYes}>
        {yes}
      </button>
      <button type="button" className="btn" onClick={() => onOpen(false)}>
        Cancel
      </button>
    </div>
  );
}

/** Live scores, and after the round the result with the new place of each team. */
function Scores({ db, eventId, final, teams }: Required<PageProps> & { final: boolean; teams: Record<string, Team> }) {
  const state = readBonusState(useDbValue<unknown>(db, bonusGamePath(eventId)).value);
  const log = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId)).value;
  const nicknames = useNicknames(db, eventId);
  const totals = useMemo(() => teamTotals(teams, log), [teams, log]);
  const places = new Map(rankWithTieOrder(totals, state.order).map((t) => [t.teamId, t]));
  const ids = final ? finalRaceOrder(state.teamIds, state.scores) : raceOrder(state.teamIds, state.scores);
  const showPlace = final && !state.practice;
  return (
    <>
      {showPlace && isTieOrderStale(totals, state.order) ? (
        <p role="alert" className="bonus-warning">
          A score changed after the round, so its order no longer counts for the teams that are not tied any more.
        </p>
      ) : null}
      <table className="bonus-scores" data-testid="bonus-scores">
        <thead>
          <tr>
            <th scope="col">Team</th>
            <th scope="col">Right</th>
            <th scope="col">Wrong</th>
            <th scope="col">Score</th>
            {showPlace ? <th scope="col">Place</th> : null}
          </tr>
        </thead>
        <tbody>
          {ids.map((id) => {
            const s = state.scores[id];
            return (
              <tr key={id} data-team={id}>
                <th scope="row">
                  <TeamLabel team={teams[id]} nickname={nicknames.of(id)} on={nicknames.on} />
                </th>
                <td>{s?.right ?? 0}</td>
                <td>{s?.wrong ?? 0}</td>
                <td>{s?.score ?? 0}</td>
                {showPlace ? <td>{places.get(id)?.rank}</td> : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function Practice({
  db,
  eventId,
  teams,
  busy,
  run,
}: Required<PageProps> & {
  teams: Record<string, Team>;
  busy: boolean;
  run: (action: () => Promise<ActionResult>) => void;
}) {
  const nicknames = useNicknames(db, eventId);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const ids = Object.keys(teams).sort((a, b) => compareTeams(teams[a], teams[b]));
  return (
    <details className="bonus-host-card" data-testid="bonus-practice">
      <summary>Practice round</summary>
      <p className="muted">5 easy questions made for practice, with any teams you pick. It never changes points or places.</p>
      <div className="bonus-practice-teams">
        {ids.map((id) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={picked.includes(id)}
              onChange={(e) => setPicked(e.target.checked ? [...picked, id] : picked.filter((p) => p !== id))}
            />
            <TeamLabel team={teams[id]} nickname={nicknames.of(id)} on={nicknames.on} />
          </label>
        ))}
      </div>
      <button
        type="button"
        className="btn"
        disabled={busy || picked.length < 2}
        onClick={() => run(() => startBonusPractice(db, eventId, picked))}
      >
        Start practice with {picked.length} teams
      </button>
    </details>
  );
}
