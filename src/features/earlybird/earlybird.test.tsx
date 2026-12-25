import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import EarlyBirdPage from './index';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings, seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import { addScore, computeTotals } from '../../lib/domain/score';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import {
  addGatheringPoints,
  applyEarlyBird,
  computeEarlyBirdPreview,
  defaultEarlyBirdSettings,
  gatheringActivities,
  undoPageEntry,
} from './earlybirdData';

const base = 'events/' + EVENT_ID;
const PIN = '2468';
const CUTOFF = new Date(2026, 11, 31, 21, 0, 0, 0).getTime();

async function unlock() {
  const hash = await hashPin(PIN);
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

async function log(): Promise<Record<string, ScoreEntry>> {
  return (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
}

async function teams(): Promise<Record<string, Team>> {
  return (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
}

function guest(teamId: string, checkedInAt: number): Guest {
  return { fullName: 'Test Guest', teamId, isLeader: false, checkedInAt };
}

/** Two teams: A has guests at cutoff-1min, exactly cutoff, cutoff+1min; B has one early guest. */
async function setupGuests() {
  await db.set(base + '/guests', {
    a1: guest('team-a', CUTOFF - 60_000),
    a2: guest('team-a', CUTOFF),
    a3: guest('team-a', CUTOFF + 60_000),
    a4: guest('team-a', CUTOFF - 3_600_000),
    b1: guest('team-b', CUTOFF - 1),
    b2: guest('team-b', CUTOFF + 1),
  });
  await db.set(base + '/teams', {
    'team-a': { color: 'blue', number: 1, name: 'Blue', code: 'AAAAAA', leaderGuestId: null, createdAt: 1 },
    'team-b': { color: 'red', number: 1, name: 'Red', code: 'BBBBBB', leaderGuestId: null, createdAt: 2 },
  });
  await db.set(base + '/settings/earlyBird', { cutoffTime: new Date(CUTOFF).toISOString(), pointsPerGuest: 2 });
}

beforeEach(async () => {
  sessionStorage.clear();
  await db.set('events', null);
  await seedDemoEvent(db, { teams: 4 });
  await setSimplePoints(db, EVENT_ID);
  await db.set(base + '/scoreLog', null);
  await unlock();
});

describe('early-bird calculation', () => {
  it('counts guests before the cutoff; exactly at the cutoff counts as late', async () => {
    await setupGuests();
    const rows = computeEarlyBirdPreview(await teams(), await db.get(base + '/guests'), {
      cutoffTime: new Date(CUTOFF).toISOString(),
      pointsPerGuest: 2,
    });
    expect(rows.map((r) => [r.teamName, r.count, r.points])).toEqual([
      ['Blue', 2, 4],
      ['Red', 1, 2],
    ]);
  });

  it('writes one entry per team and running twice leaves exactly one active entry per team (earlier undone, not deleted)', async () => {
    await setupGuests();
    const first = await applyEarlyBird(db, EVENT_ID);
    expect(first.writtenIds).toHaveLength(2);
    let entries = await log();
    expect(Object.keys(entries)).toHaveLength(2);
    for (const id of first.writtenIds) {
      expect(entries[id].categoryId).toBe('gathering');
      expect(entries[id].activityId).toBe('early-arrival');
    }

    // A late guest checks in before the cutoff is irrelevant; change points per guest instead.
    await db.set(base + '/settings/earlyBird', { cutoffTime: new Date(CUTOFF).toISOString(), pointsPerGuest: 3 });
    const second = await applyEarlyBird(db, EVENT_ID);
    entries = await log();
    // Nothing deleted: 2 originals + 2 undo audit entries + 2 new entries.
    expect(Object.keys(entries)).toHaveLength(6);
    for (const id of first.writtenIds) expect(entries[id].undone).toBe(true);
    const active = Object.values(entries).filter((e) => !e.undone && e.activityId === 'early-arrival');
    expect(active).toHaveLength(2);
    expect(new Set(active.map((e) => e.teamId)).size).toBe(2);
    const totals = computeTotals(entries);
    expect(totals['team-a']).toBe(6);
    expect(totals['team-b']).toBe(3);
    // Preview matches written entries.
    for (const row of second.preview) {
      const written = second.writtenIds.map((id) => entries[id]).find((e) => e.teamId === row.teamId);
      expect(written?.points).toBe(row.points);
    }
  });

  it.each([2, 3])('leaves exactly one active early-bird entry per team after %i overlapping runs', async (runs) => {
    await db.set('events', null);
    await seedDemoEvent(db, { teams: 30 });
    await setSimplePoints(db, EVENT_ID);
    await db.set(base + '/scoreLog', null);
    const teamIds = Object.keys(await teams());
    expect(teamIds).toHaveLength(30);

    const first = await applyEarlyBird(db, EVENT_ID);
    const before = Object.keys(await log());
    expect(before).toHaveLength(30);

    const results = await Promise.all(Array.from({ length: runs }, () => applyEarlyBird(db, EVENT_ID)));
    const entries = await log();
    // Nothing deleted: every earlier entry is still present.
    for (const id of [...before, ...first.writtenIds]) expect(entries[id]).toBeDefined();
    // 30 original + per replacing run: 30 undone originals' audits + 30 new.
    expect(Object.keys(entries)).toHaveLength(30 + runs * 60);

    const active = Object.entries(entries).filter(
      ([, e]) => !e.undone && e.undoOf == null && e.reason?.startsWith('Early-bird calculation'),
    );
    expect(active).toHaveLength(30);
    for (const t of teamIds) expect(active.filter(([, e]) => e.teamId === t)).toHaveLength(1);

    // Every calculated entry that is not active is undone and has exactly one matching audit entry.
    const calc = Object.entries(entries).filter(([, e]) => e.reason?.startsWith('Early-bird calculation'));
    const inactive = calc.filter(([, e]) => e.undone);
    expect(inactive).toHaveLength(30 * runs);
    for (const [id] of inactive) {
      expect(entries[id].undone).toBe(true);
      expect(Object.values(entries).filter((e) => e.undoOf === id)).toHaveLength(1);
    }
    // Reported ids match what was written.
    const reported = results.flatMap((r) => r.writtenIds);
    expect(new Set(reported).size).toBe(30 * runs);
    for (const id of reported) expect(entries[id]).toBeDefined();
    expect(results.reduce((n, r) => n + r.undoneIds.length, 0)).toBe(30 * runs);
  });

  it('does not touch Early arrival entries added elsewhere', async () => {
    await setupGuests();
    const manual = await addScore(db, { teamId: 'team-a', points: 1, categoryId: 'gathering', activityId: 'early-arrival', reason: 'Early arrival' });
    await applyEarlyBird(db, EVENT_ID);
    await applyEarlyBird(db, EVENT_ID);
    expect((await log())[manual.id].undone).toBe(false);
  });

  it('uses defaults: cutoff 21:00 on the event date and 1 point per guest', () => {
    const d = defaultEarlyBirdSettings('nye-2026');
    const c = new Date(d.cutoffTime);
    expect([c.getFullYear(), c.getMonth(), c.getDate(), c.getHours(), c.getMinutes()]).toEqual([2026, 11, 31, 21, 0]);
    expect(d.pointsPerGuest).toBe(1);
  });
});

describe('gathering activities', () => {
  const cats = [
    ...defaultSettings().scoring.categories.filter((c) => c.id !== 'gathering'),
    {
      id: 'gathering',
      name: 'Gathering',
      activities: ['early-arrival', 'gratitude-wall', 'letter-to-myself', 'icebreaker', 'photo-booth'].map((id) => ({
        id,
        name: id,
        points: 2,
      })),
    },
  ];

  it('offers only Gathering activities other than Early arrival', () => {
    const g = gatheringActivities(cats);
    expect(g?.activities.map((a) => a.id)).toEqual(['gratitude-wall', 'letter-to-myself', 'icebreaker', 'photo-booth']);
  });

  it('rejects a Games-category activity in the domain function', async () => {
    await expect(addGatheringPoints(db, cats, { teamId: 'team-01', activityId: 'emoji-easy', points: 1 })).rejects.toThrow(/Gathering/);
    await expect(addGatheringPoints(db, cats, { teamId: 'team-01', activityId: 'gratitude-wall', points: 2, categoryId: 'games' })).rejects.toThrow(/Gathering/);
    await expect(addGatheringPoints(db, cats, { teamId: 'team-01', activityId: 'manual', points: 2 })).rejects.toThrow(/Gathering/);
    expect(Object.keys(await log())).toHaveLength(0);
  });

  it.each([-3, 0, 2.5])('rejects %s gathering points in the domain function', async (points) => {
    await expect(addGatheringPoints(db, cats, { teamId: 'team-01', activityId: 'icebreaker', points })).rejects.toThrow(
      /positive whole number/,
    );
    expect(Object.keys(await log())).toHaveLength(0);
  });

  it('writes a Gathering entry and only undoes entries added from this page', async () => {
    const { id } = await addGatheringPoints(db, cats, { teamId: 'team-01', activityId: 'photo-booth', points: 2 });
    const e = (await log())[id];
    expect(e.categoryId).toBe('gathering');
    expect(e.activityId).toBe('photo-booth');
    const other = await addScore(db, { teamId: 'team-01', points: 2, categoryId: 'gathering', activityId: 'icebreaker' });
    await expect(undoPageEntry(db, other.id)).rejects.toThrow();
    await undoPageEntry(db, id);
    expect((await log())[id].undone).toBe(true);
  });
});

describe('early-bird page', () => {
  function open() {
    return render(
      <MemoryRouter initialEntries={['/earlybird']}>
        <EarlyBirdPage db={db} eventId={EVENT_ID} />
      </MemoryRouter>,
    );
  }

  it('is behind the staff PIN', async () => {
    sessionStorage.clear();
    open();
    expect(await screen.findByLabelText('PIN')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Calculate early-bird points' })).not.toBeInTheDocument();
  });

  it('shows a preview that matches the written entries, and the UI offers no non-Gathering activity', async () => {
    const user = userEvent.setup();
    await setupGuests();
    open();
    await user.click(await screen.findByRole('button', { name: 'Calculate early-bird points' }));
    const table = await screen.findByRole('table', { name: 'Early-bird preview' });
    const rows = within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(rows).toEqual([
      ['Blue', '2', '4'],
      ['Red', '1', '2'],
    ]);
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await screen.findByText(/Early-bird points written for 2 team/);
    const written = Object.values(await log()).filter((e) => e.activityId === 'early-arrival');
    expect(written.map((e) => [e.teamId, e.points]).sort()).toEqual([
      ['team-a', 4],
      ['team-b', 2],
    ]);

    const select = screen.getByLabelText('Activity');
    const options = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(options.join(' ')).not.toMatch(/Emoji|verse|Family Feud|Manual/i);
    expect(options).toHaveLength(5);
    expect(screen.queryByRole('link', { name: /score/i })).not.toBeInTheDocument();
  });

  it('adds gathering points with prefilled points and undoes them from the recent list', async () => {
    const user = userEvent.setup();
    await setupGuests();
    open();
    await screen.findByRole('button', { name: 'Calculate early-bird points' });
    await user.selectOptions(screen.getByLabelText('Team'), 'team-a');
    await user.selectOptions(screen.getByLabelText('Activity'), 'gratitude-wall');
    await waitFor(() => expect(screen.getByLabelText('Points')).toHaveValue(2));
    await user.click(screen.getByRole('button', { name: 'Add points' }));
    await screen.findByText(/Added 2 points to Blue/);
    const list = screen.getByRole('list', { name: 'Recent entries from this page' });
    await within(list).findByText(/Blue: 2 pts/);
    expect(computeTotals(await log())['team-a']).toBe(2);
    await user.click(within(list).getByRole('button', { name: /Undo 2 points for Blue/ }));
    await screen.findByText('Entry undone.');
    expect(computeTotals(await log())['team-a'] ?? 0).toBe(0);
  });

  it.each([0, 50, 150])('writes only one entry when Add points is double-tapped %i ms apart', async (gap) => {
    const user = userEvent.setup();
    await setupGuests();
    open();
    await screen.findByRole('button', { name: 'Calculate early-bird points' });
    await user.selectOptions(screen.getByLabelText('Team'), 'team-a');
    await user.selectOptions(screen.getByLabelText('Activity'), 'gratitude-wall');
    await waitFor(() => expect(screen.getByLabelText('Points')).toHaveValue(2));
    const button = screen.getByRole('button', { name: 'Add points' });
    // Two taps in the same tick, before React can re-render with busy.
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await screen.findByText(/Added 2 points to Blue/);
    // A tap after the first write has resolved, with the form still filled in.
    await act(async () => {
      await new Promise((r) => setTimeout(r, gap));
    });
    await act(async () => {
      fireEvent.click(button);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    const pageEntries = async () => Object.values(await log()).filter((e) => e.reason?.startsWith('Early-bird page'));
    expect(await pageEntries()).toHaveLength(1);
    expect(computeTotals(await log())['team-a']).toBe(2);
    // Feedback stays visible, and the team is reset until staff pick one again.
    expect(screen.getByText(/Added 2 points to Blue/)).toBeInTheDocument();
    expect(screen.getByLabelText('Team')).toHaveValue('');

    // Picking the team again re-arms the form.
    await user.selectOptions(screen.getByLabelText('Team'), 'team-a');
    await user.click(button);
    await waitFor(async () => {
      expect(await pageEntries()).toHaveLength(2);
    });
  });

  it.each(['-3', '0', '2.5'])('rejects %s gathering points on the page', async (value) => {
    const user = userEvent.setup();
    await setupGuests();
    open();
    await screen.findByRole('button', { name: 'Calculate early-bird points' });
    const points = screen.getByLabelText('Points');
    expect(points).toHaveAttribute('min', '1');
    expect(points).toHaveAttribute('step', '1');
    await user.selectOptions(screen.getByLabelText('Team'), 'team-a');
    await user.selectOptions(screen.getByLabelText('Activity'), 'icebreaker');
    await user.clear(points);
    await user.type(points, value);
    await user.click(screen.getByRole('button', { name: 'Add points' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Points must be a positive whole number.');
    expect(Object.keys(await log())).toHaveLength(0);
  });

  it('saves the cutoff and points per guest through the Db', async () => {
    const user = userEvent.setup();
    open();
    const ppg = await screen.findByLabelText('Points per guest');
    await user.clear(ppg);
    await user.type(ppg, '3');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await screen.findByText('Early-bird settings saved.');
    const stored = await db.get<{ pointsPerGuest: number; cutoffTime: string }>(base + '/settings/earlyBird');
    expect(stored?.pointsPerGuest).toBe(3);
    expect(Number.isNaN(Date.parse(stored!.cutoffTime))).toBe(false);
  });
});

describe('routing', () => {
  it('renders the early-bird page at /earlybird', async () => {
    render(
      <MemoryRouter initialEntries={['/earlybird']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Early-bird and gathering points' }),
    ).toBeInTheDocument();
  });

  it('shows the PIN gate at /earlybird when locked', async () => {
    sessionStorage.clear();
    render(
      <MemoryRouter initialEntries={['/earlybird']}>
        <AppRoutes />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Early-bird' })).toBeInTheDocument();
  });
});
