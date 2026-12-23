import { Link, matchPath, useLocation, useSearchParams } from 'react-router-dom';
import type { Db } from '../lib/db/types';
import { staffHelpHref } from '../features/help/helpData';
import { ConnectionBadge } from './ConnectionBadge';
import { BrandLogo } from './brand/BrandLogo';
import { PatternBand } from './brand/PatternBand';

/**
 * App header with the title and the connection badge.
 * Guests never see staff links: on the team page (/t/:code) the title is plain
 * text instead of a link to the staff home page, and on the projector
 * leaderboard (/board) the whole header (and its pattern border) is hidden.
 */
export function AppHeader({ db }: { db: Pick<Db, 'subscribeConnection' | 'subscribeError'> }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  // Projector views (?view=screen) are shown to the audience, so they never show Help.
  const screenView = params.get('view') === 'screen';
  if (matchPath('/board', pathname)) return null;
  const isTeamPage = matchPath('/t/:code', pathname) !== null;
  const helpHref = isTeamPage || screenView ? null : staffHelpHref(pathname);
  return (
    <>
      <header className={isTeamPage ? 'app-header is-guest' : 'app-header'}>
        <span className="app-header-brand">
          {isTeamPage ? null : <BrandLogo tone="light" decorative className="brand-logo-header" />}
          {isTeamPage ? (
            <span className="app-title">SPOT Games</span>
          ) : (
            <Link to="/" className="app-title">
              SPOT Games
            </Link>
          )}
        </span>
        <div className="app-header-right">
          {helpHref ? (
            <Link to={helpHref} className="app-help-link">
              Help
            </Link>
          ) : null}
          <ConnectionBadge db={db} />
        </div>
      </header>
      <PatternBand />
    </>
  );
}
