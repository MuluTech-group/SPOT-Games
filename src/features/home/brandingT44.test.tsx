import { describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import App from '../../App';
import HomePage from './index';
import { normalizeScreenMode, resolveScreenView } from '../screen/screenData';
import { normalizeScreenMode as hostNormalize, SCREEN_MODES } from '../host/hostData';

// T44 church branding. Fake data only.
const EVENT = 'brand-test';

describe('T44 / T67 home page branding and links', () => {
  it('keeps the h1 "SPOT Games" and links every page, with /screen first under Big screen (new tab)', () => {
    const db = createMemoryDb();
    render(
      <MemoryRouter>
        <HomePage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('SPOT Games');
    const expected: Array<[RegExp, string]> = [
      [/^Host\b/, '/host'],
      [/^Question board\b/, '/host/questions'],
      [/^Emoji puzzles\b/, '/host/emoji'],
      [/^Unscramble the verse\b/, '/host/verse'],
      [/^Family Feud\b/, '/host/family-feud'],
      [/^Early arrival\b/, '/earlybird'],
      [/^Check-in\b/, '/checkin'],
      [/^Score Add points by hand$/, '/score'],
      [/^Score settings\b/, '/score/settings'],
      [/^Ready for tonight\b/, '/host/ready'],
      [/^Rehearsal mode\b/, '/host/rehearsal'],
      [/^Settings\b/, '/settings'],
      [/^Open big screen$/, '/screen'],
      [/^Leaderboard$/, '/board'],
      [/^Open winners$/, '/winners'],
      [/^Help$/, '/help'],
    ];
    for (const [label, href] of expected) {
      expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', href);
    }
    const bigScreen = screen.getByRole('navigation', { name: 'Big screen pages' });
    const links = within(bigScreen).getAllByRole('link');
    expect(links[0]).toHaveTextContent('Open big screen');
    expect(links[0]).toHaveAttribute('href', '/screen');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener');
    expect(links[1]).toHaveTextContent('Leaderboard');
    expect(links[1]).toHaveAttribute('href', '/board');
  });

  it('shows the Saint Paul icon on the home page without duplicating the church logo in the body', () => {
    const db = createMemoryDb();
    render(
      <MemoryRouter>
        <HomePage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(document.querySelector('.saint-paul-home')).not.toBeNull();
    expect(document.querySelector('.home-welcome .brand-logo')).toBeNull();
  });

  it('opens the right destination page when each home page link is followed', async () => {
    const routes = [
      '/host',
      '/host/questions',
      '/host/emoji',
      '/host/verse',
      '/host/family-feud',
      '/earlybird',
      '/checkin',
      '/score',
      '/score/settings',
      '/host/ready',
      '/host/rehearsal',
      '/settings',
      '/screen',
      '/board',
      '/winners',
      '/help',
    ];
    const db = createMemoryDb();
    for (const path of routes) {
      render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<HomePage db={db} eventId={EVENT} />} />
            <Route path={path} element={<div data-testid="dest">{path}</div>} />
          </Routes>
        </MemoryRouter>,
      );
      const link = screen.getAllByRole('link').find((a) => a.getAttribute('href') === path);
      expect(link, `link for ${path}`).toBeDefined();
      if (path === '/screen') {
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener');
      } else {
        fireEvent.click(link!);
        expect(screen.getByTestId('dest')).toHaveTextContent(path);
      }
      cleanup();
    }
  });
});

describe('T44 header and team page', () => {
  it('shows the light logo and the pattern band in the header on the home page', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    expect(document.querySelector('.app-header .brand-logo-header')).not.toBeNull();
    expect(document.querySelector('.pattern-band')).not.toBeNull();
    expect(document.querySelector('.app-border')).toBeNull();
  });

  // T52: the team page now has the same fixed bar with the SPOT logo and "SPOT Games".
  // It still has no staff links and no Saint Paul, and the logo link does not go to the staff home.
  it('the team page /t/:code has no staff links and loads no Saint Paul image, but shows the logo in the bar', async () => {
    render(
      <MemoryRouter initialEntries={['/t/BLUE']}>
        <Routes>
          <Route path="*" element={<App />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText('SPOT Games');
    expect(document.querySelector('.saint-paul')).toBeNull();
    expect(document.querySelector('.app-header .brand-logo-header')).not.toBeNull();
    expect(document.querySelector('.app-header a[href="/"]')).toBeNull();
    expect(document.querySelector('.app-header nav')).toBeNull();
  });
});

describe('T44 Welcome choice for the big screen', () => {
  const idle = { emojiStatus: 'closed', feudStatus: 'closed', verseStatus: 'closed', winners: null };
  it('reads welcome from display/screen, and the host lists it next to Automatic, Leaderboard and Blank', () => {
    expect(normalizeScreenMode('welcome')).toBe('welcome');
    expect(hostNormalize('welcome')).toBe('welcome');
    expect(resolveScreenView('welcome', idle)).toBe('welcome');
    expect(SCREEN_MODES.map((m) => m.id)).toEqual(['automatic', 'leaderboard', 'welcome', 'blank']);
  });
});
