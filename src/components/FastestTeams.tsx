import { formatTeamLabel } from '../lib/domain/nickname';
import { useDbValue } from '../features/team-page/useDbValue';
import { eventPath } from '../lib/db/event';
import type { Db } from '../lib/db/types';
import type { Team, TeamColor } from '../lib/domain/types';
import { TeamColorSquare } from '../features/board/TeamColorSquare';
import { useNicknames } from './useNicknames';
import './fastestTeams.css';

export interface FastestTeam {
  teamId: string;
  place: number;
  points: number;
}

/**
 * Big screen, after the reveal (#246): a small card with the teams that were fastest, one row per
 * team: place, team color, name and speed bonus. Practice gives no points, so it shows no bonus.
 */
export function FastestTeams({
  db,
  eventId,
  fastest,
  teams,
  practice,
  testId,
}: {
  db: Db;
  eventId: string;
  fastest: readonly FastestTeam[];
  teams: Record<string, Team>;
  practice: boolean;
  testId: string;
}) {
  const nicknames = useNicknames(db, eventId);
  const colors = useDbValue<TeamColor[]>(db, eventPath('settings/teamColors', eventId)).value;
  if (fastest.length === 0) return null;
  return (
    <section className="fastest-teams" data-testid={testId} aria-labelledby={testId + '-title'}>
      <h2 id={testId + '-title'}>Fastest teams</h2>
      <ol>
        {fastest.map((t) => {
          const team = teams[t.teamId];
          return (
            <li key={t.teamId}>
              <span className="fastest-teams-place">{t.place}</span>{' '}
              <TeamColorSquare colorHex={colors?.find((c) => c?.id === team?.color)?.hex} colorId={team?.color} />
              <span className="fastest-teams-name">
                {team ? formatTeamLabel(team, nicknames.of(t.teamId), { on: nicknames.on }) : ''}
              </span>
              {practice ? null : <strong className="fastest-teams-bonus"> +{t.points}</strong>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
