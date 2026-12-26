import type { ReactNode } from 'react';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import type { Db } from '../../lib/db/types';
import type { TieGroup } from '../../lib/domain/bonusRound';
import type { Team } from '../../lib/domain/types';
import { placeName } from '../winners/winnersData';

/** The tied teams with their place and points. For staff only: phones and the big screen never name the place. */
export function TieList({
  db,
  eventId,
  ties,
  teams,
  note,
}: {
  db: Db;
  eventId: string;
  ties: readonly TieGroup[];
  teams: Record<string, Team>;
  /** Something about one team, for example if its leader is ready. */
  note?: (teamId: string) => ReactNode;
}) {
  const nicknames = useNicknames(db, eventId);
  return (
    <ul className="bonus-ties" data-testid="bonus-ties">
      {ties.map((tie) => (
        <li key={tie.place}>
          <strong>
            {placeName(tie.place)}, {tie.total} points
          </strong>
          <ul className="bonus-tie-teams">
            {tie.teamIds.map((id) => (
              <li key={id} data-team={id}>
                <span>
                  <TeamLabel team={teams[id]} nickname={nicknames.of(id)} on={nicknames.on} />
                </span>
                {note?.(id)}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
