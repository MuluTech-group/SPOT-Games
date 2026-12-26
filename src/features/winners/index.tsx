import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import { Icon } from '../../components/Icon';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { formatTeamLabel } from '../../lib/domain/nickname';
import { NightPlanBackLink } from '../host/NightPlanBackLink';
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

const CONFETTI_COLORS = [
  'var(--gold)',
  'var(--choice-a)',
  'var(--choice-b)',
  'var(--choice-c)',
  'var(--choice-d)',
] as const;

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

function WinnersTable({
  teams,
  nicknames,
  staff = false,
  className,
  wrapClassName,
  testId,
}: {
  teams: WinnerTeam[];
  nicknames: ReturnType<typeof useNicknames>;
  staff?: boolean;
  className?: string;
  wrapClassName?: string;
  testId: string;
}) {
  return (
    <div className={'winners-table-wrap' + (wrapClassName ? ' ' + wrapClassName : '')}>
      <table className={'winners-table' + (className ? ' ' + className : '')} data-testid={testId}>
        <colgroup>
          <col className="winners-col-place" />
          <col className="winners-col-name" />
          <col className="winners-col-points" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="winners-col-num">
              Place
            </th>
            <th scope="col" className="winners-col-name-head">
              Name
            </th>
            <th scope="col" className="winners-col-num">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {teams.map((t) => (
            <tr key={t.teamId} data-rank={t.rank}>
              <td className="winners-table-place">
                <span className="winners-table-place-inner">
                  {t.rank <= 3 ? (
                    <Icon name="crown" filled className={'winners-crown winners-crown-' + t.rank} />
                  ) : null}
                  <span>{t.rank}</span>
                </span>
              </td>
              <td className="winners-table-name">
                <span
                  className="winners-table-team"
                  title={formatTeamLabel(t, nicknames.of(t.teamId), { on: nicknames.on, staff })}
                >
                  <span
                    className="winners-swatch"
                    style={{ backgroundColor: t.colorHex || undefined }}
                    aria-hidden="true"
                  />
                  <span className="winners-table-name-text">
                    <TeamLabel team={t} nickname={nicknames.of(t.teamId)} on={nicknames.on} staff={staff} />
                  </span>
                </span>
              </td>
              <td className="winners-table-points">{t.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Winners host controls (/host/winners), behind the staff PIN. */
export default function WinnersHostPage({ db = appDb, eventId = EVENT_ID }: PageProps) {
  return (
    <PinGate title="Winners" db={db} eventId={eventId}>
      <WinnersHost db={db} eventId={eventId} />
    </PinGate>
  );
}

export function WinnersHost({ db = appDb, eventId = EVENT_ID }: PageProps) {
  const live = useLiveResults(db, eventId);
  const hostNicknames = useNicknames(db, eventId);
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
      <h1 className="winners-host-title">
        <Icon name="trophy" size={28} />
        Winners
      </h1>
      <NightPlanBackLink db={db} eventId={eventId} currentPath="/host/winners" />
      <div className="winners-host-links">
        <Link to="/host" className="winners-link-pill">
          <Icon name="home" size={18} />
          Back to host
        </Link>
        <a href="/winners" target="_blank" rel="noreferrer" className="winners-link-pill">
          <Icon name="screen" size={18} />
          Open winners screen
        </a>
      </div>

      {message ? (
        <p role="status" className="winners-status">
          {message}
        </p>
      ) : null}

      <p className="winners-step" data-testid="winners-step">
        Step: <strong>{stepLabel(step)}</strong>
      </p>

      <section className="winners-card" aria-labelledby="winners-preview-title">
        <h2 id="winners-preview-title" className="winners-card-title">
          <Icon name="crown" size={20} filled className="winners-crown winners-crown-1" />
          Preview: top 3 {started ? '(frozen)' : '(live)'}
        </h2>
        {preview.length === 0 ? (
          <p className="muted">No scores yet.</p>
        ) : (
          <WinnersTable
            teams={preview}
            nicknames={hostNicknames}
            staff
            className="winners-preview"
            testId="winners-preview"
          />
        )}
      </section>

      {changed ? (
        <div role="alert" className="winners-changed" data-testid="winners-changed">
          <p className="winners-changed-text">
            Scores changed after Prepare. The ceremony still uses the frozen results.
          </p>
          <button type="button" className="btn" onClick={() => run(prepare(db, eventId))}>
            Prepare again
          </button>
        </div>
      ) : null}

      <section className="winners-card winners-controls-card" aria-label="Ceremony controls">
        <div className="winners-buttons">
          {!started ? (
            <button type="button" className="btn btn-primary winners-main" onClick={() => run(prepare(db, eventId))}>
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
            backgroundColor: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          }}
        />
      ))}
    </div>
  );
}

function PlaceBlock({
  place,
  teams,
  big,
  nicknames,
}: {
  place: number;
  teams: WinnerTeam[];
  big?: boolean;
  nicknames: ReturnType<typeof useNicknames>;
}) {
  return (
    <div
      className={'winners-place winners-place-' + place + (big ? ' winners-place-big' : '')}
      data-testid={'winners-place-' + place}
      data-teams={teams.length}
    >
      <div className="winners-place-head">
        <Icon name="crown" filled className={'winners-crown winners-crown-' + place} />
        <h2>{placeName(place)}</h2>
      </div>
      <div className="winners-place-teams">
        {teams.map((t) => (
          <div key={t.teamId} className="winners-team">
            <p
              className="winners-team-name"
              title={formatTeamLabel(t, nicknames.of(t.teamId), { on: nicknames.on })}
            >
              <span
                className="winners-swatch"
                style={{ backgroundColor: t.colorHex || undefined }}
                aria-hidden="true"
              />
              <span className="winners-team-text">
                <TeamLabel team={t} nickname={nicknames.of(t.teamId)} on={nicknames.on} />
              </span>
            </p>
            <p className="winners-team-points">{t.points} points</p>
            {t.members.length ? (
              <p className="winners-team-members" title={t.members.join(', ')}>
                {t.members.join(', ')}
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Public winners screen (/winners). Shows only what the host has revealed. */
export function WinnersScreen({ db = appDb, eventId = EVENT_ID }: PageProps) {
  const nicknames = useNicknames(db, eventId);
  const pub = normalizePublic(useValue<Partial<WinnersPublicState>>(db, winnersPublicPath(eventId)));
  const firstShown = pub.places.some((p) => p.place === 1);
  // Latest revealed place is shown big; earlier places stay on screen, smaller.
  const ordered = [...pub.places].reverse();
  const top10 = pub.step === 'top10' ? (pub.top10 ?? []) : null;
  const noScores =
    (pub.step === 'top10' && top10 !== null && top10.length === 0) ||
    ((pub.step === 'third' || pub.step === 'second' || pub.step === 'first') && pub.places.length === 0);

  return (
    <section className="winners-screen" data-testid="winners-screen" data-step={pub.step}>
      {firstShown ? <Confetti /> : null}
      {pub.step === 'idle' ? (
        <div className="winners-wait-box">
          <Icon name="trophy" className="winners-wait-icon" />
          <p className="winners-wait">Winners coming soon…</p>
        </div>
      ) : null}
      {pub.step === 'prepared' ? (
        <div className="winners-wait-box">
          <Icon name="crown" filled className="winners-wait-icon winners-crown-1" />
          <p className="winners-wait">And the winners are…</p>
        </div>
      ) : null}
      {noScores ? (
        <div className="winners-wait-box">
          <Icon name="trophy" className="winners-wait-icon" />
          <p className="winners-wait" data-testid="winners-empty">
            No scores yet
          </p>
        </div>
      ) : null}
      {top10 && top10.length > 0 ? (
        <div className="winners-top10-wrap">
          <h1 className="winners-top10-title">
            <Icon name="trophy" className="winners-top10-icon" />
            Top 10
          </h1>
          <WinnersTable
            teams={top10}
            nicknames={nicknames}
            className="winners-top10"
            wrapClassName="winners-top10-table-wrap"
            testId="winners-top10"
          />
        </div>
      ) : null}
      {!top10 && ordered.length > 0 ? (
        <div className={'winners-podium winners-podium-' + ordered.length} data-count={ordered.length}>
          {ordered.map((p, i) => (
            <PlaceBlock key={p.place} place={p.place} teams={p.teams} big={i === 0} nicknames={nicknames} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
