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
  applyNightPlanActionDb,
  isInternalPath,
  addNightPlanStep,
  doneNightPlanStep,
  moveNightPlanStep,
  nextStepAfter,
  nightPlanPath,
  normalizeNightPlan,
  removeNightPlanStep,
  resetNightPlanStatuses,
  saveNightPlan,
  type NightPlanAction,
  type NightPlanStep,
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
      'Unscramble the verse',
      'Emoji puzzles',
      'Family Feud',
      'Winners',
    ]);

    const s1 = startNightPlanStep(start, 'checkin');
    expect(s1.filter((s) => s.status === 'now').map((s) => s.id)).toEqual(['checkin']);

    // Done marks Check-in done and moves Scrambled verse to now
    const s2 = doneNightPlanStep(s1, 'checkin');
    expect(s2.find((s) => s.id === 'checkin')?.status).toBe('done');
    expect(s2.filter((s) => s.status === 'now').map((s) => s.id)).toEqual(['verse']);

    // Going back to Check-in sets Check-in to now and clears Scrambled verse from now
    const s3 = startNightPlanStep(s2, 'checkin');
    expect(s3.filter((s) => s.status === 'now').map((s) => s.id)).toEqual(['checkin']);
    expect(s3.find((s) => s.id === 'verse')?.status).toBe('not-started');
  });

  it('supports adding, renaming, editing time, reordering, and removing steps', () => {
    let steps = [...DEFAULT_NIGHT_PLAN_STEPS];
    steps = addNightPlanStep(steps, { name: 'Break', plannedTime: '8:30 PM' }, 'break');
    expect(steps.at(-1)).toMatchObject({ id: 'break', name: 'Break', plannedTime: '8:30 PM', status: 'not-started' });

    steps = updateNightPlanStep(steps, 'break', { name: 'Snack break', plannedTime: '8:45 PM' });
    expect(steps.at(-1)).toMatchObject({ id: 'break', name: 'Snack break', plannedTime: '8:45 PM' });

    steps = moveNightPlanStep(steps, 'break', -1);
    expect(steps.map((s) => s.id)).toEqual(['checkin', 'verse', 'emoji', 'family-feud', 'break', 'winners']);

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

    // Device 1 clicks Start on Check-in, then Done -> advances to Scrambled verse
    const d1Focus = within(device1).getByTestId('night-plan-focus');
    await user.click(within(d1Focus).getByRole('button', { name: 'Start' }));

    await waitFor(() => {
      expect(within(device2).getByTestId('night-plan-step-checkin')).toHaveAttribute('data-status', 'now');
    });

    await user.click(within(d1Focus).getByRole('button', { name: 'Done' }));

    // Device 2 updates automatically without reload
    await waitFor(() => {
      expect(within(device2).getByTestId('night-plan-current-name')).toHaveTextContent('Unscramble the verse');
      expect(within(device2).getByTestId('night-plan-step-checkin')).toHaveAttribute('data-status', 'done');
      expect(within(device2).getByTestId('night-plan-step-verse')).toHaveAttribute('data-status', 'now');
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
      expect(saved.map((s) => s.id)).toEqual(['checkin', 'verse', 'family-feud', 'emoji', 'winners']);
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

describe('Night plan changes from two hosts (transactions)', () => {
  const P = nightPlanPath(EVENT);
  const statuses = (steps: NightPlanStep[]) => steps.map((s) => s.id + ':' + s.status);

  it('a late Done on a step that is already done does not roll the plan back (host offline for a moment)', async () => {
    const db = await unlockedDb();
    await applyNightPlanActionDb(db, EVENT, { type: 'start', stepId: 'checkin', fromStatus: 'not-started' });
    // Host A goes offline and taps Done on Check-in (sent later).
    const lateDoneFromA: NightPlanAction = { type: 'done', stepId: 'checkin' };
    // Host B taps Done on Check-in, Scrambled verse and Emoji puzzles.
    await applyNightPlanActionDb(db, EVENT, { type: 'done', stepId: 'checkin' });
    await applyNightPlanActionDb(db, EVENT, { type: 'done', stepId: 'verse' });
    await applyNightPlanActionDb(db, EVENT, { type: 'done', stepId: 'emoji' });
    const before = normalizeNightPlan(await db.get(P));
    expect(statuses(before)).toEqual(['checkin:done', 'verse:done', 'emoji:done', 'family-feud:now', 'winners:not-started']);
    // Host A reconnects and its Done arrives.
    await applyNightPlanActionDb(db, EVENT, lateDoneFromA);
    expect(statuses(normalizeNightPlan(await db.get(P)))).toEqual(statuses(before));
  });

  it('the old whole-list write would have rolled the plan back (shows what the transaction fixes)', () => {
    const staleViewOfA = startNightPlanStep(normalizeNightPlan(null), 'checkin');
    let server = doneNightPlanStep(staleViewOfA, 'checkin');
    server = doneNightPlanStep(server, 'emoji');
    server = doneNightPlanStep(server, 'family-feud');
    expect(statuses(doneNightPlanStep(staleViewOfA, 'checkin'))).not.toEqual(statuses(server));
  });

  it('a late Start or Back does not undo what another host did', async () => {
    const db = await unlockedDb();
    await applyNightPlanActionDb(db, EVENT, { type: 'start', stepId: 'checkin', fromStatus: 'not-started' });
    // A saw Check-in as "now" and taps Back while offline.
    await applyNightPlanActionDb(db, EVENT, { type: 'done', stepId: 'checkin' });
    await applyNightPlanActionDb(db, EVENT, { type: 'back', stepId: 'checkin' });
    expect(statuses(normalizeNightPlan(await db.get(P)))).toEqual([
      'checkin:done',
      'verse:now',
      'emoji:not-started',
      'family-feud:not-started',
      'winners:not-started',
    ]);
    // A saw Scrambled verse as "not started" and taps Start while offline; B already finished it.
    await applyNightPlanActionDb(db, EVENT, { type: 'done', stepId: 'verse' });
    await applyNightPlanActionDb(db, EVENT, { type: 'start', stepId: 'verse', fromStatus: 'not-started' });
    expect(normalizeNightPlan(await db.get(P)).find((s) => s.id === 'emoji')?.status).toBe('now');
    // Going back on purpose still works: Start on a step that is done on this page.
    await applyNightPlanActionDb(db, EVENT, { type: 'start', stepId: 'checkin', fromStatus: 'done' });
    const now = normalizeNightPlan(await db.get(P));
    expect(now.find((s) => s.id === 'checkin')?.status).toBe('now');
    expect(now.find((s) => s.id === 'emoji')?.status).toBe('not-started');
  });

  it('editing the time keeps a rename another host saved while the edit form was open', async () => {
    const user = userEvent.setup();
    const db = await unlockedDb();
    const { container: deviceA } = renderHost(db);
    await waitFor(() => expect(within(deviceA).getByTestId('night-plan')).toBeInTheDocument());

    // Host A opens Edit plan and types a time for Check-in.
    await user.click(within(deviceA).getByRole('button', { name: 'Edit plan' }));
    await user.type(within(deviceA).getByLabelText('Planned time for Check-in'), '7:00 PM');
    // Host B renames Check-in to Welcome.
    await applyNightPlanActionDb(db, EVENT, { type: 'edit', stepId: 'checkin', patch: { name: 'Welcome' } });
    // Host A taps Save.
    await user.click(within(within(deviceA).getByTestId('night-plan-step-checkin')).getByRole('button', { name: 'Save' }));

    await waitFor(async () => {
      const saved = normalizeNightPlan(await db.get(P));
      expect(saved[0]).toMatchObject({ id: 'checkin', name: 'Welcome', plannedTime: '7:00 PM' });
    });
  });

  it('a partial edit changes only the fields in the patch', () => {
    const steps = normalizeNightPlan({
      steps: [{ id: 'checkin', name: 'Welcome', status: 'now', plannedTime: '6:00 PM', path: '/checkin' }],
    });
    expect(updateNightPlanStep(steps, 'checkin', { plannedTime: '7:00 PM' })[0]).toEqual({
      id: 'checkin',
      name: 'Welcome',
      status: 'now',
      plannedTime: '7:00 PM',
      path: '/checkin',
    });
    expect(updateNightPlanStep(steps, 'checkin', { name: 'Doors' })[0]).toMatchObject({ name: 'Doors', plannedTime: '6:00 PM', path: '/checkin' });
  });

  it('rename, add, reorder or remove on one host does not lose Start or Done on the other', async () => {
    const db = await unlockedDb();
    await applyNightPlanActionDb(db, EVENT, { type: 'start', stepId: 'checkin', fromStatus: 'not-started' });
    // Both hosts act on the same stored plan at the same moment.
    await Promise.all([
      applyNightPlanActionDb(db, EVENT, { type: 'edit', stepId: 'winners', patch: { name: 'Winners!' } }),
      applyNightPlanActionDb(db, EVENT, { type: 'done', stepId: 'checkin' }),
    ]);
    let s = normalizeNightPlan(await db.get(P));
    expect(s.find((x) => x.id === 'checkin')?.status).toBe('done');
    expect(s.find((x) => x.id === 'verse')?.status).toBe('now');
    expect(s.find((x) => x.id === 'winners')?.name).toBe('Winners!');

    await Promise.all([
      applyNightPlanActionDb(db, EVENT, { type: 'add', step: { id: 'photos', name: 'Photo booth' } }),
      applyNightPlanActionDb(db, EVENT, { type: 'done', stepId: 'verse' }),
    ]);
    s = normalizeNightPlan(await db.get(P));
    expect(s.find((x) => x.id === 'verse')?.status).toBe('done');
    expect(s.find((x) => x.id === 'emoji')?.status).toBe('now');
    expect(s.map((x) => x.id)).toContain('photos');

    await Promise.all([
      applyNightPlanActionDb(db, EVENT, { type: 'move', stepId: 'winners', direction: -1 }),
      applyNightPlanActionDb(db, EVENT, { type: 'start', stepId: 'family-feud', fromStatus: 'not-started' }),
    ]);
    s = normalizeNightPlan(await db.get(P));
    expect(s.find((x) => x.id === 'family-feud')?.status).toBe('now');
    expect(s.find((x) => x.id === 'emoji')?.status).toBe('not-started');
    expect(s.map((x) => x.id)).toEqual(['checkin', 'verse', 'emoji', 'winners', 'family-feud', 'photos']);

    await Promise.all([
      applyNightPlanActionDb(db, EVENT, { type: 'remove', stepId: 'photos' }),
      applyNightPlanActionDb(db, EVENT, { type: 'done', stepId: 'family-feud' }),
    ]);
    s = normalizeNightPlan(await db.get(P));
    expect(s.map((x) => x.id)).toEqual(['checkin', 'verse', 'emoji', 'winners', 'family-feud']);
    expect(s.find((x) => x.id === 'family-feud')?.status).toBe('done');
    expect(s.some((x) => x.status === 'now')).toBe(false); // family-feud was the last step left
  });

  it('accepts only the app page paths', () => {
    for (const ok of ['/checkin', '/host/emoji', '/host/family-feud', '/screen', '/t/ABC123']) expect(isInternalPath(ok)).toBe(true);
    for (const bad of ['//example.com/', '/\\example.com/', 'https://example.com/', 'example.com', '/\\/example.com', '/ /x', '', 'javascript:alert(1)'])
      expect(isInternalPath(bad)).toBe(false);

    const stored = normalizeNightPlan({
      steps: [
        { id: 'a', name: 'A', status: 'not-started', path: '//example.com/' },
        { id: 'b', name: 'B', status: 'not-started', path: '/\\example.com/' },
        { id: 'c', name: 'C', status: 'not-started', path: '/checkin' },
      ],
    });
    expect(stored.map((s) => s.path)).toEqual([undefined, undefined, '/checkin']);
    expect(addNightPlanStep([], { name: 'X', path: '//example.com/' }, 'x')[0].path).toBeUndefined();
    expect(addNightPlanStep([], { name: 'X', path: '/\\example.com/' }, 'x')[0].path).toBeUndefined();
    expect(addNightPlanStep([], { name: 'X', path: '/score' }, 'x')[0].path).toBe('/score');
    const base = [{ id: 'x', name: 'X', status: 'not-started' as const, path: '/score' }];
    expect(updateNightPlanStep(base, 'x', { path: '//example.com/' })[0].path).toBeUndefined();
    expect(updateNightPlanStep(base, 'x', { path: '/\\example.com/' })[0].path).toBeUndefined();
    expect(updateNightPlanStep(base, 'x', { path: '/host/verse' })[0].path).toBe('/host/verse');
  });

  it('removing the last step leaves an empty plan ("No steps yet")', async () => {
    const user = userEvent.setup();
    const db = await unlockedDb();
    await saveNightPlan(db, EVENT, [{ id: 'only', name: 'Only step', status: 'not-started' }]);
    renderHost(db);
    await waitFor(() => expect(screen.getByTestId('night-plan-step-only')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Edit plan' }));
    await user.click(screen.getByRole('button', { name: 'Remove Only step' }));
    await waitFor(() => expect(screen.getByText('No steps yet. Tap Edit plan to add one.')).toBeInTheDocument());
    expect(normalizeNightPlan(await db.get(P))).toEqual([]);
    // Start fresh keeps it empty too.
    await startFresh(db, EVENT, 1700000000000);
    expect(normalizeNightPlan(await db.get(P))).toEqual([]);
    // A plan that was never saved still shows the default steps.
    expect(normalizeNightPlan(null)).toHaveLength(5);
  });

  it('a saved plan keeps its own order while a new event uses the slide order', async () => {
    const db = await unlockedDb();
    // New event (nothing saved) uses the slide order: Check-in, Scrambled verse, Emoji puzzles, Family Feud, Winners
    expect(normalizeNightPlan(await db.get(P)).map((s) => s.name)).toEqual([
      'Check-in',
      'Unscramble the verse',
      'Emoji puzzles',
      'Family Feud',
      'Winners',
    ]);

    // Existing event with a previously saved order keeps its own order unchanged
    const previousOrder: NightPlanStep[] = [
      { id: 'checkin', name: 'Check-in', status: 'done', path: '/checkin' },
      { id: 'emoji', name: 'Emoji puzzles', status: 'now', path: '/host/emoji' },
      { id: 'family-feud', name: 'Family Feud', status: 'not-started', path: '/host/family-feud' },
      { id: 'verse', name: 'Unscramble the verse', status: 'not-started', path: '/host/verse' },
      { id: 'winners', name: 'Winners', status: 'not-started', path: '/host/winners' },
    ];
    await saveNightPlan(db, EVENT, previousOrder);
    expect(normalizeNightPlan(await db.get(P)).map((s) => s.name)).toEqual([
      'Check-in',
      'Emoji puzzles',
      'Family Feud',
      'Unscramble the verse',
      'Winners',
    ]);
  });
});

describe('T91: next step on the bonus round page', () => {
  const next = (steps: NightPlanStep[]) => nextStepAfter(steps, '/host/bonus')?.name;
  const plan = () => normalizeNightPlan(null);

  it('is the step after Family Feud when the bonus round is not in the plan', () => {
    expect(next(plan())).toBe('Winners');
    expect(next(plan().map((s) => ({ ...s, status: s.id === 'emoji' ? 'now' : 'not-started' })))).toBe('Winners');
  });

  it('is the step after the bonus round when it is in the plan', () => {
    const steps = addNightPlanStep(plan(), { name: 'Bonus round', path: '/host/bonus' }, 'bonus');
    expect(next(addNightPlanStep(steps, { name: 'Closing song' }, 'song'))).toBe('Closing song');
  });
});
