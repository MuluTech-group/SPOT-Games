import { useMemo } from 'react';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import type { ScoreEntry, Settings, Team } from '../../lib/domain/types';
import { buildBoardRows, type BoardRow } from '../board/boardData';
import { useDbValue } from '../board/useBoard';
import { bonusOrderPath } from '../bonus-host/bonusData';
import { useRankSecret } from '../bonus-host/useRankSecret';
import { isBoardHidden } from '../team-page/leaderPresence';

export interface HomeScores {
  /** Number of teams, or null until it is read. */
  teamCount: number | null;
  /** The host hid the scores, or the bonus round is deciding a tie: no points and no order. */
  hidden: boolean;
  /** Ranked teams, or null while anything that decides about hiding is not read yet, and while hidden. */
  rows: BoardRow[] | null;
}

/**
 * The home page has no PIN, so it follows the same rule as the leaderboard (T77, #191). Points and
 * order leave this hook only when it is known that they may be shown, so they never flash.
 */
export function useHomeScores(db: Db, eventId: string, settings: Settings | null): HomeScores {
  const display = useDbValue<unknown>(db, eventPath('display', eventId));
  const teams = useDbValue<Record<string, Team>>(db, eventPath('teams', eventId));
  const scoreLog = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const tieOrder = useDbValue<unknown>(db, bonusOrderPath(eventId));
  const rankSecret = useRankSecret(db, eventId);

  const hidden = isBoardHidden(display.value) || rankSecret.secret;
  const ready = display.loaded && rankSecret.loaded && teams.loaded && scoreLog.loaded && !hidden;
  const rows = useMemo(
    () => (ready ? buildBoardRows(teams.value, scoreLog.value, settings?.teamColors, settings?.scoring, tieOrder.value) : null),
    [ready, teams.value, scoreLog.value, settings, tieOrder.value],
  );
  return {
    teamCount: teams.loaded ? Object.values(teams.value ?? {}).filter(Boolean).length : null,
    hidden,
    rows,
  };
}
