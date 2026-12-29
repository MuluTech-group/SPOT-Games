import { useState } from 'react';
import type { Db } from '../../lib/db/types';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import {
  allowNicknameAgain,
  removeNickname,
  setNicknamesOn,
} from '../../lib/domain/nickname';
import type { Team } from '../../lib/domain/types';
import { compareTeams, displayTeamName } from '../../lib/domain/teams';

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Host controls for team nicknames: the "Nicknames" switch and per-team remove / allow again. */
export function NicknameControls({
  db,
  eventId,
  teams,
}: {
  db: Db;
  eventId: string;
  teams: Record<string, Team> | null | undefined;
}) {
  const nicknames = useNicknames(db, eventId);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const list = Object.entries(teams ?? {})
    .filter(([, t]) => t != null)
    .map(([id, team]) => ({ id, team }))
    .sort((a, b) => compareTeams(a.team, b.team));

  async function run(action: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError('Could not change nicknames: ' + errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="host-section" aria-labelledby="host-nicknames-title" data-testid="host-nicknames">
      <h2 id="host-nicknames-title">Nicknames</h2>
      <label className="settings-check">
        <input
          type="checkbox"
          role="switch"
          checked={nicknames.on}
          disabled={busy}
          onChange={(e) => {
            const on = e.target.checked;
            void run(() => setNicknamesOn(db, eventId, on));
          }}
          data-testid="nicknames-toggle"
        />
        Nicknames
      </label>
      <p className="muted">
        On by default. Turn it off to hide every team nickname on every page, for example on the projector. Team names
        then show as before.
      </p>
      {nicknames.loaded && !nicknames.on ? (
        <p className="host-nicknames-off" role="status">
          <strong>Nicknames are off.</strong> No page shows them, also not the teams&apos; phones.
        </p>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {list.length === 0 ? <p className="muted">No teams yet.</p> : null}
      <ul className="host-nickname-list">
        {list.map(({ id, team }) => {
          const nick = nicknames.of(id);
          const blocked = nicknames.blocked(id);
          return (
            <li key={id} data-testid="host-nickname-row" data-team={id}>
              <TeamLabel team={team} nickname={nick} on={nicknames.on} />
              {nick ? (
                confirmId === id ? (
                  <span className="host-nickname-confirm" role="group" aria-label={'Remove nickname of ' + displayTeamName(team) + '?'}>
                    {' '}Remove nickname {nick}?{' '}
                    <button
                      type="button"
                      className="btn-small"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await removeNickname(db, id, eventId);
                          setConfirmId(null);
                        })
                      }
                    >
                      Yes, remove
                    </button>{' '}
                    <button type="button" className="btn-small" onClick={() => setConfirmId(null)}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn-small"
                    disabled={busy}
                    aria-label={'Remove nickname of ' + displayTeamName(team)}
                    onClick={() => setConfirmId(id)}
                  >
                    Remove nickname
                  </button>
                )
              ) : blocked ? (
                <>
                  <span className="muted"> Removed by the host</span>{' '}
                  <button
                    type="button"
                    className="btn-small"
                    disabled={busy}
                    aria-label={'Allow again for ' + displayTeamName(team)}
                    onClick={() => void run(() => allowNicknameAgain(db, id, eventId))}
                  >
                    Allow again
                  </button>
                </>
              ) : (
                <span className="muted"> No nickname</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
