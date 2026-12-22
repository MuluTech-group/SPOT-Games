import { describe, expect, it } from 'vitest';
import { createMemoryDb } from '../db/memoryDb';
import { EVENT_ID } from '../db/event';
import { seedDemoEvent } from './seed';
import type { Guest, Team, TeamColor } from './types';
import {
  addGuest,
  createTeam,
  generateTeamCode,
  moveGuest,
  nextTeamName,
  placeGuests,
  setLeader,
  swapLeader,
  TEAM_CODE_ALPHABET,
  type OpenTeam,
} from './teams';

const BLUE: TeamColor = { id: 'blue', name: 'Blue', hex: '#1d4ed8' };
const RED: TeamColor = { id: 'red', name: 'Red', hex: '#b91c1c' };
const BASE = `events/${EVENT_ID}`;

function team(partial: Partial<Team>): Team {
  return { color: 'blue', number: 1, name: 'Blue', code: 'AAAAAA', leaderGuestId: null, createdAt: 0, ...partial };
}

async function teamsOf(db: ReturnType<typeof createMemoryDb>): Promise<Record<string, Team>> {
  return (await db.get<Record<string, Team>>(`${BASE}/teams`)) ?? {};
}

async function guestsOf(db: ReturnType<typeof createMemoryDb>): Promise<Record<string, Guest>> {
  return (await db.get<Record<string, Guest>>(`${BASE}/guests`)) ?? {};
}

describe('nextTeamName', () => {
  it('names the first team of a color with the color name, then Blue-2, Blue-3', () => {
    expect(nextTeamName('Blue', [])).toBe('Blue');
    const t1 = team({ number: 1, name: 'Blue' });
    expect(nextTeamName('Blue', [t1])).toBe('Blue-2');
    const t2 = team({ number: 2, name: 'Blue-2' });
    expect(nextTeamName('Blue', [t1, t2])).toBe('Blue-3');
  });

  it('ignores teams of other colors', () => {
    const red = team({ color: 'red', number: 1, name: 'Red' });
    const red2 = team({ color: 'red', number: 2, name: 'Red-2' });
    expect(nextTeamName('Blue', [red, red2])).toBe('Blue');
    expect(nextTeamName('Red', [red, red2])).toBe('Red-3');
  });

  it('never repeats a number, even when a middle team is emptied or missing', () => {
    const t1 = team({ number: 1, name: 'Blue' });
    const t3 = team({ number: 3, name: 'Blue-3' });
    expect(nextTeamName('Blue', [t1, t3])).toBe('Blue-4');
  });

  it('works with the seeded demo data', async () => {
    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 30 });
    const all = Object.values(await teamsOf(db));
    // 30 teams over 6 colors: 5 each, so the next blue team is Blue-6.
    expect(nextTeamName('Blue', all)).toBe('Blue-6');
  });
});

