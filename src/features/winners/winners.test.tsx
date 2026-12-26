import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { endCeremony, goBack, prepare, showNext } from './winnersGame';
import { WinnersHost, WinnersScreen } from './index';
import {
  buildResults,
  normalizeFrozen,
  normalizePublic,
  publicStateFor,
  winnersPublicPath,
  type WinnerTeam,
  type WinnersPublicState,
} from './winnersData';

const EVENT = 'winners-test';
const base = 'events/' + EVENT;
let db: Db;
let teamIds: string[];

/** Gives each team a fixed total by replacing the score log. */
async function setTotals(totals: number[]) {
  const log: Record<string, ScoreEntry> = {};
  totals.forEach((points, i) => {
    log['s' + i] = {
      teamId: teamIds[i],
      points,
      categoryId: 'games',
      activityId: 'family-feud',
      reason: 'Demo',
      at: i,
      byRole: 'staff',
      undone: false,
      undoOf: null,
    };
  });
  await db.set(base + '/scoreLog', log);
}

async function pub(): Promise<WinnersPublicState> {
  return normalizePublic(await db.get(winnersPublicPath(EVENT)));
}

async function hidden(): Promise<boolean> {
  return (await db.get<{ boardHidden?: boolean }>(base + '/display'))?.boardHidden === true;
}

async function names(): Promise<Record<string, string>> {
  const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
  return Object.fromEntries(Object.entries(teams).map(([id, t]) => [id, t.name]));
}

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 12, eventId: EVENT });
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/display', { boardHidden: false, boardTopN: 10 });
});

