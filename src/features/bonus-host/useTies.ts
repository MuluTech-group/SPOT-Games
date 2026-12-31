import { useMemo } from 'react';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { openTies, readBonusPlaces, readTieOrder, type BonusPlaces, type TieGroup } from '../../lib/domain/bonusRound';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { useDbValue } from '../board/useBoard';
import { bonusOrderPath, bonusPlacesPath } from './bonusData';
import { teamTotals } from './bonusGame';

/** Ties for the top 3 or 5 places (a setting) that are not decided yet, live. Staff pages only: it holds the places. */
export function useOpenTies(
  db: Db,
  eventId: string,
): { ties: TieGroup[]; teams: Record<string, Team>; places: BonusPlaces } {
  const teams = useDbValue<Record<string, Team>>(db, eventPath('teams', eventId)).value;
  const log = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId)).value;
  const order = useDbValue<unknown>(db, bonusOrderPath(eventId)).value;
  const places = readBonusPlaces(useDbValue<unknown>(db, bonusPlacesPath(eventId)).value);
  const ties = useMemo(() => openTies(teamTotals(teams, log), readTieOrder(order), places), [teams, log, order, places]);
  return { ties, teams: teams ?? {}, places };
}
