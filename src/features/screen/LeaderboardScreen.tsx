import type { Db } from '../../lib/db/types';
import { BoardView } from '../board';
import { NextGameLine } from './NextGameLine';

/**
 * The leaderboard of the big screen. The QR code for lost pages never takes its place by itself
 * (#315): staff open it with the "Lost page QR code" button when a leader asks for it.
 */
export function LeaderboardScreen({ db, eventId }: { db: Db; eventId: string }) {
  return (
    <div className="screen-leaderboard-wrap" data-testid="screen-leaderboard-wrap">
      <NextGameLine db={db} eventId={eventId} />
      <BoardView db={db} eventId={eventId} />
    </div>
  );
}
