import { useState } from 'react';
import type { Db } from '../../lib/db/types';
import type { GuestWithId, TeamWithId } from '../../lib/domain/teams';
import { CheckinDialog } from './CheckinDialog';
import { PacketEditor } from './PacketEditor';

/** Pop-up to choose the leader of a team that has none, then the packet, then the QR code opens. */
export function LeaderDialog({
  db,
  eventId,
  team,
  teamLabel,
  members,
  packetsLocked,
  onLeader,
  onShowQr,
  onClose,
}: {
  db: Db;
  eventId: string;
  team: TeamWithId;
  teamLabel: string;
  members: readonly GuestWithId[];
  /** True after Game 1 started: packet numbers can't change any more. */
  packetsLocked: boolean;
  onLeader: (teamId: string, guestId: string) => Promise<void>;
  onShowQr: (teamId: string) => void;
  onClose: (message?: string) => void;
}) {
  /** The name of the new leader, while the packet number is asked for. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function finish(name: string) {
    onClose(name + ' is now the leader of ' + teamLabel + '.');
    onShowQr(team.id);
  }

  async function choose(guest: GuestWithId) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onLeader(team.id, guest.id);
      if (team.packetNumber == null && !packetsLocked) setChosen(guest.fullName);
      else finish(guest.fullName);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <CheckinDialog title={'Leader of ' + teamLabel} onDismiss={() => (chosen === null ? onClose() : finish(chosen))}>
      {error ? (
        <p className="checkin-error" role="alert">
          {error}
        </p>
      ) : null}
      {chosen === null ? (
        <>
          <p>Who is the leader?</p>
          <ul className="checkin-members">
            {members.map((m) => (
              <li key={m.id}>
                <button type="button" disabled={busy} onClick={() => void choose(m)}>
                  {m.fullName}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p>{chosen} is now the leader. Type the number of the packet the leader drew.</p>
          <PacketEditor db={db} eventId={eventId} team={team} startOpen onDone={() => finish(chosen)} />
        </>
      )}
    </CheckinDialog>
  );
}
