import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryDb } from '../../lib/db/memoryDb';
import { EVENT_ID } from '../../lib/db/event';
import { scoreLogPath, undoScore } from '../../lib/domain/score';
import { defaultSettings } from '../../lib/domain/seed';
import {
  addGuest,
  closeEarlyArrival,
  createTeam,
  earlyArrivalEntryId,
} from '../../lib/domain/teams';
import type { Guest, ScoreEntry, Team, TeamColor } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import { buildEarlyArrivalView } from './earlybirdData';
import EarlyBirdPage from './index';

const RED: TeamColor = { id: 'red', name: 'Red', hex: '#b91c1c' };
const BLUE: TeamColor = { id: 'blue', name: 'Blue', hex: '#1d4ed8' };
const GREEN: TeamColor = { id: 'green', name: 'Green', hex: '#15803d' };

const base = 'events/' + EVENT_ID;
let db: MemoryDb;

async function unlock() {
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

beforeEach(async () => {
  sessionStorage.clear();
  db = new MemoryDb();
  await db.set(base + '/settings', { ...defaultSettings(), teamSize: 2 });
  await unlock();
});

describe('buildEarlyArrivalView', () => {
  it('orders full teams by place and lists teams not full yet by team name', () => {
    const teams: Record<string, Team> = {
      t1: { number: 1, name: 'Team 1 Red', color: 'red', code: 'AAA111', leaderGuestId: null, createdAt: 1 },
      t2: { number: 2, name: 'Team 2 Blue', color: 'blue', code: 'BBB222', leaderGuestId: null, createdAt: 2 },
      t3: { number: 3, name: 'Team 3 Green', color: 'green', code: 'CCC333', leaderGuestId: null, createdAt: 3 },
    };
    const guests: Record<string, Guest> = {
      g1: { fullName: 'A', teamId: 't1', isLeader: false, checkedInAt: 10 },
      g2: { fullName: 'B', teamId: 't1', isLeader: false, checkedInAt: 20 },
      g3: { fullName: 'C', teamId: 't2', isLeader: false, checkedInAt: 30 },
      g4: { fullName: 'D', teamId: 't2', isLeader: false, checkedInAt: 40 },
      g5: { fullName: 'E', teamId: 't3', isLeader: false, checkedInAt: 50 },
    };
    const log: Record<string, ScoreEntry> = {
      'early-t2': {
        teamId: 't2',
        points: 5,
        categoryId: 'gathering',
        activityId: 'early-arrival',
        reason: 'Early arrival: place 1',
        at: 1000,
        byRole: 'system',
        undone: false,
        undoOf: null,
      },
      'early-t1': {
        teamId: 't1',
        points: 5,
        categoryId: 'gathering',
        activityId: 'early-arrival',
        reason: 'Early arrival: place 2',
        at: 2000,
        byRole: 'system',
        undone: true,
        undoOf: null,
      },
    };

    const view = buildEarlyArrivalView(teams, guests, log, 2);
    expect(view.fullTeams.map((r) => [r.place, r.teamName, r.points, r.undone])).toEqual([
      [1, 'Team 2 Blue', 5, false],
      [2, 'Team 1 Red', 5, true],
    ]);
    expect(view.notFullTeams).toEqual([
      {
        teamId: 't3',
        teamName: 'Team 3 Green',
        memberCount: 1,
        teamSize: 2,
        closingPoints: null,
        closingUndone: false,
      },
    ]);
  });
});

describe('/earlybird read-only page', () => {
  it('shows full teams with place, team, time and points, and teams not full yet, with no edit controls', async () => {
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const t3 = (await createTeam(db, GREEN, EVENT_ID)).teamId;

    // Fill t2 first (place 1), then t1 (place 2), leave t3 with 1 guest
    await addGuest(db, 'Guest 1', t2, EVENT_ID);
    await addGuest(db, 'Guest 2', t2, EVENT_ID);
    await addGuest(db, 'Guest 3', t1, EVENT_ID);
    await addGuest(db, 'Guest 4', t1, EVENT_ID);
    await addGuest(db, 'Guest 5', t3, EVENT_ID);

    // Undo t1's entry to verify Undone tag appears
    await undoScore(db, earlyArrivalEntryId(t1), { byRole: 'staff', reason: 'Fix', eventId: EVENT_ID });

    render(<MemoryRouter initialEntries={['/earlybird']}><EarlyBirdPage db={db} eventId={EVENT_ID} /></MemoryRouter>);
    await screen.findByRole('heading', { level: 1, name: 'Early arrival' });

    // Read-only: no inputs, no Preview/Apply/Add points/Undo buttons
    expect(screen.queryByRole('button', { name: /Preview|Apply|Add points|Undo/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Cutoff|Points per guest/i)).not.toBeInTheDocument();

    const tables = await screen.findAllByRole('table');
    expect(tables).toHaveLength(2);

    const fullRows = within(tables[0]).getAllByRole('row');
    expect(fullRows[1]).toHaveTextContent('1');
    expect(fullRows[1]).toHaveTextContent('Team 2 Blue');
    expect(fullRows[1]).toHaveTextContent('+5');
    expect(fullRows[2]).toHaveTextContent('2');
    expect(fullRows[2]).toHaveTextContent('Team 1 Red');
    expect(fullRows[2]).toHaveTextContent('Undone');

    const notFullRows = within(tables[1]).getAllByRole('row');
    expect(notFullRows[1]).toHaveTextContent('Team 3 Green');
    expect(notFullRows[1]).toHaveTextContent('1 / 2');
  });

  it('shows closed status and closing points after Game 1 starts, and offline badge when offline', async () => {
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    await addGuest(db, 'Guest 1', t1, EVENT_ID);
    await closeEarlyArrival(db, EVENT_ID, Date.UTC(2026, 11, 31, 21, 0, 0));

    render(<MemoryRouter initialEntries={['/earlybird']}><EarlyBirdPage db={db} eventId={EVENT_ID} /></MemoryRouter>);
    expect(await screen.findByText(/Early arrival closed when Game 1 started/)).toBeInTheDocument();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Team 1 Red')).toBeInTheDocument();
    expect(within(table).getByText('+1')).toBeInTheDocument();

    // Verify scoreLog entry exists
    const log = await db.get<Record<string, ScoreEntry>>(scoreLogPath(EVENT_ID));
    expect(log?.[earlyArrivalEntryId(t1)]?.points).toBe(1);

    // Offline badge keeps last loaded list
    expect(screen.queryByTestId('earlybird-offline')).not.toBeInTheDocument();
    act(() => db.setOnline(false));
    expect(screen.getByTestId('earlybird-offline')).toHaveTextContent(/Offline/i);
    expect(within(table).getByText('Team 1 Red')).toBeInTheDocument();
  });
});
