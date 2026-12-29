import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import TeamLabel from '../../components/TeamLabel';
import type { useNicknames } from '../../components/useNicknames';
import type { Db } from '../../lib/db/types';
import { effectiveLeaderId, type LeadershipMap } from '../../lib/domain/leadership';
import { formatTeamLabel } from '../../lib/domain/nickname';
import {
  formatEarlyArrivalMessage,
  moveGuest,
  removeGuest,
  renameGuest,
  type TeamWithId,
} from '../../lib/domain/teams';
import type { Guest } from '../../lib/domain/types';
import { PacketEditor } from './PacketEditor';

export interface MemberDialogProps {
  db: Db;
  eventId: string;
  guestId: string;
  guestsRaw: Record<string, Guest> | null;
  leadership: LeadershipMap;
  teams: readonly TeamWithId[];
  counts: Record<string, number>;
  teamSize: number;
  /** True after Game 1 started: packet numbers can't change any more. */
  packetsLocked: boolean;
  nicknames: ReturnType<typeof useNicknames>;
  /** Why a guest can't have this name, or null when the name is free. */
  nameProblem: (name: string, exceptGuestId?: string) => string | null;
  onLeader: (teamId: string, guestId: string) => Promise<void>;
  onShowQr: (teamId: string) => void;
  onRemoved: (guest: { id: string; name: string }) => void;
  runMutation: <T>(fn: () => Promise<T>) => Promise<T>;
  /** Closes the pop-up. The message says what was done. */
  onClose: (message?: string) => void;
}

type View = 'menu' | 'rename' | 'move' | 'remove' | 'packet';

