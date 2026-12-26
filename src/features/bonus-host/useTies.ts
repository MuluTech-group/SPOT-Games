import { useMemo } from 'react';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { openTies, readTieOrder, type TieGroup } from '../../lib/domain/bonusRound';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { useDbValue } from '../board/useBoard';
import { bonusOrderPath } from './bonusData';
import { teamTotals } from './bonusGame';

/** Ties for place 1 to 3 that are not decided yet, live. Staff pages only: it holds the places. */
export function useOpenTies(db: Db, eventId: string): { ties: TieGroup[]; teams: Record<string, Team> } {
  const teams = useDbValue<Record<string, Team>>(db, eventPath('teams', eventId)).value;
  const log = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId)).value;
  const order = useDbValue<unknown>(db, bonusOrderPath(eventId)).value;
  const ties = useMemo(() => openTies(teamTotals(teams, log), readTieOrder(order)), [teams, log, order]);
  return { ties, teams: teams ?? {} };
}
