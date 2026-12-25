import { describe, expect, it } from 'vitest';
import { createMemoryDb } from '../db/memoryDb';
import { seedDemoEvent } from './seed';
import { computeTotals } from './score';
import * as teamsApi from './teams';
import type { Guest, ScoreEntry, Settings, Team } from './types';

describe('seedDemoEvent', () => {
  it('produces 30 teams with guests and score entries in the in-memory db', async () => {
    const db = createMemoryDb();
    const result = await seedDemoEvent(db, { teams: 30, eventId: 'nye-2026' });
    const teams = await db.get<Record<string, Team>>('events/nye-2026/teams');
    const guests = await db.get<Record<string, Guest>>('events/nye-2026/guests');
    const log = await db.get<Record<string, ScoreEntry>>('events/nye-2026/scoreLog');
    const settings = await db.get<Settings>('events/nye-2026/settings');

    expect(result.teamIds).toHaveLength(30);
    expect(Object.keys(teams!)).toHaveLength(30);
    expect(Object.keys(guests!).length).toBeGreaterThan(30);
    expect(Object.keys(log!).length).toBeGreaterThan(30);
    expect(settings?.teamColors).toHaveLength(6);
    expect(settings?.teamSize).toBe(10);

    const names = Object.values(teams!).map((t) => t.name);
    expect(names).toContain('Team 3 Blue');
    expect(names).toContain('Team 9 Blue');
    expect(new Set(names).size).toBe(30);

    const codes = Object.values(teams!).map((t) => t.code);
    expect(new Set(codes).size).toBe(30);
    for (const code of codes) expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);

    for (const [teamId, team] of Object.entries(teams!)) {
      expect(team.leaderGuestId).toBeTruthy();
      expect(guests![team.leaderGuestId!].teamId).toBe(teamId);
      expect(guests![team.leaderGuestId!].isLeader).toBe(true);
    }

    expect(Object.values(log!).some((e) => e.undone)).toBe(true);
    expect(Object.keys(computeTotals(log)).length).toBeGreaterThan(0);
  });

  it('is deterministic', async () => {
    const a = createMemoryDb();
    const b = createMemoryDb();
    await seedDemoEvent(a, { eventId: 'e' });
    await seedDemoEvent(b, { eventId: 'e' });
    expect(await a.get('events/e')).toEqual(await b.get('events/e'));
  });
});

describe('teams.ts signatures', () => {
  it('exports all listed functions', () => {
    for (const name of ['nextTeamNumber', 'createTeam', 'placeGuests', 'addGuest', 'moveGuest', 'setLeader', 'swapLeader'] as const) {
      expect(typeof teamsApi[name]).toBe('function');
    }
  });
});
