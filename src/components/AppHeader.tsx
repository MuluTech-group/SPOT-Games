import { Link, matchPath, useLocation } from 'react-router-dom';
import type { Db } from '../lib/db/types';
import { ConnectionBadge } from './ConnectionBadge';

/**
 * App header with the title and the connection badge.
 * Guests never see staff links: on the team page (/t/:code) the title is plain
 * text instead of a link to the staff home page, and on the projector
 * leaderboard (/board) the whole header (and its pattern border) is hidden.
 */
export function AppHeader({ db }: { db: Pick<Db, 'subscribeConnection'> }) {
  const { pathname } = useLocation();
  if (matchPath('/board', pathname)) return null;
  const isTeamPage = matchPath('/t/:code', pathname) !== null;
  return (
    <>
      <header className={isTeamPage ? 'app-header is-guest' : 'app-header'}>
        {isTeamPage ? (
          <span className="app-title">SPOT Games</span>
        ) : (
          <Link to="/" className="app-title">
            SPOT Games
          </Link>
        )}
        <ConnectionBadge db={db} />
      </header>
      <div className="app-border" aria-hidden="true" />
    </>
  );
}