describe('createTeam', () => {
  it('creates Blue, Blue-2, Blue-3 in order and stores color id and number', async () => {
    const db = createMemoryDb();
    const a = await createTeam(db, BLUE, EVENT_ID);
    const b = await createTeam(db, BLUE, EVENT_ID);
    const c = await createTeam(db, BLUE, EVENT_ID);
    const r = await createTeam(db, RED, EVENT_ID);
    expect([a.team.name, b.team.name, c.team.name, r.team.name]).toEqual(['Blue', 'Blue-2', 'Blue-3', 'Red']);
    expect([a.team.number, b.team.number, c.team.number]).toEqual([1, 2, 3]);
    expect(a.team.color).toBe('blue');
    expect(a.team.leaderGuestId ?? null).toBeNull();
    const stored = await teamsOf(db);
    expect(Object.keys(stored)).toHaveLength(4);
    expect(stored[b.teamId].name).toBe('Blue-2');
  });

  it('continues numbering after seeded teams', async () => {
    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 30 });
    const next = await createTeam(db, BLUE, EVENT_ID);
    expect(next.team.name).toBe('Blue-6');
    expect(next.team.number).toBe(6);
  });

  it('gives two concurrent creates of the same color Blue and Blue-2, never two Blue', async () => {
    const db = createMemoryDb();
    const results = await Promise.all([
      createTeam(db, BLUE, EVENT_ID),
      createTeam(db, BLUE, EVENT_ID),
      createTeam(db, BLUE, EVENT_ID),
    ]);
    expect(results.map((r) => r.team.name).sort()).toEqual(['Blue', 'Blue-2', 'Blue-3']);
    const names = Object.values(await teamsOf(db)).map((t) => t.name);
    expect(new Set(names).size).toBe(3);
    expect(new Set(results.map((r) => r.teamId)).size).toBe(3);
  });

  it('generates unique 6-character codes from the allowed alphabet', async () => {
    const db = createMemoryDb();
    await seedDemoEvent(db, { teams: 30 });
    for (let i = 0; i < 40; i++) await createTeam(db, i % 2 ? BLUE : RED, EVENT_ID);
    const codes = Object.values(await teamsOf(db)).map((t) => t.code);
    expect(codes).toHaveLength(70);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    }
    for (let i = 0; i < 200; i++) {
      const code = generateTeamCode();
      expect(code).toHaveLength(6);
      for (const ch of code) expect(TEAM_CODE_ALPHABET).toContain(ch);
    }
    expect(TEAM_CODE_ALPHABET).not.toMatch(/[IO01]/);
  });
});

describe('placeGuests', () => {
  const teams: OpenTeam[] = [
    { teamId: 'six', memberCount: 6 },
    { teamId: 'nine', memberCount: 9 },
    { teamId: 'ten', memberCount: 10 },
  ];

  it('places a group of 1 on the first team in arrival order that has room', () => {
    expect(placeGuests(teams, 1, 10)).toEqual({ teamId: 'six' });
    expect(placeGuests(teams.slice(1), 1, 10)).toEqual({ teamId: 'nine' });
    expect(placeGuests(teams.slice(2), 1, 10)).toEqual({ needsNewTeam: true });
  });

  it('keeps a group of 5 together: no team with 6, 9 or 10 members can hold it under a cap of 10', () => {
    expect(placeGuests(teams, 5, 10)).toEqual({ needsNewTeam: true });
    expect(placeGuests([{ teamId: 'five', memberCount: 5 }, ...teams], 5, 10)).toEqual({ teamId: 'five' });
    expect(placeGuests([{ teamId: 'six', memberCount: 6 }], 4, 10)).toEqual({ teamId: 'six' });
  });

  it('needs a new team for a group of 11 when the cap is 10', () => {
    expect(placeGuests(teams, 11, 10)).toEqual({ needsNewTeam: true });
    expect(placeGuests([{ teamId: 'empty', memberCount: 0 }], 11, 10)).toEqual({ needsNewTeam: true });
  });

  it('skips a team that cannot hold the whole group and uses a later open team that fits', () => {
    const open: OpenTeam[] = [
      { teamId: 'nine', memberCount: 9 },
      { teamId: 'two', memberCount: 2 },
    ];
    expect(placeGuests(open, 5, 10)).toEqual({ teamId: 'two' });
  });

  it('fills exactly up to teamSize and needs a new team when there are no open teams', () => {
    expect(placeGuests([{ teamId: 'nine', memberCount: 9 }], 1, 10)).toEqual({ teamId: 'nine' });
    expect(placeGuests([], 1, 10)).toEqual({ needsNewTeam: true });
  });
});

describe('addGuest', () => {
  it('adds a guest to a team and flags possible duplicates by full name', async () => {
    const db = createMemoryDb();
    const t = await createTeam(db, BLUE, EVENT_ID);
    const first = await addGuest(db, 'Abebe Kebede', t.teamId);
    expect(first.possibleDuplicate).toBe(false);
    const stored = (await guestsOf(db))[first.guestId];
    expect(stored).toMatchObject({ fullName: 'Abebe Kebede', teamId: t.teamId, isLeader: false });

    const dup = await addGuest(db, '  abebe   kebede ', t.teamId);
    expect(dup.possibleDuplicate).toBe(true);
    expect(Object.keys(await guestsOf(db))).toHaveLength(2);

    const other = await addGuest(db, 'Sara Tesfaye', t.teamId);
    expect(other.possibleDuplicate).toBe(false);
  });
});

