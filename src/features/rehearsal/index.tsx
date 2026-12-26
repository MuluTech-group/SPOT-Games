import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { PinGate } from '../auth/PinGate';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import { useDbValue } from '../board/useBoard';
import {
  MAX_PRETEND_TEAMS,
  MIN_PRETEND_TEAMS,
  addPretendTeams,
  clampTeamCount,
  findPretendTeamIds,
  type GuestMap,
  type TeamMap,
} from './pretendTeams';
import { PlayAlong, readGameLines, type GameStatusLine } from './playAlong';
import { currentRehearsalEnv, isRehearsalAllowed, type RehearsalEnv } from './rehearsalGuard';
import './rehearsal.css';

export interface RehearsalPageProps {
  db?: Db;
  eventId?: string;
  /** Environment used by the production guard (defaults to the running app's). */
  env?: RehearsalEnv;
  /** Play along timing (tests use shorter delays). */
  playAlongTiming?: { minDelayMs?: number; maxDelayMs?: number; tickMs?: number; random?: () => number };
}

/** Rehearsal mode (/host/rehearsal), behind the staff PIN and only for non-production. */
export default function RehearsalPage({ db = appDb, eventId = EVENT_ID, env, playAlongTiming }: RehearsalPageProps) {
  return (
    <PinGate title="Rehearsal mode" db={db} eventId={eventId}>
      <RehearsalGate db={db} eventId={eventId} env={env} playAlongTiming={playAlongTiming} />
    </PinGate>
  );
}

