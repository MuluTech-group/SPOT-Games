import { Link } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { Icon } from '../../components/Icon';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { TeamColorSquare } from '../board/TeamColorSquare';
import { HIDDEN_MESSAGE, NO_PLACE, hasPoints, isPodium, takeTop } from '../board/boardData';
import { HOME_BOARD_TOP } from './homeData';
import type { HomeScores } from './useHomeScores';

/** The first teams of the leaderboard. While the scores are hidden: only the message, no team and no order. */
export default function HomeLeaderboard({ db, eventId, scores }: { db: Db; eventId: string; scores: HomeScores }) {
  const nicknames = useNicknames(db, eventId);
  const rows = scores.rows;
  const placed = rows !== null && hasPoints(rows);

  return (
    <section className="home-panel home-board" aria-labelledby="home-board-title" data-testid="home-board">
      <div className="home-board-head">
        <Icon name="trophy" size={24} className="home-board-icon" />
        <h2 id="home-board-title" className="home-panel-title">Leaderboard</h2>
        <Link to="/board" className="home-board-all">
          View all
        </Link>
      </div>
      {scores.hidden ? (
        <p className="home-panel-desc">{HIDDEN_MESSAGE}</p>
      ) : rows === null ? (
        <p className="home-panel-desc">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="home-panel-desc">No teams yet.</p>
      ) : (
        <table className="home-board-table">
          <thead>
            <tr>
              <th scope="col">Place</th>
              <th scope="col">Team</th>
              <th scope="col">Points</th>
            </tr>
          </thead>
          <tbody>
            {takeTop(rows, HOME_BOARD_TOP).map((row) => (
              <tr key={row.teamId} className={isPodium(row) ? 'is-podium' : undefined} data-testid="home-board-row">
                <td aria-label={placed ? 'Place ' + row.rank : 'No place yet'}>
                  {isPodium(row) ? (
                    <Icon name="crown" filled size={22} className={'home-crown-' + row.rank} />
                  ) : placed ? (
                    row.rank
                  ) : (
                    NO_PLACE
                  )}
                </td>
                <td>
                  <span className="home-board-team">
                    <TeamColorSquare colorHex={row.colorHex} colorId={row.colorId} />
                    <span className="home-board-name">
                      <TeamLabel team={{ name: row.name }} nickname={nicknames.of(row.teamId)} on={nicknames.on} />
                    </span>
                  </span>
                </td>
                <td>{row.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