describe('moveGuest', () => {
  it('moves a guest to another team', async () => {
    const db = createMemoryDb();
    const a = await createTeam(db, BLUE, EVENT_ID);
    const b = await createTeam(db, RED, EVENT_ID);
    const g = await addGuest(db, 'Guest One', a.teamId);
    await moveGuest(db, g.guestId, b.teamId);
    expect((await guestsOf(db))[g.guestId].teamId).toBe(b.teamId);
  });

  it('clears the leader flag and the old team leader when the leader moves away', async () => {
    const db = createMemoryDb();
    const a = await createTeam(db, BLUE, EVENT_ID);
    const b = await createTeam(db, RED, EVENT_ID);
    const g = await addGuest(db, 'Leader One', a.teamId);
    await setLeader(db, a.teamId, g.guestId);
    await moveGuest(db, g.guestId, b.teamId);
    const guests = await guestsOf(db);
    expect(guests[g.guestId]).toMatchObject({ teamId: b.teamId, isLeader: false });
    expect((await teamsOf(db))[a.teamId].leaderGuestId ?? null).toBeNull();
    expect((await teamsOf(db))[b.teamId].leaderGuestId ?? null).toBeNull();
  });
});

describe('leaders', () => {
  async function setup() {
    const db = createMemoryDb();
    const t = await createTeam(db, BLUE, EVENT_ID);
    const a = await addGuest(db, 'A A', t.teamId);
    const b = await addGuest(db, 'B B', t.teamId);
    const c = await addGuest(db, 'C C', t.teamId);
    return { db, teamId: t.teamId, a: a.guestId, b: b.guestId, c: c.guestId };
  }

  async function leadersOf(db: ReturnType<typeof createMemoryDb>, teamId: string) {
    const guests = await guestsOf(db);
    return Object.entries(guests)
      .filter(([, g]) => g.teamId === teamId && g.isLeader)
      .map(([id]) => id);
  }

  it('setLeader makes a guest the leader', async () => {
    const { db, teamId, a } = await setup();
    await setLeader(db, teamId, a);
    expect((await teamsOf(db))[teamId].leaderGuestId).toBe(a);
    expect(await leadersOf(db, teamId)).toEqual([a]);
  });

  it('swapLeader keeps exactly one leader and updates leaderGuestId together', async () => {
    const { db, teamId, a, b, c } = await setup();
    await setLeader(db, teamId, a);
    await swapLeader(db, teamId, b);
    expect((await teamsOf(db))[teamId].leaderGuestId).toBe(b);
    expect(await leadersOf(db, teamId)).toEqual([b]);
    await swapLeader(db, teamId, c);
    expect((await teamsOf(db))[teamId].leaderGuestId).toBe(c);
    expect(await leadersOf(db, teamId)).toEqual([c]);
    // Swapping to the current leader changes nothing.
    await swapLeader(db, teamId, c);
    expect(await leadersOf(db, teamId)).toEqual([c]);
  });

  it('swapLeader works on seeded demo teams', async () => {
    const db = createMemoryDb();
    const seed = await seedDemoEvent(db, { teams: 30 });
    const teamId = seed.teamIds[0];
    const guests = await guestsOf(db);
    const members = Object.entries(guests).filter(([, g]) => g.teamId === teamId).map(([id]) => id);
    const newLeader = members[1];
    await swapLeader(db, teamId, newLeader);
    expect((await teamsOf(db))[teamId].leaderGuestId).toBe(newLeader);
    expect(await leadersOf(db, teamId)).toEqual([newLeader]);
  });

  it('refuses to make a guest leader of a team they are not on', async () => {
    const { db, a } = await setup();
    const other = await createTeam(db, RED, EVENT_ID);
    await expect(swapLeader(db, other.teamId, a)).rejects.toThrow();
  });
});
