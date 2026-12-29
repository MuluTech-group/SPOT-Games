import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Db } from '../../lib/db/types';
import type { Team } from '../../lib/domain/types';
import { useDbValue } from '../board/useBoard';
import {
  NICKNAMES_OFF_MESSAGE,
  NICKNAME_NOT_SAVED_MESSAGE,
  NICKNAME_OFFLINE_MESSAGE,
  NICKNAME_PENDING_MESSAGE,
  NicknameError,
  NICKNAME_SAVE_FAILED_MESSAGE,
  checkNickname,
  nicknameConfirmMessage,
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
  /** The checked nickname that waits for "Yes, save" in the pop-up. */
  const [pending, setPending] = useState<string | null>(null);
  /** Saved on this phone just now. */
  const [justSaved, setJustSaved] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(true);
  useEffect(() => db.subscribeConnection(setOnline), [db]);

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
      return;
    }
    setPending(checked.text);
  }

  /** Firebase waits for a connection instead of failing, so the phone has to say it. */
  const offline = online ? null : busy ? NICKNAME_PENDING_MESSAGE : NICKNAME_OFFLINE_MESSAGE;

  function goBack() {
    setPending(null);
    input.current?.focus();
  }

  async function onConfirm() {
    if (pending === null || !online) return;
    setBusy(true);
    setError(null);
    try {
      await saveNickname(db, team.id, pending, eventId);
      setText('');
      setJustSaved(true);
    } catch (err) {
      setError(err instanceof NicknameError ? err.message : NICKNAME_SAVE_FAILED_MESSAGE);
    } finally {
      setPending(null);
      setBusy(false);
    }
  }

  return (
    <section className="team-section team-nickname-card" aria-labelledby={id + '-title'} data-testid="nickname-card">
      <h2 id={id + '-title'}>Team nickname</h2>
      {hidden ? (
        <p className="team-nickname-off" data-testid="nickname-hidden-note">
          {NICKNAMES_OFF_MESSAGE}
        </p>
      ) : null}
      {saved ? (
        <p className="team-nickname-saved" data-testid="nickname-saved">
          {justSaved ? (
            <span role="status">
              Saved. Your team is now <strong>{saved}</strong>.
            </span>
          ) : (
            <>
              Your team nickname: <strong>{saved}</strong>. It is saved and can&apos;t be changed.
            </>
          )}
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
                ref={input}
                id={id + '-input'}
                type="text"
                value={text}
                maxLength={80}
                autoComplete="off"
                onChange={(e) => {
                  setText(e.target.value);
                  setError(null);
                }}
                data-testid="nickname-input"
              />
              <button type="submit" className="btn btn-primary" disabled={busy} data-testid="nickname-save">
                Save
              </button>
            </div>
            <p className="muted team-nickname-hint">
              {nicknameLength(text.trim())}/{NICKNAME_MAX}. You can save only once, so choose carefully.
            </p>
          </form>
          {text.trim() !== '' && pending === null && error === null ? (
            <p className="team-nickname-unsaved" data-testid="nickname-unsaved">
              {offline ?? NICKNAME_NOT_SAVED_MESSAGE}
            </p>
          ) : null}
          {pending !== null ? (
            <NicknameConfirm text={pending} busy={busy} offline={offline} onYes={() => void onConfirm()} onBack={goBack} />
          ) : null}
        </>
      )}
      {error ? (
        <p role="alert" className="team-nickname-error" data-testid="nickname-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** Pop-up over the page, so the second step can't be missed or scrolled past. */
function NicknameConfirm({
  text,
  busy,
  offline,
  onYes,
  onBack,
}: {
  text: string;
  busy: boolean;
  /** Why nothing is saved right now, or null when the phone is online. */
  offline: string | null;
  onYes: () => void;
  onBack: () => void;
}) {
  const id = useId();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = box.current;
    // A modal dialog keeps the focus inside. jsdom has no showModal, there it opens as a plain dialog.
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
  }, []);
  return (
    <dialog
      ref={box}
      className="team-nickname-confirm"
      aria-labelledby={id}
      data-testid="nickname-confirm"
      onCancel={(e) => {
        // Escape, or the back button on Android.
        e.preventDefault();
        if (!busy || offline) onBack();
      }}
    >
      <p id={id}>{nicknameConfirmMessage(text)}</p>
      {offline ? (
        <p className="team-nickname-offline" role="alert">
          {offline}
        </p>
      ) : null}
      <div className="team-nickname-confirm-actions">
        <button type="button" className="btn btn-primary" onClick={onYes} disabled={busy || offline !== null} data-testid="nickname-confirm-yes">
          {busy ? 'Saving…' : 'Yes, save'}
        </button>
        <button type="button" className="btn" onClick={onBack} disabled={busy && !offline}>
          Go back
        </button>
      </div>
    </dialog>
  );
}