function RehearsalGate({ db, eventId, env, playAlongTiming }: Required<Pick<RehearsalPageProps, 'db' | 'eventId'>> & RehearsalPageProps) {
  const resolved = env ?? currentRehearsalEnv();
  if (!isRehearsalAllowed(resolved)) {
    return (
      <section className="page rehearsal-page" data-testid="rehearsal-not-available">
        <h1><Icon name="clapper" size={28} /> Rehearsal mode</h1>
        <p role="status">Not available</p>
        <p className="muted">Rehearsal mode only works on the dev and test sites, or in DEMO MODE.</p>
        <p>
          <Link to="/host">Back to host</Link>
        </p>
      </section>
    );
  }
  return <RehearsalContent db={db} eventId={eventId} env={resolved} playAlongTiming={playAlongTiming} />;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function RehearsalContent({
  db,
  eventId,
  env,
  playAlongTiming,
}: {
  db: Db;
  eventId: string;
  env: RehearsalEnv;
  playAlongTiming?: RehearsalPageProps['playAlongTiming'];
}) {
  const teams = useDbValue<TeamMap>(db, eventPath('teams', eventId));
  const guests = useDbValue<GuestMap>(db, eventPath('guests', eventId));
  const pretendCount = findPretendTeamIds(teams.value, guests.value).length;

  const [count, setCount] = useState(MAX_PRETEND_TEAMS);
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [playAlong, setPlayAlong] = useState(false);
  const runner = useRef<PlayAlong | null>(null);
  const [lines, setLines] = useState<GameStatusLine[]>([]);

  async function onAdd() {
    if (addingRef.current) return;
    addingRef.current = true;
    setAdding(true);
    setError(null);
    setMessage(null);
    const total = clampTeamCount(count);
    setProgress('Adding team 0 of ' + total + '…');
    try {
      const r = await addPretendTeams(db, eventId, total, {
        env,
        onProgress: (done, t) => setProgress('Adding team ' + done + ' of ' + t + '…'),
      });
      if (r.ok) setMessage(r.message);
      else setError(r.message);
    } catch (e) {
      setError('Could not add pretend teams: ' + errText(e));
    } finally {
      addingRef.current = false;
      setAdding(false);
      setProgress(null);
    }
  }

  // Play along runner lives as long as the switch is on.
  useEffect(() => {
    if (!playAlong) return;
    const p = new PlayAlong(db, eventId, { env, ...(playAlongTiming ?? {}) });
    runner.current = p;
    p.start();
    return () => {
      p.stop();
      runner.current = null;
    };
  }, [playAlong, db, eventId, env, playAlongTiming]);

  // Live status lines, refreshed twice a second.
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      readGameLines(db, eventId)
        .then((l) => {
          if (!cancelled) setLines(l);
        })
        .catch(() => undefined);
    };
    refresh();
    const t = window.setInterval(refresh, 500);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [db, eventId, teams.value, guests.value]);

  return (
    <section className="page rehearsal-page" data-testid="rehearsal-page">
      <h1><Icon name="clapper" size={28} /> Rehearsal mode</h1>
      <p className="rehearsal-banner" data-testid="rehearsal-banner">
        <Icon name="clapper" size={20} /> Practice run only: this is not the real event.
      </p>
      <p>
        <Link to="/host">Back to host</Link>
      </p>
      <p className="muted">Pretend teams join, answer each open game and get scored like real teams.</p>
      <p className="muted" data-testid="rehearsal-rules">
        Pretend teams follow the new rules: each gets a team number and a free packet number, and fills up with 10
        members, so it gets early arrival points for its place. They answer Unscramble the verse for their own packet.
        In Emoji and Family Feud they press Submit, so they can get the speed bonus. The practice question gives no
        points and does not lock the verse. When "Comeback questions" is on, the bottom half gets double points on the
        last Family Feud questions.
      </p>

      <section className="rehearsal-card" aria-labelledby="rehearsal-teams-title">
        <h2 id="rehearsal-teams-title">Pretend teams</h2>
        <p data-testid="rehearsal-team-count">
          Pretend teams now: <strong>{pretendCount}</strong>
        </p>
        <label htmlFor="rehearsal-count">How many to add (1 to 30)</label>
        <input
          id="rehearsal-count"
          type="number"
          inputMode="numeric"
          min={MIN_PRETEND_TEAMS}
          max={MAX_PRETEND_TEAMS}
          value={count}
          onChange={(e) => setCount(clampTeamCount(e.target.value))}
        />
        <button type="button" className="btn btn-primary" disabled={adding} onClick={() => void onAdd()}>
          {adding ? 'Adding…' : 'Add pretend teams'}
        </button>
        {progress ? (
          <p role="status" data-testid="rehearsal-progress">
            {progress}
          </p>
        ) : null}
        {message ? <p role="status">{message}</p> : null}
        {error ? (
          <p role="alert" className="rehearsal-error">
            {error}
          </p>
        ) : null}
      </section>

      <section className="rehearsal-card" aria-labelledby="rehearsal-play-title">
        <h2 id="rehearsal-play-title">Play along</h2>
        <label className="rehearsal-switch">
          <input
            type="checkbox"
            role="switch"
            checked={playAlong}
            onChange={(e) => setPlayAlong(e.target.checked)}
            data-testid="rehearsal-play-along"
          />
          Play along
        </label>
        <p className="muted">
          While on, each pretend team answers any open game after a random delay. Teams with a real leader page
          connected are skipped.
        </p>
        <p role="status" data-testid="rehearsal-play-state">
          {playAlong ? 'Play along is on.' : 'Play along is off.'}
        </p>
      </section>

      <section className="rehearsal-card" aria-labelledby="rehearsal-live-title">
        <h2 id="rehearsal-live-title">Live</h2>
        {lines.length === 0 ? <p className="muted">No game has been opened yet.</p> : null}
        <ul className="rehearsal-live" aria-live="polite">
          {lines.map((l) => (
            <li key={l.kind} data-testid={'rehearsal-line-' + l.kind}>
              <strong>{l.label}</strong>: {l.answered} of {l.total} teams submitted
              {l.scoringText ? <span className="rehearsal-scoring"> · {l.scoringText}</span> : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="rehearsal-card" aria-labelledby="rehearsal-cleanup-title">
        <h2 id="rehearsal-cleanup-title">Clean up</h2>
        <p>
          <Link to="/settings/event">Start fresh</Link> archives and clears the teams, guests, scores and games.
        </p>
      </section>
    </section>
  );
}
