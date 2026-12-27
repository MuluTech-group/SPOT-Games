import type { Db } from '../../lib/db/types';
import { useDbValue } from '../team-page/useDbValue';
import { winnersAnnounced, winnersPublicPath } from '../winners/winnersData';
import { bonusGamePath, isRankSecret } from './bonusData';

export interface RankSecret {
  /** Teams were called to the bonus round and 1st place is not revealed yet: show no rank and no tie. */
  secret: boolean;
  /** 1st place was revealed, also after the host ended the ceremony. */
  announced: boolean;
  /** False until everything is read. Show no rank before that, so it never flashes. */
  loaded: boolean;
}

/** The one rule for phones, the leaderboard and the side leaderboard (#220, #221). Reads only public values. */
export function useRankSecret(db: Db, eventId: string): RankSecret {
  const status = useDbValue<unknown>(db, bonusGamePath(eventId) + '/status');
  const practice = useDbValue<unknown>(db, bonusGamePath(eventId) + '/practice');
  const step = useDbValue<unknown>(db, winnersPublicPath(eventId) + '/step');
  const ended = useDbValue<unknown>(db, winnersPublicPath(eventId) + '/announced');
  const announced = winnersAnnounced({ step: step.value, announced: ended.value });
  return {
    secret: isRankSecret(status.value, practice.value, announced),
    announced,
    loaded: status.loaded && practice.loaded && step.loaded && ended.loaded,
  };
}
