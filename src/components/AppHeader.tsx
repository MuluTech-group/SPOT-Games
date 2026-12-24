import { useEffect, useId, useRef, useState } from 'react';
import { Link, matchPath, useLocation, useSearchParams } from 'react-router-dom';
import type { Db } from '../lib/db/types';
import { staffHelpHref } from '../features/help/helpData';
import { ConnectionBadge } from './ConnectionBadge';
import { BrandLogo } from './brand/BrandLogo';
import { PatternBand } from './brand/PatternBand';

/** Staff links on the right side of the bar (staff pages only). */
const STAFF_LINKS: readonly { to: string; label: string; newTab?: boolean }[] = [
  { to: '/', label: 'Home' },
  { to: '/checkin', label: 'Check-in' },
  { to: '/score', label: 'Score' },
  { to: '/host', label: 'Host' },
  // Opens in a new tab, so the host page stays open.
  { to: '/screen', label: 'Big screen', newTab: true },
  { to: '/help', label: 'Help' },
];

function isUnder(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(base + '/');
}

/** Which staff link is the current page, if any. */
function currentStaffLink(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return '/';
  if (isUnder(path, '/checkin')) return '/checkin';
  if (isUnder(path, '/score')) return '/score';
  if (isUnder(path, '/host')) return '/host';
  if (isUnder(path, '/screen')) return '/screen';
  if (isUnder(path, '/help')) return '/help';
  return null;
}

type BarKind = 'staff' | 'projector' | 'team';

/** Projector pages show the audience: /screen, /board, /winners and any page with ?view=screen. */
function barKind(pathname: string, screenView: boolean): BarKind {
  if (matchPath('/t/:code', pathname)) return 'team';
  if (screenView) return 'projector';
  if (matchPath('/screen', pathname) || matchPath('/board', pathname) || matchPath('/winners', pathname)) {
    return 'projector';
  }
  return 'staff';
}

/**
 * Fixed menu bar at the top of every page (T52): the SPOT logo and "SPOT Games" on the left,
 * which together are one link to /. Staff pages also get the staff links (in a "Menu" button
 * below 800px) and the connection badge. Projector pages get a slim bar with only the logo
 * and the app name. The team page (/t/:code) gets the logo, the app name and the badge, and
 * no staff links; there the logo link goes to the top of the team page.
 * The pattern band stays under the bar.
 */
export function AppHeader({ db }: { db: Pick<Db, 'subscribeConnection' | 'subscribeError'> }) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const search = params.toString();
  const kind = barKind(pathname, params.get('view') === 'screen');
  const [open, setOpen] = useState(false);
  const menuId = 'app-menu-' + useId().replace(/[^a-zA-Z0-9]/g, '');
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const current = currentStaffLink(pathname);

  // Close the menu after moving to another page (also with Back/Forward).
  const locationKey = pathname + '?' + search;
  const [seenLocation, setSeenLocation] = useState(locationKey);
  if (seenLocation !== locationKey) {
    setSeenLocation(locationKey);
    if (open) setOpen(false);
  }


  // Escape closes the menu and puts the focus back on the Menu button; a tap outside closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (e: Event) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (navRef.current?.contains(t) || buttonRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const brand = (
    <>
      <BrandLogo tone="light" decorative className="brand-logo-header" />
      <span className="app-title">SPOT Games</span>
    </>
  );

  return (
    <div className={'app-topbar is-' + kind} data-bar-kind={kind}>
      <header className={'app-header is-' + kind + (kind === 'team' ? ' is-guest' : '')}>
        {kind === 'team' ? (
          <a
            href="#top"
            className="app-header-brand app-brand-link"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0 });
            }}
          >
            {brand}
          </a>
        ) : (
          <Link to="/" className="app-header-brand app-brand-link">
            {brand}
          </Link>
        )}
        {kind === 'staff' ? (
          <div className="app-header-right">
            <button
              type="button"
              className="app-menu-button"
              ref={buttonRef}
              aria-expanded={open}
              aria-controls={menuId}
              onClick={() => setOpen((v) => !v)}
            >
              Menu
            </button>
            <nav
              id={menuId}
              ref={navRef}
              className={'app-nav' + (open ? ' is-open' : '')}
              aria-label="Main menu"
            >
              <ul className="app-nav-list">
                {STAFF_LINKS.map((l) => (
                  <li key={l.to}>
                    <Link
                      to={l.to === '/help' ? (staffHelpHref(pathname) ?? '/help') : l.to}
                      className="app-nav-link"
                      aria-current={current === l.to ? 'page' : undefined}
                      target={l.newTab ? '_blank' : undefined}
                      rel={l.newTab ? 'noopener' : undefined}
                      onClick={() => setOpen(false)}
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <ConnectionBadge db={db} />
          </div>
        ) : null}
        {kind === 'team' ? (
          <div className="app-header-right">
            <ConnectionBadge db={db} />
          </div>
        ) : null}
      </header>
      <PatternBand />
    </div>
  );
}
