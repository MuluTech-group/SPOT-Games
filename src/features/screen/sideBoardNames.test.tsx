import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import type { Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import ScreenPage from './index';

const EVENT_ID = 'names-test';

async function seed(db: Db, nicknames: Record<string, string> = {}): Promise<void> {
  const staffPinHash = await hashPin('2468');
  markUnlocked(staffPinHash);
  const colors = [
    { id: 'red', name: 'Red', hex: '#b91c1c' },
    { id: 'yellow', name: 'Yellow', hex: '#eab308' },
    { id: 'green', name: 'Green', hex: '#15803d' },
  ];
  const teams: Record<string, Team> = {};
  const names = ['Team 25 Red', 'Team 2 Yellow', 'Team 11 Green'];
  names.forEach((name, i) => {
    teams['t' + i] = {
      color: colors[i].id,
      number: 1,
      teamNumber: Number(name.split(' ')[1]),
      name,
      code: 'N' + i,
      leaderGuestId: null,
      createdAt: 1000 + i,
    };
  });
  const nick: Record<string, { text: string; at: number }> = {};
  for (const [id, text] of Object.entries(nicknames)) nick[id] = { text, at: 1 };
  await db.set('events/' + EVENT_ID, {
    settings: { name: 'Test Night', staffPinHash, teamSize: 10, teamColors: colors },
    teams,
    nicknames: nick,
    display: { screen: 'automatic' },
    games: { emoji: { status: 'closed' }, 'family-feud': { status: 'shown' }, verse: { status: 'closed' }, winners: { step: 'idle' } },
  });
}

function renderScreen(db: Db) {
  return render(
    <MemoryRouter initialEntries={['/screen']}>
      <ScreenPage db={db} eventId={EVENT_ID} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

// jsdom cannot measure layout, so these tests check the structure and the CSS rules.
// The pixel check is done in a real browser (see the pull request).
describe('side leaderboard team names (#148, #154)', () => {
  it('puts the number and color in their own part that is never cut', async () => {
    const db = createMemoryDb();
    await seed(db);
    renderScreen(db);
    await act(async () => {
      await Promise.resolve();
    });
    const bases = [...document.querySelectorAll('.side-board-team-base')].map((e) => e.textContent);
    expect(bases.sort()).toEqual(['Team 11 Green', 'Team 2 Yellow', 'Team 25 Red']);
    expect(document.querySelectorAll('.side-board-team-nick')).toHaveLength(0);
  });

  it('keeps "Team N" whole and puts a long nickname in a separate part that may end with "..."', async () => {
    const db = createMemoryDb();
    await seed(db, { t0: 'Wonderful Nickname', t1: 'Another Long Nick 20' });
    renderScreen(db);
    await act(async () => {
      await Promise.resolve();
    });
    const rows = screen.getAllByTestId('side-board-row');
    const byTeam = Object.fromEntries(rows.map((r) => [r.getAttribute('data-team'), r]));
    expect(byTeam.t0.querySelector('.side-board-team-base')).toHaveTextContent('Team 25');
    expect(byTeam.t0.querySelector('.side-board-team-nick')?.textContent).toBe(' Wonderful Nickname');
    expect(byTeam.t1.querySelector('.side-board-team-base')).toHaveTextContent('Team 2');
    expect(byTeam.t1.querySelector('.side-board-team-nick')?.textContent).toBe(' Another Long Nick 20');
    // A team without a nickname still shows number and color together.
    expect(byTeam.t2.querySelector('.side-board-team-base')).toHaveTextContent('Team 11 Green');
    expect(byTeam.t2.querySelector('.side-board-team-nick')).toBeNull();
  });

  it('styles the protected part so it never shrinks, and keeps the badge out of the name width', () => {
    const css = readFileSync(resolve(__dirname, 'side-board.css'), 'utf8');
    expect(css).toMatch(/\.side-board \.side-board-team-base \{[^}]*flex: 0 0 auto;/);
    expect(css).toMatch(/\.side-board \.side-board-team-nick \{[^}]*text-overflow: ellipsis;/);
    expect(css).toContain('font-size: clamp(20px, min(2.85vh, 1.64vw), 30px);');
  });

  it('keeps the badge in the normal flow, so it always has its own room beside the name', () => {
    const css = readFileSync(resolve(__dirname, 'side-board.css'), 'utf8');
    const badge = [...css.matchAll(/\.side-board \.side-board-team-cell \.board-delta \{([^}]*)\}/g)].map((m) => m[1]).join('\n');
    expect(badge).toMatch(/position: static;/);
    expect(badge).toMatch(/flex: none;/);
    expect(badge).not.toMatch(/position: absolute;/);
    // The old fix reserved a fixed 2.6em, which a wide badge such as "+100" could outgrow.
    expect(css).not.toContain('padding-right: 2.6em;');
    // While the badge shows, the team cell also uses the place of the rank number.
    expect(css).toMatch(/\.side-board \.side-board-row:has\(\.board-delta\) \{[^}]*grid-template-columns: 0 minmax\(0, 1fr\)/);
  });

  it('gives the column header row enough width and gap so Emoji and Total do not touch (#175)', () => {
    const css = readFileSync(resolve(__dirname, 'side-board.css'), 'utf8');
    const head = [...css.matchAll(/\.side-board \.side-board-cols-head \{([^}]*)\}/g)].map((m) => m[1]).join('\n');
    expect(head).toMatch(/minmax\(max-content,/);
    expect(head).toMatch(/column-gap:\s*0\.4em;/);
  });
});
