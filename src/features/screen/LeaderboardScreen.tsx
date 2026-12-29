import { useEffect, useState } from 'react';
import { JoinQr } from '../../components/JoinQr';
import type { Db } from '../../lib/db/types';
import { BoardView } from '../board';
import { NextGameLine } from './NextGameLine';
import { LEADERBOARD_MS, LEADERBOARD_QR_MS } from './screenData';

/**
 * The leaderboard of the big screen. Every 24 seconds the QR code for lost pages takes the whole
 * view for 8 seconds (#264): beside the table it would make the names and points smaller.
 * The table stays in place behind it, so nothing moves when it comes back.
 */
export function LeaderboardScreen({ db, eventId }: { db: Db; eventId: string }) {
  const [qr, setQr] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setQr(!qr), qr ? LEADERBOARD_QR_MS : LEADERBOARD_MS);
    return () => window.clearTimeout(id);
  }, [qr]);
  return (
    <div className="screen-leaderboard-wrap" data-testid="screen-leaderboard-wrap" data-qr={qr}>
      <NextGameLine db={db} eventId={eventId} />
      <BoardView db={db} eventId={eventId} />
      {qr ? (
        <div className="screen-leaderboard-qr">
          <JoinQr testId="screen-join-qr" />
        </div>
      ) : null}
    </div>
  );
}
