import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import App from '../../App';
import ScreenPage from '../screen';
import { prepare, showNext } from '../winners/winnersGame';

// Owner decisions: Saint Paul only on the landing page (/) (Dec 23), and in the bar of the big screen (Dec 28, #267). Fake data only.
const EVENT = 'saint-test';
const base = 'events/' + EVENT;

const ROUTES = [
  '/',
  '/checkin',
  '/score',
  '/score/settings',
  '/earlybird',
  '/host',
  '/host/ready',
  '/host/rehearsal',
  '/host/verse',
  '/host/emoji',
  '/host/questions',
  '/host/winners',
  '/winners',
  '/host/family-feud',
  '/settings',
  '/settings/event',
  '/board',
  '/board?hide=1',
  '/screen',
  '/help',
  '/t/BLUE',
  '/no-such-page',
  '/host/emoji?view=screen',
  '/host/family-feud?view=screen',
];

function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<App />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Saint Paul only on the landing page and in the bar of the big screen', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('is on /', async () => {
    renderApp('/');
    await screen.findByRole('heading', { level: 1, name: 'SPOT Games' });
    expect(document.querySelector('.saint-paul-home')).not.toBeNull();
  });

  it('is in the bar of /screen, and only there', async () => {
    renderApp('/screen');
    await waitFor(() => expect(document.querySelector('.app-topbar .saint-paul-bust')).not.toBeNull());
    expect(document.querySelectorAll('.saint-paul')).toHaveLength(1);
  });

  it.each(ROUTES.filter((p) => p !== '/' && p !== '/screen'))('is on no other route: %s', async (path) => {
    renderApp(path);
    await waitFor(() => expect(document.querySelector('.app-main')).not.toBeNull());
    await new Promise((r) => setTimeout(r, 80));
    expect(document.querySelector('.saint-paul')).toBeNull();
  });

  it.each(['welcome', 'leaderboard', 'verse', 'winners', 'emoji', 'family-feud', 'blank'])(
    'is in no view of /screen below the bar (%s), with scores hidden and winners at the Top 10',
    async (mode) => {
      const db = createMemoryDb();
      await seedDemoEvent(db, { teams: 6, eventId: EVENT });
      const hash = await hashPin('2468');
      await db.update(base + '/settings', { staffPinHash: hash });
      markUnlocked(hash);
      await db.update(base + '/display', { boardHidden: true });
      await db.set(base + '/display/screen', mode === 'verse' || mode === 'emoji' || mode === 'family-feud' ? 'automatic' : mode);
      if (mode === 'verse') await db.set(base + '/games/verse/status', 'open');
      if (mode === 'emoji') await db.set(base + '/games/emoji/status', 'open');
      if (mode === 'family-feud') await db.set(base + '/games/family-feud/status', 'open');
      if (mode === 'winners') {
        await prepare(db, EVENT);
        for (let i = 0; i < 8; i++) await showNext(db, EVENT);
      }
      render(
        <MemoryRouter initialEntries={['/screen']}>
          <Routes>
            <Route path="/screen" element={<ScreenPage db={db} eventId={EVENT} />} />
          </Routes>
        </MemoryRouter>,
      );
      const page = await screen.findByTestId('screen-page');
      await waitFor(() => expect(page.getAttribute('data-view')).toBe(mode));
      expect(document.querySelector('.saint-paul')).toBeNull();
      expect(document.querySelector('[data-saint="yes"]')).toBeNull();
      if (mode === 'welcome') {
        // The Welcome screen stays: logo, event name and "SPOT Games", centered.
        expect(document.querySelector('.brand-logo-welcome')).not.toBeNull();
        expect(screen.getByRole('heading', { level: 1, name: 'SPOT Games' })).toBeInTheDocument();
      }
      if (mode === 'winners') {
        expect(document.querySelector('.winners-screen')?.getAttribute('data-step')).toBe('top10');
      }
    },
  );
});
