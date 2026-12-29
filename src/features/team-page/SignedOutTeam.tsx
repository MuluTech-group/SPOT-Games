import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { displayTeamName } from '../../lib/domain/teams';
import { NAME_FORM_PROMPT, signedOutMessage } from '../../lib/domain/leadership';
import type { Team } from '../../lib/domain/types';
import type { TeamLeadershipState } from './useTeamLeadership';

/** Shown on a phone that is no longer the team's leader phone. */
export default function SignedOutTeam({
  team,
  state,
  children,
}: {
  team: Team;
  state: TeamLeadershipState;
  /** Shown under the message, for example how to play. */
  children?: ReactNode;
}) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await state.returnAsLeader(typedName);
      if (!result.ok) setError(result.error);
    } catch {
      setError('Could not open the team page. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="page team-page" data-view-only="true" data-game-open="false" data-testid="team-signed-out">
      <div className="team-section" role="status">
        <p>{signedOutMessage(displayTeamName(team))}</p>
        {state.passedToName ? (
          <p data-testid="leadership-passed-notice">
            You passed leadership to <strong>{state.passedToName}</strong>
          </p>
        ) : null}
      </div>
      {open ? (
        <section className="team-section pass-leadership-section">
          <form onSubmit={submit} className="pass-leadership-form" noValidate>
            <label htmlFor={uid + '-name'} className="pass-leadership-prompt">
              {NAME_FORM_PROMPT}
            </label>
            <input
              id={uid + '-name'}
              type="text"
              autoComplete="name"
              className="pass-leadership-input"
              placeholder="Full name"
              value={typedName}
              disabled={busy}
              onChange={(e) => {
                setTypedName(e.target.value);
                setError(null);
              }}
            />
            {error ? (
              <p role="alert" className="pass-leadership-error" data-testid="leadership-name-error">
                {error}
              </p>
            ) : null}
            <div className="pass-leadership-actions">
              <button type="submit" className="btn btn-primary pass-leadership-btn" disabled={busy}>
                Become team leader
              </button>
              <button type="button" className="btn pass-leadership-btn" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : (
        <button type="button" className="btn pass-leadership-btn" onClick={() => setOpen(true)}>
          Type the current leader's full name
        </button>
      )}
      {children}
    </section>
  );
}
