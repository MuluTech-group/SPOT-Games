import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import { computeTotals } from '../../lib/domain/score';
import type { ScoreEntry, ScoringSettings, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import { searchTeams } from './scoringData';

const base = 'events/' + EVENT_ID;
const PIN = '2468';

async function unlock() {
  const hash = await hashPin(PIN);
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

async function log(): Promise<Record<string, ScoreEntry>> {
  return (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
}

async function teamIdByName(name: string): Promise<string> {
  const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
  const found = Object.entries(teams).find(([, t]) => t.name === name);
  if (!found) throw new Error('no team ' + name);
  return found[0];
}

beforeEach(async () => {
  sessionStorage.clear();
  await db.set('events', null);
  await seedDemoEvent(db, { teams: 4 });
  await setSimplePoints(db, EVENT_ID);
  await db.set(base + '/scoreLog', null);
  await unlock();
});

describe('score settings page', () => {
  it('shows default categories, activities and timers', async () => {
    open('/score/settings');
    expect(await screen.findByRole('heading', { level: 3, name: 'Gathering' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Games' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Bonus' })).toBeInTheDocument();
    expect(screen.getByLabelText('Points for Unscramble the verse correct')).toHaveValue('10');
    expect(screen.getByLabelText('Points for Unscramble the verse tried')).toHaveValue('2');
    // The page shows the default 30 seconds for a moment, until the saved timers are read.
    await waitFor(() => expect(screen.getByLabelText('Seconds for timer Emoji puzzle')).toHaveValue('20'));
    // The verse has no timer: it stays open until Game 1 starts.
    expect(screen.queryByLabelText(/Seconds for timer .*verse/)).toBeNull();
  });

  it('is behind the staff PIN', async () => {
    sessionStorage.clear();
    open('/score/settings');
    expect(await screen.findByRole('heading', { level: 1, name: 'Score settings' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'Gathering' })).not.toBeInTheDocument();
  });

  it('renames, changes points, adds categories, activities and timers', async () => {
    const user = userEvent.setup();
    open('/score/settings');
    await screen.findByRole('heading', { level: 3, name: 'Bonus' });

    const pts = screen.getByLabelText('Points for Gratitude wall');
    await user.clear(pts);
    await user.type(pts, '4');
    await user.click(screen.getByRole('button', { name: 'Save Gratitude wall' }));
    await waitFor(async () => {
      const s = await db.get<ScoringSettings>(base + '/settings/scoring');
      expect(s?.categories[0].activities.find((a) => a.id === 'gratitude-wall')?.points).toBe(4);
    });

    await user.type(screen.getByLabelText('New activity in Bonus'), 'Best costume');
    const np = screen.getByLabelText('Points for new activity in Bonus');
    await user.clear(np);
    await user.type(np, '3');
    const bonus = screen.getByRole('heading', { level: 3, name: 'Bonus' }).closest('.scoring-category') as HTMLElement;
    await user.click(within(bonus).getByRole('button', { name: 'Add activity' }));
    expect(await screen.findByLabelText('Points for Best costume')).toHaveValue('3');

    await user.type(screen.getByLabelText('New category name'), 'Worship');
    await user.click(screen.getByRole('button', { name: 'Add category' }));
    expect(await screen.findByRole('heading', { level: 3, name: 'Worship' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Rename category Bonus' }));
    const catName = screen.getByLabelText('Category name');
    await user.clear(catName);
    await user.type(catName, 'Extras');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { level: 3, name: 'Extras' })).toBeInTheDocument();

    const secs = screen.getByLabelText('Seconds for timer Emoji puzzle');
    await user.clear(secs);
    await user.type(secs, '30');
    await user.click(screen.getByRole('button', { name: 'Save timer Emoji puzzle' }));
    await waitFor(async () => {
      const t = await db.get<{ timers: { id: string; seconds: number }[] }>(base + '/settings/timers');
      expect(t?.timers.find((x) => x.id === 'emoji')?.seconds).toBe(30);
    });

    // Other settings untouched.
    const settings = await db.get<{ staffPinHash: string; teamColors: unknown[] }>(base + '/settings');
    expect(settings?.staffPinHash).toBeTruthy();
    expect(settings?.teamColors).toHaveLength(6);
  });
});

describe('score page', () => {
  async function addPoints(user: ReturnType<typeof userEvent.setup>, team: string, activity: string, points?: string, reason?: string) {
    await user.click(await screen.findByRole('button', { name: team }));
    await user.selectOptions(screen.getByLabelText('Activity'), activity);
    if (points !== undefined) {
      const p = screen.getByLabelText('Points');
      await user.clear(p);
      await user.type(p, points);
    }
    if (reason !== undefined) await user.type(screen.getByLabelText(/^Reason/), reason);
    await user.click(screen.getByRole('button', { name: 'Add points' }));
  }

  it('is behind the staff PIN', async () => {
    sessionStorage.clear();
    open('/score');
    expect(await screen.findByRole('heading', { level: 1, name: 'Score' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add points' })).not.toBeInTheDocument();
  });

  it('searches teams by name or color', async () => {
    const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
    expect(searchTeams(teams, [], 'blue').length).toBeGreaterThan(0);
    expect(searchTeams(teams, [{ id: 'red', name: 'Red' }], 'red').every((t) => t.team.color === 'red')).toBe(true);
  });

  it('adds points after confirmation, stores role, time and reason, and updates totals', async () => {
    const user = userEvent.setup();
    open('/score');
    await addPoints(user, 'Team 3 Blue', 'emoji-hard');
    expect(await screen.findByRole('dialog')).toHaveTextContent('Add 3 points to Team 3 Blue');
    expect(Object.keys(await log())).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(async () => expect(Object.keys(await log())).toHaveLength(1));
    const [entry] = Object.values(await log());
    expect(entry).toMatchObject({ teamId: await teamIdByName('Team 3 Blue'), points: 3, activityId: 'emoji-hard', byRole: 'staff', undone: false });
    // Firebase does not store null, so undoOf: null is not kept; a missing undoOf means the same.
    expect(entry.undoOf ?? null).toBeNull();
    expect(entry.at).toBeGreaterThan(0);
    expect(entry.reason).toBeTruthy();
    expect(computeTotals(await log())[await teamIdByName('Team 3 Blue')]).toBe(3);
  });

  it('cancelling the confirmation writes nothing', async () => {
    const user = userEvent.setup();
    open('/score');
    await addPoints(user, 'Team 3 Blue', 'emoji-hard');
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(Object.keys(await log())).toHaveLength(0);
  });

  it('requires a reason for the manual adjustment and allows any number', async () => {
    const user = userEvent.setup();
    open('/score');
    await addPoints(user, 'Team 1 Red', 'manual', '-4');
    expect(await screen.findByRole('alert')).toHaveTextContent('reason is required');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Reason/), 'Late penalty mix-up');
    await user.click(screen.getByRole('button', { name: 'Add points' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(async () => expect(Object.keys(await log())).toHaveLength(1));
    const [entry] = Object.values(await log());
    expect(entry.points).toBe(-4);
    expect(entry.reason).toBe('Late penalty mix-up');
  });

  it('undo restores the previous total, keeps both entries, and cannot be repeated', async () => {
    const user = userEvent.setup();
    open('/score');
    const blue = await teamIdByName('Team 3 Blue');
    await addPoints(user, 'Team 3 Blue', 'emoji-hard');
    await user.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(async () => expect(computeTotals(await log())[blue]).toBe(3));

    await user.click(await screen.findByRole('button', { name: /^Undo 3 points for Team 3 Blue/ }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Undo 3 points for Team 3 Blue?');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(async () => expect(Object.keys(await log())).toHaveLength(2));
    const after = await log();
    expect(computeTotals(after)[blue] ?? 0).toBe(0);
    const entries = Object.entries(after);
    const original = entries.find(([, e]) => !e.undoOf)!;
    const undo = entries.find(([, e]) => e.undoOf)!;
    expect(original[1].undone).toBe(true);
    expect(undo[1].undoOf).toBe(original[0]);
    expect(undo[1].byRole).toBe('staff');

    await waitFor(() => expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument());
    expect(screen.getByText('Undone')).toBeInTheDocument();
  });

  it('changing an activity in settings changes the prefill, not past entries', async () => {
    const user = userEvent.setup();
    open('/score');
    await addPoints(user, 'Team 3 Blue', 'emoji-hard');
    await user.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(async () => expect(Object.keys(await log())).toHaveLength(1));

    await db.update(base + '/settings/scoring/categories/1/activities/2', { points: 7 });
    await user.selectOptions(screen.getByLabelText('Activity'), 'emoji-easy');
    await user.selectOptions(screen.getByLabelText('Activity'), 'emoji-hard');
    await waitFor(() => expect(screen.getByLabelText('Points')).toHaveValue('7'));
    expect(Object.values(await log())[0].points).toBe(3);
  });
});
