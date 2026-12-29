import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import App from '../App';
// The route table as text, to check that every route in routes.tsx is covered.
import routesSource from '../routes.tsx?raw';

// T52: one fixed menu bar on every page. Fake data only.

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location">{loc.pathname + loc.search + loc.hash}</output>;
}

function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<App />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

/** Every path in routes.tsx, with sample values for parameters. */
function routePaths(): string[] {
  const paths = [...routesSource.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]);
  return paths.map((p) => (p === '*' ? '/no-such-page' : p.replace(':code', 'BLUE')));
}

const bar = () => document.querySelector<HTMLElement>('.app-topbar .app-header');

async function waitForBar() {
  await waitFor(() => expect(bar()).not.toBeNull());
  await waitFor(() => expect(document.querySelector('.app-main')).not.toBeNull());
}

describe('T52 menu bar on every route', () => {
  it('reads every route from routes.tsx', () => {
    const paths = routePaths();
    expect(paths.length).toBeGreaterThanOrEqual(21);
    expect(paths).toContain('/board');
    expect(paths).toContain('/t/BLUE');
    expect(paths).toContain('/no-such-page');
  });

  it.each([...routePaths(), '/host/emoji?view=screen', '/host/family-feud?view=screen', '/board?hide=1'])(
    'shows the bar with the logo and "SPOT Games" on %s',
    async (path) => {
      renderApp(path);
      await waitForBar();
      const header = bar()!;
      expect(within(header).getByText('SPOT Games')).toBeInTheDocument();
      expect(header.querySelector('.brand-logo-header')).not.toBeNull();
      expect(document.querySelector('.app-topbar .pattern-band')).toBeNull();
      // Saint Paul is in the bar of the big screen only (#267), as decoration at the far right.
      const paul = header.querySelector('.saint-paul-bust');
      if (path.startsWith('/screen')) {
        expect(header.lastElementChild).toBe(paul);
        expect(paul!.closest('a')).toBeNull();
        expect(paul!.querySelector('img')).toHaveAttribute('alt', '');
      } else {
        expect(header.querySelector('.saint-paul')).toBeNull();
      }
      const teamPage = path.startsWith('/t/') || path === '/join';
      const homeLinks = header.querySelectorAll('.app-header-brand[href="/"]');
      if (teamPage) {
        expect(homeLinks.length).toBe(0);
      } else {
        expect(homeLinks.length).toBe(1);
        expect(homeLinks[0].textContent).toContain('SPOT Games');
      }
    },
  );
});

