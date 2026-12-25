import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import App from '../../App';
import HomePage from './index';
import { normalizeScreenMode, resolveScreenView } from '../screen/screenData';
import { normalizeScreenMode as hostNormalize, SCREEN_MODES } from '../host/hostData';

// T44 church branding. Fake data only.
const EVENT = 'brand-test';

describe('T44 home page branding and links', () => {
  it('keeps the h1 "SPOT Games" and links every page, with /screen first under Big screen', () => {
    const db = createMemoryDb();
    render(
      <MemoryRouter>
        <HomePage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('SPOT Games');
    const expected: Record<string, string> = {
      'Check-in': '/checkin',
      Score: '/score',
      'Score settings': '/score/settings',
      Settings: '/settings',
      Host: '/host',
      'Question board': '/host/questions',
      'Emoji puzzles': '/host/emoji',
      'Unscramble the verse': '/host/verse',
      'Family Feud': '/host/family-feud',
      'Early arrival': '/earlybird',
      'Ready for tonight': '/host/ready',
      'Rehearsal mode': '/host/rehearsal',
      Help: '/help',
      'Big screen (share this one)': '/screen',
      Leaderboard: '/board',
      Winners: '/winners',
    };
    for (const [label, href] of Object.entries(expected)) {
      expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', href);
    }
    const bigScreen = screen.getByRole('navigation', { name: 'Big screen pages' });
    const links = within(bigScreen).getAllByRole('link');
    expect(links[0]).toHaveTextContent('Big screen (share this one)');
    expect(links[1]).toHaveTextContent('Leaderboard');
  });

  it('shows the dark logo with the church alt text on the home page', () => {
    const db = createMemoryDb();
    render(
      <MemoryRouter>
        <HomePage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const logo = screen.getByAltText('SPOT, Saint Paul Ethiopian Orthodox Tewahedo Church');
    expect(logo.getAttribute('src')).toContain('logo-dark');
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
