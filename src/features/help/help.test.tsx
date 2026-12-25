import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import HelpPage from './index';
import { GUIDES, TROUBLESHOOTING, staffHelpHref } from './helpData';
import { AppHeader } from '../../components/AppHeader';
import TeamPage, { LEADER_TIP_MESSAGE, LEADER_TIP_STORAGE_KEY } from '../team-page';
import { createMemoryDb } from '../../lib/db/memoryDb';

const fakeDb = { subscribeConnection: () => () => {} };

describe('HelpPage (/help)', () => {
  it('renders all three guides with five steps or fewer each, plus troubleshooting', () => {
    render(
      <MemoryRouter initialEntries={['/help']}>
        <HelpPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Quick guides' })).toBeInTheDocument();
    for (const guide of GUIDES) {
      expect(guide.steps.length).toBeLessThanOrEqual(5);
      expect(screen.getByRole('heading', { name: guide.title })).toBeInTheDocument();
    }
    expect(screen.getByRole('heading', { name: 'When something goes wrong' })).toBeInTheDocument();
    for (const item of TROUBLESHOOTING) {
      expect(screen.getByText(item.problem)).toBeInTheDocument();
    }
  });

  it('triggers window.print when Print is clicked', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/help']}>
        <HelpPage />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: 'Print' }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it('contains no PIN, test-site URL, or real event secrets', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/help']}>
        <HelpPage />
      </MemoryRouter>,
    );
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\b\d{4,6}\b/);
    expect(text).not.toMatch(/netlify\.app/i);
  });
});

describe('AppHeader staff Help link', () => {
  it('maps staff routes to their matching guide and hides Help on public pages', () => {
    expect(staffHelpHref('/checkin')).toBe('/help#checkin');
    expect(staffHelpHref('/host')).toBe('/help#host');
    expect(staffHelpHref('/host/emoji')).toBe('/help#host');
    expect(staffHelpHref('/score')).toBe('/help#host');
    expect(staffHelpHref('/settings')).toBe('/help#host');
    expect(staffHelpHref('/')).toBeNull();
    expect(staffHelpHref('/help')).toBeNull();
    expect(staffHelpHref('/t/abc123')).toBeNull();
    expect(staffHelpHref('/board')).toBeNull();
  });

  it('renders Help link on /checkin and omits it on /t/:code', () => {
    const r1 = render(
      <MemoryRouter initialEntries={['/checkin']}>
        <AppHeader db={fakeDb} />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Help' });
    expect(link).toHaveAttribute('href', '/help#checkin');
    r1.unmount();

    render(
      <MemoryRouter initialEntries={['/t/abc123']}>
        <AppHeader db={fakeDb} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link', { name: 'Help' })).toBeNull();
  });
});

describe('Help review fixes', () => {
  const allText = () =>
    [...GUIDES.flatMap((g) => g.steps.map((st) => st.lead + ' ' + st.text)), ...TROUBLESHOOTING.map((t) => t.problem + ' ' + t.fix)].join('\n');

  it('guide lines match the app button and header text', () => {
    const text = allText();
    expect(text).toContain('Undo removal of <guest name>');
    expect(text).not.toMatch(/tap "Undo"/);
    expect(text).toContain('For emoji and Family Feud');
    expect(text).toContain('"Start game"');
    expect(text).toContain('"Start answers"');
    expect(text).toContain('"End time early"');
    expect(text).toContain('Offline - changes will sync');
    expect(text).not.toContain('shows "offline"');
    const stuck = TROUBLESHOOTING.find((t) => t.problem === 'A game is stuck')!.fix;
    expect(stuck).toContain('game host page');
    expect(stuck).toContain('"End time early"');
    expect(stuck).toContain('"Next question"');
    expect(stuck).toContain('"End game"');
    expect(stuck).toContain('Unlock the verse');
  });

  it('the guide text is rendered on /help', () => {
    render(
      <MemoryRouter initialEntries={['/help']}>
        <HelpPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Undo removal of <guest name>/)).toBeInTheDocument();
    expect(screen.getByText(/Offline - changes will sync/)).toBeInTheDocument();
  });

  it('hides the Help link on projector views (view=screen) but keeps it on the host pages', () => {
    for (const path of ['/host/emoji?view=screen', '/host/family-feud?view=screen']) {
      const r = render(
        <MemoryRouter initialEntries={[path]}>
          <AppHeader db={fakeDb} />
        </MemoryRouter>,
      );
      expect(screen.queryByRole('link', { name: 'Help' })).toBeNull();
      r.unmount();
    }
    for (const path of ['/host/emoji', '/host/family-feud']) {
      const r = render(
        <MemoryRouter initialEntries={[path]}>
          <AppHeader db={fakeDb} />
        </MemoryRouter>,
      );
      expect(screen.getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/help#host');
      r.unmount();
    }
  });
});

describe('Leader page one-time tip', () => {
  beforeEach(() => {
    window.localStorage.removeItem(LEADER_TIP_STORAGE_KEY);
  });

  it('shows the tip once and hides it after Got it is clicked', async () => {
    const db = createMemoryDb({
      events: {
        'test-event': {
          teams: { t1: { name: 'Blue', color: 'blue', code: 'blue-1', createdAt: 1 } },
          guests: {},
          scoreLog: {},
        },
      },
    });
    const user = userEvent.setup();
    const first = render(
      <MemoryRouter initialEntries={['/t/blue-1']}>
        <Routes>
          <Route path="/t/:code" element={<TeamPage db={db} eventId="test-event" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText(LEADER_TIP_MESSAGE)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByText(LEADER_TIP_MESSAGE)).toBeNull();
    first.unmount();

    render(
      <MemoryRouter initialEntries={['/t/blue-1']}>
        <Routes>
          <Route path="/t/:code" element={<TeamPage db={db} eventId="test-event" />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByTestId('team-banner');
    expect(screen.queryByText(LEADER_TIP_MESSAGE)).toBeNull();
  });
});
