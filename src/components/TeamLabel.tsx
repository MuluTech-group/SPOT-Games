import type { Team } from '../lib/domain/types';
import { teamLabelParts } from '../lib/domain/nickname';

export interface TeamLabelProps {
  team: Pick<Team, 'name' | 'teamNumber'> | null | undefined;
  /** The team's saved nickname, if any. */
  nickname?: string | null;
  /** settings/nicknamesOn. Nicknames are hidden everywhere when false. */
  on?: boolean;
  className?: string;
}

/**
 * Shows a team's nickname ("Lions") on every page (guests and staff), or its short
 * name ("Blue-7") when there is no nickname or nicknames are off. Always plain text.
 */
export function TeamLabel({ team, nickname, on = true, className }: TeamLabelProps) {
  const parts = teamLabelParts(team, nickname, { on });
  if (!parts.nickname) return <>{parts.base}</>;
  return (
    <span className={'team-label' + (className ? ' ' + className : '')} data-testid="team-label">
      {parts.base}
    </span>
  );
}

export default TeamLabel;