describe('winners ceremony steps', () => {
  it('moves through prepared, 3rd, 2nd, 1st and top 10, and Back undoes the last step', async () => {
    await setTotals([50, 40, 30, 20, 10, 9, 8, 7, 6, 5, 4, 3]);
    await prepare(db, EVENT, 1000);
    expect((await pub()).step).toBe('prepared');
    expect((await pub()).places).toEqual([]);
    await showNext(db, EVENT);
    expect((await pub()).step).toBe('third');
    await showNext(db, EVENT);
    expect((await pub()).step).toBe('second');
    await showNext(db, EVENT);
    expect((await pub()).step).toBe('first');
    await showNext(db, EVENT);
    const top = await pub();
    expect(top.step).toBe('top10');
    expect(top.top10).toHaveLength(10);
    expect((await showNext(db, EVENT)).ok).toBe(false);
    await goBack(db, EVENT);
    expect((await pub()).step).toBe('first');
    expect((await pub()).top10).toBeNull();
    await goBack(db, EVENT);
    expect((await pub()).step).toBe('second');
    await goBack(db, EVENT);
    expect((await pub()).step).toBe('third');
    await goBack(db, EVENT);
    expect((await pub()).step).toBe('prepared');
    expect((await goBack(db, EVENT)).ok).toBe(false);
  });

  it('reveals tied teams together and skips places that do not exist', async () => {
    // Tie for 1st: ranks 1, 1, 3. There is no 2nd place.
    await setTotals([50, 50, 30, 20]);
    await prepare(db, EVENT, 1000);
    await showNext(db, EVENT);
    let s = await pub();
    expect(s.step).toBe('third');
    expect(s.places.map((p) => p.place)).toEqual([3]);
    await showNext(db, EVENT);
    s = await pub();
    expect(s.step).toBe('first');
    expect(s.places.map((p) => p.place)).toEqual([3, 1]);
    expect(s.places[1].teams).toHaveLength(2);

    // Tie for 2nd: ranks 1, 2, 2.
    await endCeremony(db, EVENT);
    await setTotals([50, 40, 40, 20]);
    await prepare(db, EVENT, 2000);
    await showNext(db, EVENT);
    s = await pub();
    expect(s.step).toBe('second');
    expect(s.places.map((p) => p.place)).toEqual([2]);
    expect(s.places[0].teams).toHaveLength(2);

    // Tie for 3rd: ranks 1, 2, 3, 3.
    await endCeremony(db, EVENT);
    await setTotals([50, 40, 30, 30, 10]);
    await prepare(db, EVENT, 3000);
    await showNext(db, EVENT);
    s = await pub();
    expect(s.step).toBe('third');
    expect(s.places[0].teams).toHaveLength(2);
  });

  it('works with fewer than 3 teams', async () => {
    await db.set(base + '/teams', Object.fromEntries(
      Object.entries((await db.get<Record<string, Team>>(base + '/teams')) ?? {}).filter(([id]) => teamIds.slice(0, 2).includes(id)),
    ));
    await setTotals([10, 5]);
    await prepare(db, EVENT, 1000);
    await showNext(db, EVENT);
    expect((await pub()).step).toBe('second');
    await showNext(db, EVENT);
    expect((await pub()).step).toBe('first');
    await showNext(db, EVENT);
    expect((await pub()).step).toBe('top10');
    expect((await pub()).top10).toHaveLength(2);
  });

  it('does not put places that are not revealed yet in the public state', async () => {
    await setTotals([50, 40, 30, 20]);
    const n = await names();
    await prepare(db, EVENT, 1000);
    let text = JSON.stringify(await db.get(winnersPublicPath(EVENT)));
    for (const id of teamIds.slice(0, 3)) expect(text).not.toContain(n[id]);
    await showNext(db, EVENT);
    text = JSON.stringify(await db.get(winnersPublicPath(EVENT)));
    expect(text).toContain(n[teamIds[2]]);
    expect(text).not.toContain(n[teamIds[1]]);
    expect(text).not.toContain(n[teamIds[0]]);
    await showNext(db, EVENT);
    text = JSON.stringify(await db.get(winnersPublicPath(EVENT)));
    expect(text).toContain(n[teamIds[1]]);
    expect(text).not.toContain(n[teamIds[0]]);
  });

  it('hides the board from Prepare until End, and keeps the frozen results when scores change', async () => {
    await setTotals([50, 40, 30, 20]);
    await prepare(db, EVENT, 1000);
    expect(await hidden()).toBe(true);
    await showNext(db, EVENT);
    await showNext(db, EVENT);
    await showNext(db, EVENT);
    expect(await hidden()).toBe(true);
    const before = await pub();
    await setTotals([1, 2, 3, 99]);
    await showNext(db, EVENT);
    const after = await pub();
    expect(after.top10?.[0].teamId).toBe(before.places.find((p) => p.place === 1)?.teams[0].teamId);
    expect(await hidden()).toBe(true);
    await endCeremony(db, EVENT);
    expect(await hidden()).toBe(false);
    expect((await pub()).step).toBe('idle');
    expect((await pub()).places).toEqual([]);
  });

  it('the public screen shows only the revealed places and confetti for first place', async () => {
    await setTotals([50, 40, 30, 20]);
    const n = await names();
    render(<WinnersScreen db={db} eventId={EVENT} />);
    await prepare(db, EVENT, 1000);
    await showNext(db, EVENT);
    expect(await screen.findByTestId('winners-place-3')).toHaveTextContent(n[teamIds[2]]);
    expect(screen.queryByText(n[teamIds[0]])).toBeNull();
    expect(screen.queryByTestId('winners-confetti')).toBeNull();
    await showNext(db, EVENT);
    await showNext(db, EVENT);
    expect(await screen.findByTestId('winners-place-1')).toHaveTextContent(n[teamIds[0]]);
    expect(await screen.findByTestId('winners-confetti')).toBeInTheDocument();
  });
});

/** Builds frozen results for 30 teams with the given points (missing = 0). */
function frozenFor(points: number[]) {
  const teams: Record<string, Team> = {};
  const log: Record<string, ScoreEntry> = {};
  for (let i = 0; i < 30; i++) {
    const id = 'team' + String(i).padStart(2, '0');
    teams[id] = { name: 'Team ' + String(i).padStart(2, '0') } as Team;
    if ((points[i] ?? 0) !== 0) {
      log['e' + i] = {
        teamId: id,
        points: points[i],
        categoryId: 'games',
        activityId: 'family-feud',
        reason: 'Demo',
        at: i,
        byRole: 'staff',
        undone: false,
        undoOf: null,
      };
    }
  }
  return { preparedAt: 1, teams: buildResults(teams, {}, log, []), previousBoardHidden: false };
}

