import type { Team } from '../lib/domain/types';
import { teamLabelParts } from '../lib/domain/nickname';

export interface TeamLabelProps {
  team: Pick<Team, 'name' | 'teamNumber'> | null | undefined;
  /** The team's saved nickname, if any. */
  nickname?: string | null;
  /** settings/nicknamesOn. Nicknames are hidden everywhere when false. */
  on?: boolean;
  /** Staff lists show "Blue-7 (Lions)"; guests see only the nickname, "Lions". */
  staff?: boolean;
  className?: string;
}

/**
 * Shows a team name with its nickname, the same way on every page. Always plain text.
 * Without a (visible) nickname it renders exactly the team's name and nothing else,
 * so teams without a nickname look as they did before.
 */
export function TeamLabel({ team, nickname, on = true, staff = false, className }: TeamLabelProps) {
  const parts = teamLabelParts(team, nickname, { on, staff });
  if (!parts.nickname) return <>{parts.base}</>;
  if (staff) {
    return (
      <span className={'team-label team-label--staff' + (className ? ' ' + className : '')} data-testid="team-label">
        {parts.base} <span className="team-label-nickname">({parts.nickname})</span>
      </span>
    );
  }
  return (
    <span className={'team-label' + (className ? ' ' + className : '')} data-testid="team-label">
      {parts.base}
    </span>
  );
}

export default TeamLabel;
