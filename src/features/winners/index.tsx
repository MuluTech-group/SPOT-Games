import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import type { Guest, ScoreEntry, Settings, Team } from '../../lib/domain/types';
import {
  buildResults,
  nextButtonLabel,
  nextStep,
  normalizeFrozen,
  normalizePublic,
  placeName,
  resultsChanged,
  stepLabel,
  winnersFrozenPath,
  winnersPublicPath,
  type FrozenResults,
  type WinnerTeam,
  type WinnersPublicState,
} from './winnersData';
import { endCeremony, goBack, prepare, showNext } from './winnersGame';
import './winners.css';

interface PageProps {
  db?: Db;
  eventId?: string;
}

function useValue<T>(db: Db, path: string): T | null {
  const [state, setState] = useState<{ path: string; value: T | null }>({ path, value: null });
  useEffect(() => db.subscribe<T>(path, (value) => setState({ path, value })), [db, path]);
  return state.path === path ? state.value : null;
}

function useLiveResults(db: Db, eventId: string): WinnerTeam[] {
  const teams = useValue<Record<string, Team>>(db, eventPath('teams', eventId));
  const guests = useValue<Record<string, Guest>>(db, eventPath('guests', eventId));
  const log = useValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const settings = useValue<Settings>(db, eventPath('settings', eventId));
  return buildResults(teams, guests, log, settings?.teamColors);
}

/** Winners host controls (/host/winners), behind the staff PIN. */
export default function WinnersHostPage({ db = appDb, eventId = EVENT_ID }: PageProps) {
  return (
    <PinGate title="Winners" db={db} eventId={eventId}>
      <WinnersHost db={db} eventId={eventId} />
    </PinGate>
  );
}

function WinnersHost({ db, eventId }: { db: Db; eventId: string }) {
  const live = useLiveResults(db, eventId);
  const frozen = normalizeFrozen(useValue<Partial<FrozenResults>>(db, winnersFrozenPath(eventId)));
  const pub = normalizePublic(useValue<Partial<WinnersPublicState>>(db, winnersPublicPath(eventId)));
  const [message, setMessage] = useState<string | null>(null);
  const step = pub.step;
  const started = step !== 'idle' && frozen !== null;
  const changed = started && resultsChanged(frozen, live);
  const preview = (started && frozen ? frozen.teams : live).filter((t) => t.rank <= 3);

  const run = (p: Promise<{ message: string }>) => {
    p.then((r) => setMessage(r.message)).catch(() => setMessage('Could not save. Check the connection and try again.'));
  };

  const teams = frozen?.teams ?? [];
  const atEnd = started && nextStep(step, teams) === step;

  return (
    <section className="page winners-host">
      <h1>Winners</h1>
      <p>
        <Link to="/host">Back to host</Link> ·{' '}
        <a href="/winners" target="_blank" rel="noreferrer">
          Open winners screen
        </a>
      </p>
      {message ? <p role="status">{message}</p> : null}
      <p data-testid="winners-step">
        Step: <strong>{stepLabel(step)}</strong>
      </p>

      <section className="winners-card" aria-labelledby="winners-preview-title">
        <h2 id="winners-preview-title">Preview: top 3 {started ? '(frozen)' : '(live)'}</h2>
        {preview.length === 0 ? <p className="muted">No teams yet.</p> : null}
        <ol className="winners-preview" data-testid="winners-preview">
          {preview.map((t) => (
            <li key={t.teamId}>
              {placeName(t.rank)}: {t.name} · {t.points} pt
            </li>
          ))}
        </ol>
      </section>

      {changed ? (
        <p role="alert" className="winners-changed" data-testid="winners-changed">
          Scores changed after Prepare. The ceremony still uses the frozen results.{' '}
          <button type="button" onClick={() => run(prepare(db, eventId))}>
            Prepare again
          </button>
        </p>
      ) : null}

      <div className="winners-buttons">
        {!started ? (
          <button type="button" className="btn btn-primary" onClick={() => run(prepare(db, eventId))} disabled={live.length === 0}>
            Prepare
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-primary winners-main"
              data-testid="winners-next"
              onClick={() => run(showNext(db, eventId))}
              disabled={atEnd}
            >
              {nextButtonLabel(step, teams)}
            </button>
            <button type="button" className="btn" onClick={() => run(goBack(db, eventId))} disabled={step === 'prepared'}>
              Back
            </button>
            <button type="button" className="btn" onClick={() => run(endCeremony(db, eventId))}>
              End
            </button>
          </>
        )}
      </div>
    </section>
  );
}

function Confetti() {
  const pieces = Array.from({ length: 60 }, (_, i) => i);
  return (
    <div className="winners-confetti" aria-hidden="true" data-testid="winners-confetti">
      {pieces.map((i) => (
        <span
          key={i}
          style={{
            left: (i * 37) % 100 + '%',
            animationDelay: ((i * 13) % 30) / 10 + 's',
            backgroundColor: ['#b91c1c', '#eab308', '#1d4ed8', '#15803d', '#f59e0b'][i % 5],
          }}
        />
      ))}
    </div>
  );
}

function PlaceBlock({ place, teams, big }: { place: number; teams: WinnerTeam[]; big?: boolean }) {
  return (
    <div className={'winners-place' + (big ? ' winners-place-big' : '')} data-testid={'winners-place-' + place}>
      <h2>{placeName(place)}</h2>
      <div className="winners-place-teams">
        {teams.map((t) => (
          <div key={t.teamId} className="winners-team" style={{ borderColor: t.colorHex || undefined }}>
            <p className="winners-team-name">
              <span className="winners-swatch" style={{ backgroundColor: t.colorHex || undefined }} aria-hidden="true" />
              {t.name}
            </p>
            <p className="winners-team-points">{t.points} points</p>
            {t.members.length ? <p className="winners-team-members">{t.members.join(', ')}</p> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Public winners screen (/winners). Shows only what the host has revealed. */
export function WinnersScreen({ db = appDb, eventId = EVENT_ID }: PageProps) {
  const pub = normalizePublic(useValue<Partial<WinnersPublicState>>(db, winnersPublicPath(eventId)));
  const firstShown = pub.places.some((p) => p.place === 1);
  const latest = pub.places.length ? pub.places[pub.places.length - 1] : null;

  return (
    <section className="winners-screen" data-testid="winners-screen">
      {firstShown ? <Confetti /> : null}
      {pub.step === 'idle' ? <p className="winners-wait">Winners coming soon…</p> : null}
      {pub.step === 'prepared' ? <p className="winners-wait">And the winners are…</p> : null}
      {pub.step === 'top10' && pub.top10 ? (
        <>
          <h1>Top 10</h1>
          <ol className="winners-top10" data-testid="winners-top10">
            {pub.top10.map((t) => (
              <li key={t.teamId}>
                <strong>{t.rank}</strong>
                <span className="winners-swatch" style={{ backgroundColor: t.colorHex || undefined }} aria-hidden="true" />
                <span>{t.name}</span>
                <span>{t.points}</span>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <>
          {latest ? <PlaceBlock place={latest.place} teams={latest.teams} big /> : null}
          {pub.places.length > 1 ? (
            <div className="winners-earlier">
              {pub.places.slice(0, -1).map((p) => (
                <PlaceBlock key={p.place} place={p.place} teams={p.teams} />
              ))}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
