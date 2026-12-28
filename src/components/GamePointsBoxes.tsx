import type { Db } from '../lib/db/types';
import { useDbValue } from '../features/team-page/useDbValue';
import { gamePointsPath, readGamePoints, type PointsGameId } from '../lib/domain/gamePoints';
import './gamePoints.css';

export interface GamePointsBoxesProps {
  db: Db;
  eventId: string;
  gameId: PointsGameId;
  /** Where the boxes are shown, for styling: the big screen or a team phone. */
  place: 'screen' | 'phone';
}

export const PLUS_SPEED_BONUSES = 'plus speed bonuses';

/** The verse has no speed bonus, so the line is only for these games. */
const GAMES_WITH_SPEED_BONUS: readonly PointsGameId[] = ['emoji', 'family-feud'];

/**
 * T61: "Points in this game" and "Still to win" at the top of a game, on the big
 * screen and on team phones. Shows only the two numbers the host wrote to
 * games/{gameId}/points. Renders nothing until the host wrote them.
 */
export function GamePointsBoxes({ db, eventId, gameId, place }: GamePointsBoxesProps) {
  const stored = useDbValue<unknown>(db, gamePointsPath(gameId, eventId));
  const points = readGamePoints(stored.value);
  if (!points) return null;
  return (
    <div className={'game-points game-points-' + place} data-testid="game-points" data-game={gameId}>
      <div className="game-points-boxes">
        <div className="game-points-box" data-testid="game-points-in-game">
          <span className="game-points-label">Points in this game</span>
          <strong className="game-points-value">{points.inGame}</strong>
        </div>
        <div className="game-points-box" data-testid="game-points-still">
          <span className="game-points-label">Still to win</span>
          <strong className="game-points-value">{points.stillToWin}</strong>
        </div>
      </div>
      {GAMES_WITH_SPEED_BONUS.includes(gameId) ? (
        <p className="game-points-note" data-testid="game-points-note">
          {PLUS_SPEED_BONUSES}
        </p>
      ) : null}
    </div>
  );
}
