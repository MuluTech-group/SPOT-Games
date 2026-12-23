import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import { startFresh } from '../event-tools/eventToolsData';
import HostPage from './index';
import { NightPlanBackLink } from './NightPlanBackLink';
import {
  DEFAULT_NIGHT_PLAN_STEPS,
  addNightPlanStep,
  doneNightPlanStep,
  moveNightPlanStep,
  nightPlanPath,
  normalizeNightPlan,
  removeNightPlanStep,
  resetNightPlanStatuses,
  saveNightPlan,
  startNightPlanStep,
  updateNightPlanStep,
} from './nightPlanData';

const EVENT = 'night-plan-test';
const base = 'events/' + EVENT;

type Db = ReturnType<typeof createMemoryDb>;

async function unlockedDb(): Promise<Db> {
  const db = createMemoryDb();
  await seedDemoEvent(db, { teams: 2, eventId: EVENT });
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
  return db;
}

function renderHost(db: Db) {
  return render(
    <MemoryRouter initialEntries={['/host']}>
      <Routes>
        <Route path="/host" element={<HostPage db={db} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('Night plan pure helpers', () => {
  it('ensures only one step is "now", advances on Done, and allows going back', () => {
    const start = normalizeNightPlan(null);
    expect(start.map((s) => s.name)).toEqual([
      'Check-in',
      'Emoji puzzles',
      'Family Feud',
      'Scrambled verse',
      'Winners',
    ]);

    const s1 = startNightPlanStep(start, 'checkin');
    expect(s1.filter((s) => s.status === 'now').map((s) => s.id)).toEqual(['checkin']);

    // Done marks Check-in done and moves Emoji puzzles to now
    const s2 = doneNightPlanStep(s1, 'checkin');
    expect(s2.find((s) => s.id === 'checkin')?.status).toBe('done');
    expect(s2.filter((s) => s.status === 'now').map((s) => s.id)).toEqual(['emoji']);

    // Going back to Check-in sets Check-in to now and clears Emoji puzzles from now
    const s3 = startNightPlanStep(s2, 'checkin');
    expect(s3.filter((s) => s.status === 'now').map((s) => s.id)).toEqual(['checkin']);
    expect(s3.find((s) => s.id === 'emoji')?.status).toBe('not-started');
  });

  it('supports adding, renaming, editing time, reordering, and removing steps', () => {
    let steps = [...DEFAULT_NIGHT_PLAN_STEPS];
    steps = addNightPlanStep(steps, { name: 'Break', plannedTime: '8:30 PM' }, 'break');
    expect(steps.at(-1)).toMatchObject({ id: 'break', name: 'Break', plannedTime: '8:30 PM', status: 'not-started' });

    steps = updateNightPlanStep(steps, 'break', { name: 'Snack break', plannedTime: '8:45 PM' });
    expect(steps.at(-1)).toMatchObject({ id: 'break', name: 'Snack break', plannedTime: '8:45 PM' });

    steps = moveNightPlanStep(steps, 'break', -1);
    expect(steps.map((s) => s.id)).toEqual(['checkin', 'emoji', 'family-feud', 'verse', 'break', 'winners']);

    steps = removeNightPlanStep(steps, 'break');
    expect(steps.find((s) => s.id === 'break')).toBeUndefined();
  });

  it('resetNightPlanStatuses keeps custom steps and planned times and sets all statuses to not-started', () => {
    const custom = [
      { id: 's1', name: 'Doors open', status: 'done' as const, plannedTime: '6:30 PM', path: '/checkin' },
      { id: 's2', name: 'Emoji round', status: 'now' as const, plannedTime: '7:15 PM', path: '/host/emoji' },
    ];
    const reset = resetNightPlanStatuses({ steps: custom });
    expect(reset.steps).toEqual([
      { id: 's1', name: 'Doors open', status: 'not-started', plannedTime: '6:30 PM', path: '/checkin' },
      { id: 's2', name: 'Emoji round', status: 'not-started', plannedTime: '7:15 PM', path: '/host/emoji' },
    ]);
  });
});

describe('Night plan on /host', () => {
  it('syncs the current step across two host devices without a reload and does not touch games', async () => {
    const user = userEvent.setup();
    const db = await unlockedDb();

    // Render two independent HostPage instances sharing the same db (two host devices)
    const { container: device1 } = renderHost(db);
    const { container: device2 } = renderHost(db);

    await waitFor(() => {
      expect(within(device1).getByTestId('night-plan-current-name')).toHaveTextContent('Check-in');
      expect(within(device2).getByTestId('night-plan-current-name')).toHaveTextContent('Check-in');
    });

    // Device 1 clicks Start on Check-in, then Done -> advances to Emoji puzzles
    const d1Focus = within(device1).getByTestId('night-plan-focus');
    await user.click(within(d1Focus).getByRole('button', { name: 'Start' }));

    await waitFor(() => {
      expect(within(device2).getByTestId('night-plan-step-checkin')).toHaveAttribute('data-status', 'now');
    });

    await user.click(within(d1Focus).getByRole('button', { name: 'Done' }));

    // Device 2 updates automatically without reload
    await waitFor(() => {
      expect(within(device2).getByTestId('night-plan-current-name')).toHaveTextContent('Emoji puzzles');
      expect(within(device2).getByTestId('night-plan-step-checkin')).toHaveAttribute('data-status', 'done');
      expect(within(device2).getByTestId('night-plan-step-emoji')).toHaveAttribute('data-status', 'now');
    });

    // Buttons do not open or close any games
    expect(await db.get(base + '/games/emoji/status')).toBeNull();
    expect(await db.get(base + '/games/family-feud/status')).toBeNull();
  });

  it('reorders steps with buttons (no drag needed), renames, edits times, adds, and removes', async () => {
    const user = userEvent.setup();
    const db = await unlockedDb();
    renderHost(db);

    await waitFor(() => {
      expect(screen.getByTestId('night-plan')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Edit plan' }));

    // Move "Family Feud" up above "Emoji puzzles" using button
    await user.click(screen.getByRole('button', { name: 'Move Family Feud up' }));

    await waitFor(async () => {
      const saved = normalizeNightPlan(await db.get(nightPlanPath(EVENT)));
      expect(saved.map((s) => s.id)).toEqual(['checkin', 'family-feud', 'emoji', 'verse', 'winners']);
    });

    // Rename Check-in and set planned time
    const nameInput = screen.getByLabelText('Name for Check-in');
    await user.clear(nameInput);
    await user.type(nameInput, 'Welcome & Check-in');
    const timeInput = screen.getByLabelText('Planned time for Check-in');
    await user.type(timeInput, '7:00 PM');
    const checkinRow = screen.getByTestId('night-plan-step-checkin');
    await user.click(within(checkinRow).getByRole('button', { name: 'Save' }));

    await waitFor(async () => {
      const saved = normalizeNightPlan(await db.get(nightPlanPath(EVENT)));
      expect(saved[0]).toMatchObject({ name: 'Welcome & Check-in', plannedTime: '7:00 PM' });
    });

    // Add a new step
    await user.type(screen.getByPlaceholderText('e.g. Announcements'), 'Photo booth');
    await user.type(screen.getByPlaceholderText('e.g. 8:15 PM'), '9:00 PM');
    await user.click(screen.getByRole('button', { name: 'Add step' }));

    await waitFor(async () => {
      const saved = normalizeNightPlan(await db.get(nightPlanPath(EVENT)));
      expect(saved.at(-1)).toMatchObject({ name: 'Photo booth', plannedTime: '9:00 PM' });
    });

    // Remove the added step
    await user.click(screen.getByRole('button', { name: 'Remove Photo booth' }));
    await waitFor(async () => {
      const saved = normalizeNightPlan(await db.get(nightPlanPath(EVENT)));
      expect(saved.find((s) => s.name === 'Photo booth')).toBeUndefined();
    });
  });

  it('NightPlanBackLink links back to /host and shows the next step name', async () => {
    const db = await unlockedDb();
    await saveNightPlan(db, EVENT, [
      { id: 'checkin', name: 'Check-in', status: 'done', path: '/checkin' },
      { id: 'emoji', name: 'Emoji puzzles', status: 'now', path: '/host/emoji' },
      { id: 'family-feud', name: 'Family Feud', status: 'not-started', path: '/host/family-feud' },
    ]);

    render(
      <MemoryRouter initialEntries={['/host/emoji']}>
        <NightPlanBackLink db={db} eventId={EVENT} currentPath="/host/emoji" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      const el = screen.getByTestId('night-plan-back-link');
      expect(el).toHaveTextContent('Night plan');
      expect(el).toHaveTextContent('Next: Family Feud');
      expect(within(el).getByRole('link', { name: 'Night plan' })).toHaveAttribute('href', '/host');
    });
  });

  it('Start fresh keeps the custom steps and planned times and resets every status to not-started', async () => {
    const db = await unlockedDb();
    await saveNightPlan(db, EVENT, [
      { id: 'checkin', name: 'Doors & Check-in', status: 'done', plannedTime: '7:00 PM', path: '/checkin' },
      { id: 'emoji', name: 'Emoji puzzles', status: 'now', plannedTime: '7:30 PM', path: '/host/emoji' },
      { id: 'break', name: 'Pizza break', status: 'not-started', plannedTime: '8:15 PM' },
    ]);

    const res = await startFresh(db, EVENT, 1700000000000);

    // Live event keeps the steps and times, with every status reset to not-started
    const livePlan = normalizeNightPlan(await db.get(nightPlanPath(EVENT)));
    expect(livePlan).toEqual([
      { id: 'checkin', name: 'Doors & Check-in', status: 'not-started', plannedTime: '7:00 PM', path: '/checkin' },
      { id: 'emoji', name: 'Emoji puzzles', status: 'not-started', plannedTime: '7:30 PM', path: '/host/emoji' },
      { id: 'break', name: 'Pizza break', status: 'not-started', plannedTime: '8:15 PM' },
    ]);

    // Archived event kept the pre-reset statuses
    const archivedPlan = normalizeNightPlan(await db.get('events/' + res.archiveEventId + '/settings/nightPlan'));
    expect(archivedPlan.find((s) => s.id === 'checkin')?.status).toBe('done');
    expect(archivedPlan.find((s) => s.id === 'emoji')?.status).toBe('now');
  });
});