describe('T52 staff menu', () => {
  const items: [string, string][] = [
    ['Home', '/'],
    ['Check-in', '/checkin'],
    ['Score', '/score'],
    ['Host', '/host'],
    ['Big screen', '/screen'],
    ['Help', '/help'],
  ];

  it('lists Home, Check-in, Score, Host, Big screen and Help, then the connection badge', async () => {
    renderApp('/settings');
    await waitForBar();
    const nav = screen.getByRole('navigation', { name: 'Main menu' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(items.map(([label]) => label));
    const big = within(nav).getByRole('link', { name: 'Big screen' });
    expect(big).toHaveAttribute('target', '_blank');
    const right = document.querySelector('.app-header-right')!;
    expect(right.lastElementChild!.classList.contains('app-theme-button')).toBe(true);
    expect(right.lastElementChild!.previousElementSibling!.classList.contains('connection-badge')).toBe(true);
  });

  it.each([
    ['/', 'Home'],
    ['/checkin', 'Check-in'],
    ['/score', 'Score'],
    ['/score/settings', 'Score'],
    ['/host', 'Host'],
    ['/host/questions', 'Host'],
    ['/help', 'Help'],
  ])('marks the current page on %s (%s)', async (path, label) => {
    renderApp(path);
    await waitForBar();
    const nav = screen.getByRole('navigation', { name: 'Main menu' });
    const marked = within(nav)
      .getAllByRole('link')
      .filter((l) => l.getAttribute('aria-current') === 'page');
    expect(marked.map((l) => l.textContent)).toEqual([label]);
  });

  it.each(items.filter(([label]) => label !== 'Big screen'))(
    'the "%s" link opens %s',
    async (label, to) => {
      const user = userEvent.setup();
      renderApp('/settings');
      await waitForBar();
      const nav = screen.getByRole('navigation', { name: 'Main menu' });
      await user.click(within(nav).getByRole('link', { name: label }));
      await waitFor(() => expect(screen.getByTestId('location').textContent!.split(/[?#]/)[0]).toBe(to));
    },
  );

  it('the logo and app name link opens /', async () => {
    const user = userEvent.setup();
    renderApp('/checkin');
    await waitForBar();
    await user.click(bar()!.querySelector<HTMLElement>('.app-brand-link')!);
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/'));
  });

  it('opens and closes with the Menu button, and uses aria-expanded', async () => {
    const user = userEvent.setup();
    renderApp('/checkin');
    await waitForBar();
    const button = screen.getByRole('button', { name: 'Menu' });
    const nav = screen.getByRole('navigation', { name: 'Main menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('aria-controls', nav.id);
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(nav.classList.contains('is-open')).toBe(true);
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(nav.classList.contains('is-open')).toBe(false);
  });

  it('closes after choosing a page', async () => {
    const user = userEvent.setup();
    renderApp('/checkin');
    await waitForBar();
    const button = screen.getByRole('button', { name: 'Menu' });
    await user.click(button);
    await user.click(screen.getByRole('link', { name: 'Score' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/score'));
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes on Escape and puts the focus back on the Menu button', async () => {
    const user = userEvent.setup();
    renderApp('/checkin');
    await waitForBar();
    const button = screen.getByRole('button', { name: 'Menu' });
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(button);
  });

  it('closes on a tap outside', async () => {
    const user = userEvent.setup();
    renderApp('/checkin');
    await waitForBar();
    const button = screen.getByRole('button', { name: 'Menu' });
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.pointerDown(document.querySelector('.app-main')!);
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
  });

  it('works with the keyboard: Tab reaches the logo link, the Menu button and the links', async () => {
    const user = userEvent.setup();
    renderApp('/help');
    await waitForBar();
    (document.activeElement as HTMLElement | null)?.blur();
    await user.tab();
    expect(document.activeElement).toBe(bar()!.querySelector('.app-brand-link'));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Menu' }));
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'true');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Home' }));
  });
});

describe('T52 team page and projector pages', () => {
  it('/t/:code has the logo, the app name and the badge, and no staff links or menu', async () => {
    renderApp('/t/BLUE');
    await waitForBar();
    const header = bar()!;
    expect(header.getAttribute('data-bar-kind') ?? header.parentElement!.getAttribute('data-bar-kind')).toBe('team');
    expect(within(header).getByText('SPOT Games')).toBeInTheDocument();
    expect(header.querySelector('.brand-logo-header')).not.toBeNull();
    expect(header.querySelector('.connection-badge')).not.toBeNull();
    expect(header.querySelector('nav')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    for (const label of ['Check-in', 'Score', 'Host', 'Big screen', 'Help', 'Home']) {
      expect(within(header).queryByRole('link', { name: label })).toBeNull();
    }
    // The logo link goes to the top of the team page, not to the staff home.
    const link = header.querySelector<HTMLAnchorElement>('.app-brand-link')!;
    expect(link.getAttribute('href')).toBe('#top');
    fireEvent.click(link);
    expect(screen.getByTestId('location').textContent).toBe('/t/BLUE');
  });

  it.each(['/screen', '/board', '/winners', '/host/emoji?view=screen', '/host/family-feud?view=screen'])(
    'the projector page %s has a slim bar with only the logo and the app name',
    async (path) => {
      renderApp(path);
      await waitForBar();
      const top = document.querySelector<HTMLElement>('.app-topbar')!;
      expect(top.getAttribute('data-bar-kind')).toBe('projector');
      expect(top.querySelector('.app-brand-link[href="/"]')).not.toBeNull();
      expect(top.querySelector('nav')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
      expect(top.querySelector('.connection-badge')).toBeNull();
      expect(within(top).queryByRole('link', { name: 'Help' })).toBeNull();
    },
  );
});

describe('T52 styles', () => {
  const index = read('../styles/index.css');

  it('sets --app-bar-height in one place and keeps the bar fixed, with room for the notch', () => {
    const all = ['../styles/index.css', '../components/brand/brand.css', '../features/screen/screen.css', '../features/board/board.css', '../features/winners/winners.css', '../features/emoji-host/emoji-host.css', '../features/family-feud-host/family-feud.css']
      .map(read)
      .join('\n');
    expect(all.match(/--app-bar-height:\s*\d/g)?.length).toBe(1);
    expect(index).toMatch(/\.app-top \{[^}]*position: fixed/);
    expect(index).toContain('env(safe-area-inset-top');
    expect(index).toMatch(/scroll-padding-top/);
  });

  it('makes every projector view that used 100vh or 100dvh that height minus the top', () => {
    for (const f of ['../features/screen/screen.css', '../features/winners/winners.css', '../features/emoji-host/emoji-host.css', '../features/family-feud-host/family-feud.css']) {
      const css = read(f);
      expect(css, f).not.toMatch(/height:\s*100vh/);
      expect(css, f).toContain('calc(100dvh - var(--app-top-offset))');
    }
  });

  it('no longer hides the bar on /screen or /winners, and hides it only when printing', () => {
    for (const f of ['../features/screen/screen.css', '../features/winners/winners.css']) {
      expect(read(f), f).not.toMatch(/> \.app-header/);
    }
    expect(read('../features/help/help.css')).toMatch(/@media print/);
    expect(index).toMatch(/@media print \{[\s\S]*\.app-top \{\s*display: none !important/);
  });

  it('does not render the removed corner logo or brand chrome on projector pages', () => {
    expect(index).not.toContain('.brand-corner-logo');
    expect(index).not.toContain('.brand-chrome');
  });

  it('puts the staff links into the Menu button below 800px', () => {
    expect(index).toMatch(/@media \(max-width: 799px\) \{[\s\S]*\.app-menu-button \{\s*display: inline-flex/);
  });
});
