import { useEffect, useId, useMemo, useState } from 'react';
import { PinGate } from '../auth/PinGate';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import type { Db } from '../../lib/db/types';
import { scoreLogPath } from '../../lib/domain/score';
import { earlyArrivalClosedPath, readTeamSize } from '../../lib/domain/teams';
import type { Guest, Team } from '../../lib/domain/types';
import { buildEarlyArrivalView, type MapOf, type ScoreLogMap } from './earlybirdData';
import { Icon } from '../../components/Icon';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import './earlybird.css';

export interface EarlyBirdPageProps {
  db?: Db;
  eventId?: string;
}

/** Read-only early arrival page (/earlybird), behind the staff PIN. */
export default function Page({ db = appDb, eventId = EVENT_ID }: EarlyBirdPageProps) {
  return (
    <PinGate title="Early arrival" db={db} eventId={eventId}>
      <EarlyBirdContent db={db} eventId={eventId} />
    </PinGate>
  );
}

function useDbValue<T>(db: Db, path: string): { value: T | null; loaded: boolean } {
  const [state, setState] = useState<{ value: T | null; loaded: boolean; path: string }>({
    value: null,
    loaded: false,
    path,
  });
  useEffect(() => db.subscribe<T>(path, (value) => setState({ value, loaded: true, path })), [db, path]);
  if (state.path !== path) return { value: null, loaded: false };
  return { value: state.value, loaded: state.loaded };
}

function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  return new Date(ms).toLocaleTimeString();
}

function EarlyBirdContent({ db, eventId }: { db: Db; eventId: string }) {
  const nicknames = useNicknames(db, eventId);
  const id = useId();
  const teamsRes = useDbValue<MapOf<Team>>(db, eventPath('teams', eventId));
  const guestsRes = useDbValue<MapOf<Guest>>(db, eventPath('guests', eventId));
  const logRes = useDbValue<ScoreLogMap>(db, scoreLogPath(eventId));
  const teamSizeRes = useDbValue<unknown>(db, eventPath('settings/teamSize', eventId));
  const closedRes = useDbValue<number>(db, earlyArrivalClosedPath(eventId));
  const [online, setOnline] = useState(true);
  useEffect(() => db.subscribeConnection(setOnline), [db]);

  const teamSize = readTeamSize(teamSizeRes.value);
  const closedAt = closedRes.value;
  const loaded = teamsRes.loaded && guestsRes.loaded && logRes.loaded;

  const { fullTeams, notFullTeams } = useMemo(
    () => buildEarlyArrivalView(teamsRes.value, guestsRes.value, logRes.value, teamSize),
    [teamsRes.value, guestsRes.value, logRes.value, teamSize],
  );

  return (
    <section className="page earlybird-page">
      <h1>Early arrival</h1>
      {!online ? (
        <p role="status" className="earlybird-offline" data-testid="earlybird-offline">
          Offline — showing last loaded list.
        </p>
      ) : null}
      <p className="muted">
        Points are given automatically when a team reaches {teamSize} people. This list is read-only.
      </p>
      {closedAt != null ? (
        <p role="status" className="earlybird-status">
          Early arrival closed when Game 1 started ({formatTime(closedAt)}).
        </p>
      ) : null}

      <section className="earlybird-section" aria-labelledby={id + '-full'}>
        <h2 id={id + '-full'}><Icon name="clock" size={20} /> Teams that filled up ({fullTeams.length})</h2>
        {!loaded ? (
          <p className="muted">Loading…</p>
        ) : fullTeams.length === 0 ? (
          <p className="muted">No teams have filled up yet.</p>
        ) : (
          <div className="earlybird-preview">
            <table>
              <thead>
                <tr>
                  <th>Place</th>
                  <th>Team</th>
                  <th>Filled at</th>
                  <th>Points</th>
                </tr>
              </thead>
              <tbody>
                {fullTeams.map((row) => (
                  <tr key={row.teamId} className={row.undone ? 'is-undone' : undefined}>
                    <td>{row.place}</td>
                    <td><TeamLabel team={{ name: row.teamName }} nickname={nicknames.of(row.teamId)} on={nicknames.on} staff /></td>
                    <td>{formatTime(row.filledAt)}</td>
                    <td>
                      +{row.points}
                      {row.undone ? <span className="earlybird-tag"> Undone</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="earlybird-section" aria-labelledby={id + '-not-full'}>
        <h2 id={id + '-not-full'}>Not full yet ({notFullTeams.length})</h2>
        {!loaded ? (
          <p className="muted">Loading…</p>
        ) : notFullTeams.length === 0 ? (
          <p className="muted">{fullTeams.length === 0 ? 'No teams created yet.' : 'All teams are full.'}</p>
        ) : (
          <div className="earlybird-preview">
            <table>
              <thead>
                <tr>
                  <th>Team</th>
                  <th>People</th>
                  {closedAt != null ? <th>Points</th> : null}
                </tr>
              </thead>
              <tbody>
                {notFullTeams.map((row) => (
                  <tr key={row.teamId} className={row.closingUndone ? 'is-undone' : undefined}>
                    <td><TeamLabel team={{ name: row.teamName }} nickname={nicknames.of(row.teamId)} on={nicknames.on} staff /></td>
                    <td>
                      {row.memberCount} / {row.teamSize}
                    </td>
                    {closedAt != null ? (
                      <td>
                        {row.closingPoints != null ? (
                          <>
                            +{row.closingPoints}
                            {row.closingUndone ? <span className="earlybird-tag"> Undone</span> : null}
                          </>
                        ) : (
                          '0'
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}
