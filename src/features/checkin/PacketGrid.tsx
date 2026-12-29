import { useContext, useState } from 'react';
import { PacketsContext } from './packetsContext';

/**
 * All sealed packets, 1 to the packet count: a packet that a team has is crossed out. A tap on it
 * shows the team. With `onPick`, a tap on a free packet chooses it.
 */
export function PacketGrid({ onPick }: { onPick?: (packet: number) => void }) {
  const packets = useContext(PacketsContext);
  const [asked, setAsked] = useState<number | null>(null);
  if (!packets) return null;

  const holders = new Map(packets.teams.map((t) => [t.packetNumber, t]));
  const numbers = Array.from({ length: packets.count }, (_, i) => i + 1);
  const taken = numbers.filter((n) => holders.has(n)).length;
  const askedTeam = asked === null ? undefined : holders.get(asked);

  return (
    <div className="packet-grid">
      <p className="packet-grid-count">
        {taken} taken, {packets.count - taken} free
      </p>
      <ul>
        {numbers.map((n) => {
          const team = holders.get(n);
          const label = 'Packet ' + n + (team ? ', taken by ' + packets.labelOf(team) : ', free');
          return (
            <li key={n}>
              {team ? (
                <button
                  type="button"
                  className="is-taken"
                  aria-label={label}
                  title={packets.labelOf(team)}
                  aria-pressed={asked === n}
                  onClick={() => setAsked(asked === n ? null : n)}
                >
                  {n}
                </button>
              ) : onPick ? (
                <button type="button" aria-label={label} onClick={() => onPick(n)}>
                  {n}
                </button>
              ) : (
                <span role="img" aria-label={label}>
                  {n}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="packet-grid-team" aria-live="polite">
        {askedTeam ? 'Packet ' + asked + ': ' + packets.labelOf(askedTeam) : ''}
      </p>
    </div>
  );
}
