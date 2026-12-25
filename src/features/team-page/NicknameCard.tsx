import { useId, useState, type FormEvent } from 'react';
import type { Db } from '../../lib/db/types';
import type { Team } from '../../lib/domain/types';
import { useDbValue } from '../board/useBoard';
import {
  NICKNAME_CONFIRM_MESSAGE,
  NicknameError,
  NICKNAME_SAVE_FAILED_MESSAGE,
  checkNickname,
  isNicknameBlocked,
  nicknameLength,
  nicknameOf,
  nicknamesOn,
  saveNickname,
  NICKNAME_MAX,
  type NicknameBlockMap,
  type NicknameMap,
} from '../../lib/domain/nickname';
import type { TeamColor } from '../../lib/domain/types';

export interface NicknameCardProps {
  db: Db;
  eventId: string;
  team: Team & { id: string };
  /** True on a phone that is view only after passing leadership. */
  viewOnly: boolean;
}

/** Small "Team nickname" card on the leader page. Saving locks the nickname. */
export default function NicknameCard({ db, eventId, team, viewOnly }: NicknameCardProps) {
  const id = useId();
  const base = 'events/' + eventId;
  const nicknames = useDbValue<NicknameMap>(db, base + '/nicknames');
  const blocks = useDbValue<NicknameBlockMap>(db, base + '/nicknameBlocks');
  const setting = useDbValue<unknown>(db, base + '/settings/nicknamesOn');
  const colors = useDbValue<TeamColor[]>(db, base + '/settings/teamColors');
  const teams = useDbValue<Record<string, Team>>(db, base + '/teams');
  const [text, setText] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!nicknames.loaded || !blocks.loaded) return null;

  const saved = nicknameOf(nicknames.value, team.id);
  const blocked = isNicknameBlocked(blocks.value, team.id);
  const hidden = !nicknamesOn({ nicknamesOn: setting.value });

  function onSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const checked = checkNickname(text, colors.value, teams.value);
    if (!checked.ok) {
      setError(checked.error);
      setConfirming(false);
      return;
    }
    setPending(checked.text);
    setConfirming(true);
  }

  async function onConfirm() {
    if (pending === null) return;
    setBusy(true);
    setError(null);
    try {
      await saveNickname(db, team.id, pending, eventId);
      setConfirming(false);
      setPending(null);
      setText('');
    } catch (err) {
      setError(err instanceof NicknameError ? err.message : NICKNAME_SAVE_FAILED_MESSAGE);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="team-section team-nickname-card" aria-labelledby={id + '-title'} data-testid="nickname-card">
      <h2 id={id + '-title'}>Team nickname</h2>
      {saved ? (
        <p className="team-nickname-saved" data-testid="nickname-saved">
          Your team nickname: <strong>{saved}</strong>. It is saved and can&apos;t be changed.
        </p>
      ) : blocked ? (
        <p className="muted" data-testid="nickname-blocked">
          The host removed this team&apos;s nickname. It can&apos;t set a new one unless the host allows it.
        </p>
      ) : viewOnly ? (
        <p className="muted" data-testid="nickname-view-only">
          This team has no nickname. Only the leader can set one.
        </p>
      ) : (
        <>
          <form className="team-nickname-form" onSubmit={onSave} noValidate>
            <label htmlFor={id + '-input'}>Nickname (2 to {NICKNAME_MAX} characters)</label>
            <div className="team-nickname-row">
              <input
                id={id + '-input'}
                type="text"
                value={text}
                maxLength={80}
                autoComplete="off"
                onChange={(e) => {
                  setText(e.target.value);
                  setConfirming(false);
                  setError(null);
                }}
                data-testid="nickname-input"
              />
              <button type="submit" className="btn btn-primary" disabled={busy || confirming} data-testid="nickname-save">
                Save
              </button>
            </div>
            <p className="muted team-nickname-hint">
              {nicknameLength(text.trim())}/{NICKNAME_MAX}. You can save only once, so choose carefully.
            </p>
          </form>
          {confirming && pending !== null ? (
            <div className="team-nickname-confirm" role="group" aria-label={NICKNAME_CONFIRM_MESSAGE} data-testid="nickname-confirm">
              <p>{NICKNAME_CONFIRM_MESSAGE}</p>
              <p>
                <strong>{pending}</strong>
              </p>
              <button type="button" className="btn btn-primary" onClick={() => void onConfirm()} disabled={busy} data-testid="nickname-confirm-yes">
                Yes, save
              </button>{' '}
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setConfirming(false);
                  setPending(null);
                }}
                disabled={busy}
              >
                Cancel
              </button>
            </div>
          ) : null}
        </>
      )}
      {hidden && saved ? (
        <p className="muted" data-testid="nickname-hidden-note">
          The host has hidden nicknames for now.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="team-nickname-error" data-testid="nickname-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
