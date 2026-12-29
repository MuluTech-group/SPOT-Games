import { useId, useState, type FormEvent } from 'react';
import { PacketGrid } from './PacketGrid';
import type { Db } from '../../lib/db/types';
import { displayTeamName, setPacketNumber, type TeamWithId } from '../../lib/domain/teams';

export interface PacketEditorProps {
  db: Db;
  eventId: string;
  team: TeamWithId;
  /** Start with the number box open, for example right after a leader was chosen. */
  startOpen?: boolean;
  /** Show the short team name ("Red-1") next to the packet number when the team is shown by its nickname. */
  showTeamName?: boolean;
  /** Called after a save, a clear or a cancel. */
  onDone?: () => void;
}

/** Shows which sealed verse packet a team has, and lets staff add, correct or clear it. */
export function PacketEditor({ db, eventId, team, startOpen = false, showTeamName = false, onDone }: PacketEditorProps) {
  const id = useId();
  const [open, setOpen] = useState(startOpen);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const packet = team.packetNumber ?? null;

  function close() {
    setOpen(false);
    setDraft('');
    setError(null);
    onDone?.();
  }

  async function save(value: number | null) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await setPacketNumber(db, team.id, value, eventId);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void save(draft.trim() === '' ? NaN : Number(draft));
  }

  if (!open) {
    return (
      <div className="checkin-packet">
        {showTeamName ? (
          <span className="muted" data-testid="checkin-team-short-name">
            {displayTeamName(team)}
          </span>
        ) : null}
        <span className={packet === null ? 'checkin-no-packet' : 'checkin-packet-badge'}>
          {packet === null ? 'No packet' : 'Packet ' + packet}
        </span>
        <button
          type="button"
          className="btn-small"
          aria-label={(packet === null ? 'Add packet for ' : 'Change packet for ') + displayTeamName(team)}
          onClick={() => {
            setDraft(packet === null ? '' : String(packet));
            setOpen(true);
          }}
        >
          {packet === null ? 'Add packet' : 'Change'}
        </button>
      </div>
    );
  }

  return (
    <form className="checkin-packet" onSubmit={onSubmit} aria-label={'Packet for ' + displayTeamName(team)} noValidate>
      <label htmlFor={id + '-packet'}>Packet number for {displayTeamName(team)}</label>
      <input
        id={id + '-packet'}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        aria-invalid={error !== null}
        aria-describedby={error ? id + '-error' : undefined}
      />
      <button type="submit" className="btn-small btn-primary" disabled={busy}>
        Save packet
      </button>
      {packet !== null ? (
        <button type="button" className="btn-small btn-danger" onClick={() => save(null)} disabled={busy}>
          No packet
        </button>
      ) : null}
      <button type="button" className="btn-small" onClick={close} disabled={busy}>
        {startOpen && packet === null ? 'Skip' : 'Cancel'}
      </button>
      {error ? (
        <p className="checkin-warning" role="alert" id={id + '-error'}>
          {error}
        </p>
      ) : null}
      <PacketGrid
        onPick={(n) => {
          setDraft(String(n));
          setError(null);
        }}
      />
    </form>
  );
}