/** Pop-up with everything staff can do with one member of a team. */
export function MemberDialog({
  db,
  eventId,
  guestId,
  guestsRaw,
  leadership,
  teams,
  counts,
  teamSize,
  packetsLocked,
  nicknames,
  nameProblem,
  onLeader,
  onShowQr,
  onRemoved,
  runMutation,
  onClose,
}: MemberDialogProps) {
  const id = useId();
  const box = useRef<HTMLDialogElement>(null);
  const guest = guestsRaw?.[guestId] ?? null;
  /** Name and team when the pop-up opened, for when another device changes them. */
  const [opened] = useState(guest);
  const [view, setView] = useState<View>('menu');
  const [name, setName] = useState(guest?.fullName ?? '');
  const [target, setTarget] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useLayoutEffect(() => {
    const dialog = box.current;
    const before = document.activeElement;
    // A modal dialog keeps the focus inside. jsdom has no showModal, there it opens as a plain dialog.
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    return () => {
      if (dialog?.open && typeof dialog.close === 'function') dialog.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  // Each step starts at its first control.
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
  }, [view]);

  const team = teams.find((t) => t.id === guest?.teamId);
  const isLeader = Boolean(team && effectiveLeaderId(team, leadership?.[team.id], guestsRaw) === guestId);
  const labelOf = (t: TeamWithId) => formatTeamLabel(t, nicknames.of(t.id), { on: nicknames.on });
  const openedTeam = teams.find((t) => t.id === opened?.teamId);
  const shownName = guest?.fullName ?? opened?.fullName ?? 'This guest';
  const problem = view === 'rename' ? nameProblem(name, guestId) : null;

  function go(next: View) {
    setError(null);
    setView(next);
  }

  /** Runs one action. An error stays in the pop-up, which stays open. */
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function showQr(teamId: string) {
    onClose(shownName + ' is now the leader' + (team ? ' of ' + labelOf(team) : '') + '.');
    onShowQr(teamId);
  }

  /** Escape, the close button, or a tap outside. After "Make leader" the QR code still opens. */
  function dismiss() {
    if (view === 'packet' && team) showQr(team.id);
    else onClose();
  }

  const makeLeader = () =>
    run(async () => {
      if (!team) return;
      await onLeader(team.id, guestId);
      if (team.packetNumber == null && !packetsLocked) setView('packet');
      else showQr(team.id);
    });

  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (problem || !name.trim()) return;
    void run(async () => {
      await renameGuest(db, guestId, name, eventId);
      onClose('Renamed to ' + name.trim().replace(/\s+/g, ' ') + '.');
    });
  };

  const move = (e: FormEvent) => {
    e.preventDefault();
    const to = teams.find((t) => t.id === target);
    if (!to) return;
    void run(async () => {
      const moved = await runMutation(() => moveGuest(db, guestId, to.id, eventId));
      const early = moved.earlyArrival ? ' ' + formatEarlyArrivalMessage(labelOf(to), moved.earlyArrival) + '.' : '';
      onClose(shownName + ' was moved to ' + labelOf(to) + '.' + early);
    });
  };

  const remove = () =>
    run(async () => {
      const removed = await removeGuest(db, guestId, eventId);
      onRemoved({ id: guestId, name: shownName });
      onClose(
        shownName + ' was removed. You can undo it above the guest list.' +
          (removed.wasLeader ? ' They were the leader' + (team ? ' of ' + labelOf(team) : '') + ': a new leader is needed.' : ''),
      );
    });

  let content;
  if (!guest && !busy) {
    content = (
      <>
        <p role="alert">{shownName} was removed on another device.</p>
        <div className="member-dialog-actions">
          <button type="button" data-autofocus onClick={() => onClose()}>
            Close
          </button>
        </div>
      </>
    );
  } else if (view === 'packet' && team) {
    content = (
      <>
        <p>
          {shownName} is now the leader. Type the number of the packet the leader drew.
        </p>
        <PacketEditor db={db} eventId={eventId} team={team} startOpen onDone={() => showQr(team.id)} />
      </>
    );
  } else if (view === 'rename') {
    content = (
      <form onSubmit={rename}>
        <label htmlFor={id + '-name'}>New name</label>
        <input
          id={id + '-name'}
          data-autofocus
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={problem !== null}
          aria-describedby={problem ? id + '-problem' : undefined}
        />
        {problem ? (
          <p className="checkin-error" role="alert" id={id + '-problem'}>
            {problem}
          </p>
        ) : null}
        <div className="member-dialog-actions">
          <button type="submit" className="btn-primary" disabled={busy || problem !== null || !name.trim()}>
            Save name
          </button>
          <button type="button" onClick={() => go('menu')} disabled={busy}>
            Back
          </button>
        </div>
      </form>
    );
  } else if (view === 'move') {
    content = (
      <form onSubmit={move}>
        <label htmlFor={id + '-team'}>Move to team</label>
        <select id={id + '-team'} data-autofocus value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Choose a team</option>
          {teams
            .filter((t) => t.id !== guest?.teamId)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {labelOf(t)} ({counts[t.id] ?? 0}/{teamSize})
              </option>
            ))}
        </select>
        <div className="member-dialog-actions">
          <button type="submit" className="btn-primary" disabled={busy || !target}>
            Move
          </button>
          <button type="button" onClick={() => go('menu')} disabled={busy}>
            Back
          </button>
        </div>
      </form>
    );
  } else if (view === 'remove') {
    content = (
      <>
        <p>
          Remove {shownName} from the event?{isLeader ? ' The team then needs a new leader.' : ''}
        </p>
        <div className="member-dialog-actions">
          <button type="button" className="btn-danger" onClick={remove} disabled={busy}>
            Yes, remove
          </button>
          <button type="button" data-autofocus onClick={() => go('menu')} disabled={busy}>
            Back
          </button>
        </div>
      </>
    );
  } else {
    content = (
      <div className="member-dialog-actions">
        {isLeader || !team ? null : (
          <button type="button" className="btn-primary" data-autofocus onClick={makeLeader} disabled={busy}>
            Make leader
          </button>
        )}
        {isLeader && team ? (
          <button
            type="button"
            className="btn-primary"
            data-autofocus
            onClick={() => {
              onClose();
              onShowQr(team.id);
            }}
          >
            Show QR
          </button>
        ) : null}
        <button type="button" onClick={() => go('rename')} disabled={busy}>
          Edit name
        </button>
        <button type="button" onClick={() => go('move')} disabled={busy || teams.length < 2}>
          Move to another team
        </button>
        <button type="button" className="btn-danger" onClick={() => go('remove')} disabled={busy}>
          Remove
        </button>
      </div>
    );
  }

  return (
    <dialog
      ref={box}
      className="member-dialog"
      aria-labelledby={id + '-title'}
      data-testid="member-dialog"
      onCancel={(e) => {
        // Escape, or the back button on Android.
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        // The content fills the box, so a click on the dialog itself is a click outside.
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div className="member-dialog-body">
        <div className="member-dialog-head">
          <div>
            <h2 id={id + '-title'}>{shownName}</h2>
            <p className="muted">
              {team ? <TeamLabel team={team} nickname={nicknames.of(team.id)} on={nicknames.on} /> : 'no team'}
              {isLeader ? <span className="checkin-leader-tag">Leader</span> : null}
            </p>
          </div>
          <button type="button" className="btn-small" aria-label="Close" onClick={dismiss}>
            ✕
          </button>
        </div>
        {guest && !busy && guest.teamId !== opened?.teamId ? (
          <p className="checkin-warning" role="status">
            Another device moved this guest{openedTeam ? ' from ' + labelOf(openedTeam) : ''}.
          </p>
        ) : null}
        {error ? (
          <p className="checkin-error" role="alert">
            {error}
          </p>
        ) : null}
        {content}
      </div>
    </dialog>
  );
}