describe('winners top 10 and zero-point teams', () => {
  it('leaves out teams with 0 points: 5 scoring teams + 25 at 0 gives a top 10 of 5', () => {
    const frozen = frozenFor([50, 50, 30, 20, 10]);
    expect(frozen.teams).toHaveLength(5);
    const top = publicStateFor('top10', frozen);
    expect(top.top10).toHaveLength(5);
    expect(top.top10?.every((t) => t.points > 0)).toBe(true);
    expect(top.top10?.map((t) => t.points)).toEqual([50, 50, 30, 20, 10]);
    const third = publicStateFor('third', frozen);
    expect(third.places.flatMap((p) => p.teams).every((t) => t.points > 0)).toBe(true);
  });

  it('shows no winners when all 30 teams have 0 points', () => {
    const frozen = frozenFor([]);
    expect(frozen.teams).toEqual([]);
    for (const step of ['third', 'second', 'first', 'top10'] as const) {
      expect(publicStateFor(step, frozen).places).toEqual([]);
    }
    expect(publicStateFor('top10', frozen).top10).toEqual([]);
  });

  it('caps the top 10 at 10 teams when more than 10 scoring teams tie', () => {
    const frozen = frozenFor(Array.from({ length: 15 }, () => 10));
    expect(frozen.teams).toHaveLength(15);
    expect(publicStateFor('top10', frozen).top10).toHaveLength(10);
  });

  it('caps the top 10 at 10 when a tie straddles rank 10', () => {
    const frozen = frozenFor([90, 80, 70, 60, 50, 40, 30, 20, 10, 5, 5, 5, 5]);
    const top = publicStateFor('top10', frozen).top10 ?? [];
    expect(top).toHaveLength(10);
    expect(top[0].points).toBe(90);
  });

  it('drops zero-point teams from results frozen or published before they were excluded', () => {
    const zero = (i: number, rank: number): WinnerTeam => ({
      teamId: 'z' + i,
      name: 'Zero ' + i,
      colorName: '',
      colorHex: '',
      points: 0,
      rank,
      members: [],
    });
    const scored = (i: number, points: number, rank: number): WinnerTeam => ({ ...zero(i, rank), teamId: 's' + i, name: 'Scored ' + i, points });
    const old = [scored(1, 50, 1), scored(2, 50, 1), scored(3, 30, 3), scored(4, 20, 4), scored(5, 10, 5)];
    const zeros = Array.from({ length: 25 }, (_, i) => zero(i, 6));
    const frozen = normalizeFrozen({ preparedAt: 1, teams: [...old, ...zeros], previousBoardHidden: false });
    expect(frozen?.teams).toHaveLength(5);
    const allZero = normalizeFrozen({ preparedAt: 1, teams: zeros.map((z) => ({ ...z, rank: 1 })), previousBoardHidden: false });
    expect(allZero?.teams).toEqual([]);
    const pub = normalizePublic({
      step: 'top10',
      places: [{ place: 1, teams: zeros.map((z) => ({ ...z, rank: 1 })) }],
      top10: [...old, ...zeros],
    });
    expect(pub.places).toEqual([]);
    expect(pub.top10).toHaveLength(5);
  });

  it('the ceremony with 5 scoring teams and 25 at 0 never lists zero-point teams, and shows No scores yet with none', async () => {
    db = createMemoryDb();
    await seedDemoEvent(db, { teams: 30, eventId: EVENT });
    teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
    await setTotals([50, 50, 30, 20, 10]);
    await prepare(db, EVENT, 1000);
    for (let i = 0; i < 4; i++) await showNext(db, EVENT);
    const s = await pub();
    expect(s.step).toBe('top10');
    expect(s.top10).toHaveLength(5);

    await endCeremony(db, EVENT);
    await setTotals([]);
    await prepare(db, EVENT, 2000);
    await showNext(db, EVENT);
    const none = await pub();
    expect(none.step).toBe('top10');
    expect(none.places).toEqual([]);
    expect(none.top10 ?? []).toEqual([]);
    render(<WinnersScreen db={db} eventId={EVENT} />);
    expect(await screen.findByTestId('winners-empty')).toHaveTextContent('No scores yet');
    expect(screen.queryByTestId('winners-top10')).toBeNull();
  });
});

describe('winners Place / Name / Points table', () => {
  it('renders /host/winners Preview: top 3 as a Place / Name / Points table with ties, crowns, swatches, and no "1st place:" / "pt" / "·"', async () => {
    await setTotals([18, 18, 15, 10]);
    const n = await names();
    render(
      <MemoryRouter>
        <WinnersHost db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const table = await screen.findByTestId('winners-preview');
    expect(table.tagName).toBe('TABLE');

    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent?.trim());
    expect(headers).toEqual(['Place', 'Name', 'Points']);

    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(3);

    const cellsOf = (row: Element) => Array.from(row.querySelectorAll('td')).map((td) => td.textContent?.trim());
    expect(cellsOf(rows[0])).toEqual(['1', n[teamIds[0]], '18']);
    expect(cellsOf(rows[1])).toEqual(['1', n[teamIds[1]], '18']);
    expect(cellsOf(rows[2])).toEqual(['3', n[teamIds[2]], '15']);

    expect(rows[0]).toHaveAttribute('data-rank', '1');
    expect(rows[1]).toHaveAttribute('data-rank', '1');
    expect(rows[2]).toHaveAttribute('data-rank', '3');

    expect(rows[0].querySelector('.winners-crown-1')).not.toBeNull();
    expect(rows[1].querySelector('.winners-crown-1')).not.toBeNull();
    expect(rows[2].querySelector('.winners-crown-3')).not.toBeNull();
    for (const row of rows) {
      expect(row.querySelector('.winners-swatch')).not.toBeNull();
    }

    expect(table.textContent).not.toMatch(/1st place|2nd place|3rd place|\bpt\b|·/i);
  });

  it('renders /winners top 10 as a Place / Name / Points table with crowns for places 1 to 3 only', async () => {
    await setTotals([18, 18, 15, 12, 9]);
    const n = await names();
    await prepare(db, EVENT, 1000);
    // Tie for 1st skips 2nd: prepared -> third -> first -> top10
    await showNext(db, EVENT);
    await showNext(db, EVENT);
    await showNext(db, EVENT);
    expect((await pub()).step).toBe('top10');

    render(<WinnersScreen db={db} eventId={EVENT} />);
    const table = await screen.findByTestId('winners-top10');
    expect(table.tagName).toBe('TABLE');

    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent?.trim());
    expect(headers).toEqual(['Place', 'Name', 'Points']);

    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(5);

    const cellsOf = (row: Element) => Array.from(row.querySelectorAll('td')).map((td) => td.textContent?.trim());
    expect(cellsOf(rows[0])).toEqual(['1', n[teamIds[0]], '18']);
    expect(cellsOf(rows[1])).toEqual(['1', n[teamIds[1]], '18']);
    expect(cellsOf(rows[2])).toEqual(['3', n[teamIds[2]], '15']);
    expect(cellsOf(rows[3])).toEqual(['4', n[teamIds[3]], '12']);
    expect(cellsOf(rows[4])).toEqual(['5', n[teamIds[4]], '9']);

    expect(rows[0].querySelector('.winners-crown-1')).not.toBeNull();
    expect(rows[2].querySelector('.winners-crown-3')).not.toBeNull();
    expect(rows[3].querySelector('.winners-crown')).toBeNull();
    expect(rows[4].querySelector('.winners-crown')).toBeNull();
    for (const row of rows) {
      expect(row.querySelector('.winners-swatch')).not.toBeNull();
    }

    expect(table.textContent).not.toMatch(/1st place|2nd place|3rd place|\bpt\b|·/i);
  });
});

describe('winners narrow-screen names and confetti (#205 review)', () => {
  const css = () => readFileSync('src/features/winners/winners.css', 'utf8');

  it('wraps long names in full on narrow screens up to 600px, in the top 10 and the host preview', () => {
    const text = css();
    const narrow = text.slice(text.lastIndexOf('@media (max-width: 600px)'));
    expect(narrow).toMatch(/\.winners-table-name-text\s*\{[^}]*white-space:\s*normal/);
    expect(narrow).toMatch(/\.winners-table-name-text\s*\{[^}]*overflow-wrap:\s*anywhere/);
    // Big screen keeps one line per name.
    const base = text.slice(text.indexOf('.winners-table-name-text {'));
    expect(base.slice(0, base.indexOf('}'))).toMatch(/white-space:\s*nowrap/);
  });

  it('keeps the confetti behind the title and the table', () => {
    const text = css();
    const confetti = text.slice(text.indexOf('.winners-confetti {'));
    expect(confetti.slice(0, confetti.indexOf('}'))).toMatch(/z-index:\s*0/);
    expect(text).toMatch(/\.winners-screen > :not\(\.winners-confetti\)\s*\{[^}]*z-index:\s*1/);
  });
});
