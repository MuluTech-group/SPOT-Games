import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryDb } from '../db/memoryDb';
import { EVENT_ID } from '../db/event';
import type { Db } from '../db/types';
import { computeTotals, scoreLogPath, undoScore } from './score';
import { defaultSettings } from './seed';
import {
  addGuest,
  awardEarlyArrivalForFullTeams,
  awardEarlyArrivalIfFull,
  closeEarlyArrival,
  createTeam,
  earlyArrivalClosedPath,
  earlyArrivalCloseDone,
  earlyArrivalPath,
  EARLY_ARRIVAL_NOT_FULL_REASON,
  earlyArrivalEntryId,
  formatTeamFullMessage,
  moveGuest,
  parseEarlyArrivalPlace,
  removeGuest,
  restoreGuest,
} from './teams';
import type { ScoreEntry, TeamColor } from './types';
import { saveEmojiContent, startGame, startPractice } from '../../features/emoji-host/emojiGame';
import { openVerse } from '../../features/verse-panel/verseData';

const RED: TeamColor = { id: 'red', name: 'Red', hex: '#b91c1c' };
const BLUE: TeamColor = { id: 'blue', name: 'Blue', hex: '#1d4ed8' };
const GREEN: TeamColor = { id: 'green', name: 'Green', hex: '#15803d' };

const base = 'events/' + EVENT_ID;

const SAMPLE_EMOJI = [
  {
    id: 'q1',
    emojis: '🌊🚢🕊️',
    options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' },
    answer: 'A' as const,
    reference: 'Fake 1:1',
    level: 'easy' as const,
    selected: true,
  },
  {
    id: 'q2',
    emojis: '🦁🔥🙏',
    options: { A: 'Fake E', B: 'Fake F', C: 'Fake G', D: 'Fake H' },
    answer: 'B' as const,
    reference: 'Fake 2:2',
    level: 'easy' as const,
    selected: true,
  },
];

let db: MemoryDb;

async function getLog(): Promise<Record<string, ScoreEntry>> {
  return (await db.get<Record<string, ScoreEntry>>(scoreLogPath(EVENT_ID))) ?? {};
}

async function fillTeam(targetDb: Db, teamId: string, count: number, prefix: string) {
  const ids: string[] = [];
  let lastAward = null;
  for (let i = 1; i <= count; i++) {
    const res = await addGuest(targetDb, `${prefix} Guest ${i}`, teamId, EVENT_ID);
    ids.push(res.guestId);
    if (res.earlyArrival) lastAward = res.earlyArrival;
  }
  return { ids, lastAward };
}

beforeEach(async () => {
  db = new MemoryDb();
  await db.set(base + '/settings', { ...defaultSettings(), teamSize: 10 });
});

describe('early arrival points (T56)', () => {
  it('places 1, 10, 11, 15, 16 get 5, 5, 3, 3, 1 using team size from settings', async () => {
    await db.update(base + '/settings', { teamSize: 2 });
    const teamIds: string[] = [];
    for (let i = 1; i <= 16; i++) {
      const { teamId } = await createTeam(db, i % 2 === 0 ? BLUE : RED, EVENT_ID);
      teamIds.push(teamId);
      const { lastAward } = await fillTeam(db, teamId, 2, 'Team' + i);
      expect(lastAward).not.toBeNull();
      expect(lastAward?.place).toBe(i);
    }

    const log = await getLog();
    const pointsAt = (place: number) => log[earlyArrivalEntryId(teamIds[place - 1])]?.points;
    expect(pointsAt(1)).toBe(5);
    expect(pointsAt(10)).toBe(5);
    expect(pointsAt(11)).toBe(3);
    expect(pointsAt(15)).toBe(3);
    expect(pointsAt(16)).toBe(1);

    // Every entry uses the fixed id early-{teamId} and gathering / early-arrival
    const e1 = log[earlyArrivalEntryId(teamIds[0])];
    expect(e1.categoryId).toBe('gathering');
    expect(e1.activityId).toBe('early-arrival');
    expect(parseEarlyArrivalPlace(e1.reason)).toBe(1);
    expect(formatTeamFullMessage('Team 7 Blue', { place: 4, points: 5 })).toBe(
      'Team 7 Blue is full: place 4, +5 points',
    );
  });

  it('reads custom places and points from settings.earlyArrival', async () => {
    await db.update(base + '/settings', {
      teamSize: 2,
      earlyArrival: { firstTeams: 1, firstPoints: 10, nextTeams: 1, nextPoints: 6, restPoints: 2 },
    });
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const t3 = (await createTeam(db, GREEN, EVENT_ID)).teamId;

    expect((await fillTeam(db, t1, 2, 'A')).lastAward?.points).toBe(10);
    expect((await fillTeam(db, t2, 2, 'B')).lastAward?.points).toBe(6);
    expect((await fillTeam(db, t3, 2, 'C')).lastAward?.points).toBe(2);
  });

  it('awards points however the team fills up: addGuest, moveGuest, and restoreGuest', async () => {
    await db.update(base + '/settings', { teamSize: 3 });
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const t3 = (await createTeam(db, GREEN, EVENT_ID)).teamId;

    // 1. Fill t1 via addGuest
    const r1 = await fillTeam(db, t1, 3, 'Add');
    expect(r1.lastAward?.place).toBe(1);
    expect(r1.lastAward?.points).toBe(5);

    // 2. Fill t2 via moveGuest (t2 has 2 guests, move 1 from t3)
    await fillTeam(db, t2, 2, 'MoveDest');
    const mover = await addGuest(db, 'Mover Guest', t3, EVENT_ID);
    const moved = await moveGuest(db, mover.guestId, t2, EVENT_ID);
    expect(moved.earlyArrival?.place).toBe(2);
    expect(moved.earlyArrival?.points).toBe(5);

    // 3. Fill t3 via restoreGuest (add 3rd guest, remove before full? Start with 2, remove 1, add 2 more -> 3?
    // Easier: put 2 guests on t3, remove 1 (now 1), add 1 (now 2), restore removed (now 3 -> full!))
    const gA = await addGuest(db, 'Restore A', t3, EVENT_ID);
    await addGuest(db, 'Restore B', t3, EVENT_ID);
    await removeGuest(db, gA.guestId, EVENT_ID);
    await addGuest(db, 'Restore C', t3, EVENT_ID);
    const restored = await restoreGuest(db, gA.guestId, EVENT_ID);
    expect(restored.restored).toBe(true);
    expect(restored.earlyArrival?.place).toBe(3);
    expect(restored.earlyArrival?.points).toBe(5);

    const log = await getLog();
    expect(Object.keys(log).sort()).toEqual(
      [earlyArrivalEntryId(t1), earlyArrivalEntryId(t2), earlyArrivalEntryId(t3)].sort(),
    );
  });

  it('two devices at the same time never give the same place or a double entry', async () => {
    await db.update(base + '/settings', { teamSize: 2 });
    const teamIds: string[] = [];
    for (let i = 0; i < 6; i++) {
      const { teamId } = await createTeam(db, i % 2 === 0 ? RED : BLUE, EVENT_ID);
      await addGuest(db, 'First ' + i, teamId, EVENT_ID);
      teamIds.push(teamId);
    }

    // Two concurrent devices fill all 6 teams at the same time (and race on the same team too)
    await Promise.all([
      ...teamIds.map((id, i) => addGuest(db, 'Second A ' + i, id, EVENT_ID)),
      ...teamIds.map((id, i) => addGuest(db, 'Second B ' + i, id, EVENT_ID)),
    ]);

    const log = await getLog();
    const earlyEntries = Object.entries(log).filter(([id]) => id.startsWith('early-'));
    expect(earlyEntries).toHaveLength(6);

    const places = earlyEntries.map(([, e]) => parseEarlyArrivalPlace(e.reason)).sort((a, b) => (a ?? 0) - (b ?? 0));
    expect(places).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('full, then a guest leaves, then full again: keeps points and still one entry', async () => {
    await db.update(base + '/settings', { teamSize: 2 });
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;

    const { ids, lastAward } = await fillTeam(db, t1, 2, 'Keep');
    expect(lastAward?.place).toBe(1);

    // Guest leaves (remove) and another moves away -> team keeps its points
    await removeGuest(db, ids[0], EVENT_ID);
    expect(computeTotals(await getLog())[t1]).toBe(5);
    await moveGuest(db, ids[1], t2, EVENT_ID);
    expect(computeTotals(await getLog())[t1]).toBe(5);

    // Team fills up again -> no second entry, place unchanged
    const again = await fillTeam(db, t1, 2, 'Refill');
    expect(again.lastAward).toBeNull();

    const log = await getLog();
    const t1Entries = Object.values(log).filter((e) => e.teamId === t1);
    expect(t1Entries).toHaveLength(1);
    expect(t1Entries[0].points).toBe(5);
    expect(parseEarlyArrivalPlace(t1Entries[0].reason)).toBe(1);
  });

  it('staff can undo the entry and an undone entry is not given again (even on refill or close)', async () => {
    await db.update(base + '/settings', { teamSize: 2 });
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;

    const { ids } = await fillTeam(db, t1, 2, 'Undo');
    const entryId = earlyArrivalEntryId(t1);
    await undoScore(db, entryId, { byRole: 'staff', reason: 'Test undo', eventId: EVENT_ID });
    expect(computeTotals(await getLog())[t1] ?? 0).toBe(0);

    // Remove and re-add to reach teamSize again -> NOT given again
    await removeGuest(db, ids[0], EVENT_ID);
    const readded = await addGuest(db, 'New Member', t1, EVENT_ID);
    expect(readded.earlyArrival).toBeUndefined();
    expect(computeTotals(await getLog())[t1] ?? 0).toBe(0);

    // Next team filling up gets place 2 (not duplicate place 1)
    const r2 = await fillTeam(db, t2, 2, 'Next');
    expect(r2.lastAward?.place).toBe(2);

    // Closing early arrival does NOT re-award the undone team
    const closed = await closeEarlyArrival(db, EVENT_ID, 5000);
    expect(closed.awardedTeamIds).toEqual([]);
    expect(computeTotals(await getLog())[t1] ?? 0).toBe(0);
  });

  it('starting Game 1 twice, or starting practice, never adds points twice or too early', async () => {
    await db.update(base + '/settings', { teamSize: 3 });
    await saveEmojiContent(db, EVENT_ID, SAMPLE_EMOJI);

    const fullTeam = (await createTeam(db, RED, EVENT_ID)).teamId;
    const partialTeam = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const emptyTeam = (await createTeam(db, GREEN, EVENT_ID)).teamId;

    await fillTeam(db, fullTeam, 3, 'Full');
    await fillTeam(db, partialTeam, 2, 'Partial');

    // Practice must NOT close early arrival or award points to partialTeam
    const prac = await startPractice(db, EVENT_ID, 1000);
    expect(prac.ok).toBe(true);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBeNull();
    expect((await getLog())[earlyArrivalEntryId(partialTeam)]).toBeUndefined();

    // Starting Game 1 for real closes early arrival and gives 1 point to partialTeam (not emptyTeam)
    // First finish practice cleanly by calling startGame after practice is revealed? Or close practice directly:
    await db.update(base + '/games/emoji', { status: 'closed', practice: null });
    const s1 = await startGame(db, EVENT_ID, 2000);
    expect(s1.ok).toBe(true);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBe(2000);

    const logAfterStart = await getLog();
    expect(logAfterStart[earlyArrivalEntryId(fullTeam)]?.points).toBe(5);
    expect(logAfterStart[earlyArrivalEntryId(partialTeam)]?.points).toBe(1);
    expect(logAfterStart[earlyArrivalEntryId(emptyTeam)]).toBeUndefined();

    // After Game 1 started, even if emptyTeam fills up, no more early arrival points are given
    const lateFill = await fillTeam(db, emptyTeam, 3, 'Late');
    expect(lateFill.lastAward).toBeNull();
    expect((await getLog())[earlyArrivalEntryId(emptyTeam)]).toBeUndefined();

    // Starting Game 1 a second time never adds points twice (and doesn't award emptyTeam now that it has guests)
    await db.update(base + '/games/emoji', { status: 'closed', currentQuestionId: 'q2', opensAt: null });
    const s2 = await startGame(db, EVENT_ID, 9000);
    expect(s2.ok).toBe(true);
    const logAfterSecond = await getLog();
    expect(logAfterSecond[earlyArrivalEntryId(partialTeam)]?.points).toBe(1);
    expect(logAfterSecond[earlyArrivalEntryId(emptyTeam)]).toBeUndefined();
    expect(computeTotals(logAfterSecond)[partialTeam]).toBe(1);
    expect(computeTotals(logAfterSecond)[fullTeam]).toBe(5);
  });

  it('works for a device that was offline and comes back', async () => {
    await db.update(base + '/settings', { teamSize: 2 });
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;

    // Simulate a device whose transaction fails while offline, while local guest writes still succeed
    let offline = true;
    const flakyDb: Db = {
      get: (p) => db.get(p),
      set: (p, v) => db.set(p, v),
      update: (p, v) => db.update(p, v),
      push: (p, v) => db.push(p, v),
      subscribe: (p, l) => db.subscribe(p, l),
      subscribeConnection: (l) => db.subscribeConnection(l),
      now: () => db.now(),
      runTransaction: (p, u) =>
        offline ? Promise.reject(new Error('offline')) : db.runTransaction(p, u),
    };

    await addGuest(flakyDb, 'Offline Guest 1', t1, EVENT_ID);
    const res2 = await addGuest(flakyDb, 'Offline Guest 2', t1, EVENT_ID);
    // Guest was saved even though transaction couldn't run while offline
    expect(res2.guestId).toBeTruthy();
    expect(res2.earlyArrival).toBeUndefined();
    expect((await getLog())[earlyArrivalEntryId(t1)]).toBeUndefined();

    // Device comes back online -> reconnect sync awards the team cleanly
    offline = false;
    const awards = await awardEarlyArrivalForFullTeams(flakyDb, EVENT_ID, 4000);
    expect(awards).toHaveLength(1);
    expect(awards[0].teamId).toBe(t1);
    expect(awards[0].place).toBe(1);
    expect(awards[0].points).toBe(5);

    // Calling again after reconnect does not double-award
    expect(await awardEarlyArrivalForFullTeams(flakyDb, EVENT_ID, 5000)).toEqual([]);
    expect(await awardEarlyArrivalIfFull(flakyDb, t1, EVENT_ID, 6000)).toBeNull();
    expect(computeTotals(await getLog())[t1]).toBe(5);
  });
});

describe('early arrival close survives a failed write (T56 review)', () => {
  /** Wraps the in-memory database so that chosen writes fail once, like a dropped connection. */
  function failingDb(fail: (kind: 'transaction' | 'update', path: string) => boolean): Db {
    return {
      get: (p) => db.get(p),
      set: (p, v) => db.set(p, v),
      update: (p, v) => (fail('update', p) ? Promise.reject(new Error('write failed')) : db.update(p, v)),
      push: (p, v) => db.push(p, v),
      subscribe: (p, l) => db.subscribe(p, l),
      subscribeConnection: (l) => db.subscribeConnection(l),
      now: () => db.now(),
      runTransaction: (p, u) => (fail('transaction', p) ? Promise.reject(new Error('write failed')) : db.runTransaction(p, u)),
    };
  }

  async function verseStatus(): Promise<unknown> {
    return db.get(base + '/games/verse/status');
  }

  async function setupTeams() {
    await db.update(base + '/settings', { teamSize: 3 });
    await saveEmojiContent(db, EVENT_ID, SAMPLE_EMOJI);
    await openVerse(db, EVENT_ID);
    const fullTeam = (await createTeam(db, RED, EVENT_ID)).teamId;
    const partialTeam = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const emptyTeam = (await createTeam(db, GREEN, EVENT_ID)).teamId;
    await fillTeam(db, fullTeam, 3, 'Full');
    await fillTeam(db, partialTeam, 2, 'Partial');
    return { fullTeam, partialTeam, emptyTeam };
  }

  it('closedAt write fails: the verse is still locked, the host sees a message, and a later call closes and awards', async () => {
    const { fullTeam, partialTeam, emptyTeam } = await setupTeams();
    let fail = true;
    const flaky = failingDb((kind, p) => fail && kind === 'transaction' && p === earlyArrivalPath(EVENT_ID));

    // Guests checked in before Game 1 started (addGuest stamps the real clock).
    const guestsBefore = (await db.get<Record<string, { checkedInAt: number }>>(base + '/guests')) ?? {};
    for (const id of Object.keys(guestsBefore)) await db.update(base + '/guests/' + id, { checkedInAt: 1000 });
    const s = await startGame(flaky, EVENT_ID, 2000);
    expect(s.ok).toBe(true);
    expect(s.message).toContain('Early arrival points could not be saved yet');
    expect(await verseStatus()).toBe('locked');
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBeNull();
    expect((await getLog())[earlyArrivalEntryId(partialTeam)]).toBeUndefined();

    // The host page tries again once the connection is back.
    fail = false;
    const retry = await closeEarlyArrival(flaky, EVENT_ID, 3000);
    expect(retry.awardedTeamIds).toEqual([partialTeam]);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBe(3000);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(true);
    const log = await getLog();
    expect(log[earlyArrivalEntryId(partialTeam)]?.points).toBe(1);
    expect(log[earlyArrivalEntryId(fullTeam)]?.points).toBe(5);
    expect(log[earlyArrivalEntryId(emptyTeam)]).toBeUndefined();
  });

  it('score write fails after closedAt: the verse is still locked, and a later call gives the 1 point without late teams', async () => {
    const { fullTeam, partialTeam, emptyTeam } = await setupTeams();
    let fail = true;
    const flaky = failingDb((kind, p) => fail && kind === 'transaction' && p === scoreLogPath(EVENT_ID));

    const s = await startGame(flaky, EVENT_ID, 2000);
    expect(s.ok).toBe(true);
    expect(s.message).toContain('Early arrival points could not be saved yet');
    expect(await verseStatus()).toBe('locked');
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBe(2000);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(false);
    expect((await getLog())[earlyArrivalEntryId(partialTeam)]).toBeUndefined();

    // A team with no guests gets its first guest after the close: it must get nothing.
    fail = false;
    await addGuest(db, 'Late Guest', emptyTeam, EVENT_ID);

    const retry = await closeEarlyArrival(flaky, EVENT_ID, 4000);
    expect(retry.awardedTeamIds).toEqual([partialTeam]);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBe(2000);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(true);
    const log = await getLog();
    expect(log[earlyArrivalEntryId(partialTeam)]?.points).toBe(1);
    expect(log[earlyArrivalEntryId(partialTeam)]?.reason).toBe(EARLY_ARRIVAL_NOT_FULL_REASON);
    expect(log[earlyArrivalEntryId(emptyTeam)]).toBeUndefined();
    expect(log[earlyArrivalEntryId(fullTeam)]?.points).toBe(5);

    // Finished: calling again changes nothing.
    const again = await closeEarlyArrival(db, EVENT_ID, 5000);
    expect(again.alreadyClosed).toBe(true);
    expect(again.awardedTeamIds).toEqual([]);
    expect(await getLog()).toEqual(log);
  });

  it('done flag write fails after the points: a later call sets it and adds nothing', async () => {
    const { partialTeam } = await setupTeams();
    let fail = true;
    const flaky = failingDb((kind, p) => fail && kind === 'update' && p === earlyArrivalPath(EVENT_ID));
    await expect(closeEarlyArrival(flaky, EVENT_ID, 2000)).rejects.toThrow();
    expect((await getLog())[earlyArrivalEntryId(partialTeam)]?.points).toBe(1);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(false);
    fail = false;
    await closeEarlyArrival(flaky, EVENT_ID, 3000);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(true);
    expect(computeTotals(await getLog())[partialTeam]).toBe(1);
  });

  it('two host devices finishing the close at the same time never give points twice', async () => {
    const { partialTeam, emptyTeam } = await setupTeams();
    const other = (await createTeam(db, RED, EVENT_ID)).teamId;
    await fillTeam(db, other, 1, 'Other');
    let fail = true;
    const flaky = failingDb((kind, p) => fail && kind === 'transaction' && p === scoreLogPath(EVENT_ID));
    await expect(closeEarlyArrival(flaky, EVENT_ID, 2000)).rejects.toThrow();
    fail = false;

    const results = await Promise.all([
      closeEarlyArrival(db, EVENT_ID, 3000),
      closeEarlyArrival(db, EVENT_ID, 3001),
      closeEarlyArrival(db, EVENT_ID, 3002),
    ]);
    const awarded = results.flatMap((r) => r.awardedTeamIds).sort();
    expect(awarded).toEqual([partialTeam, other].sort());
    const log = await getLog();
    expect(computeTotals(log)[partialTeam]).toBe(1);
    expect(computeTotals(log)[other]).toBe(1);
    expect(log[earlyArrivalEntryId(emptyTeam)]).toBeUndefined();
    expect(Object.keys(log).filter((id) => id.startsWith('early-'))).toHaveLength(3);
  });

  it('a full team with no entry when Game 1 starts gets its place points, not the 1 point for teams that are not full', async () => {
    await db.update(base + '/settings', { teamSize: 3 });
    const placed = (await createTeam(db, RED, EVENT_ID)).teamId;
    const missed = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const partialTeam = (await createTeam(db, GREEN, EVENT_ID)).teamId;
    await fillTeam(db, placed, 3, 'Placed');
    // Guests written straight into the database, so no check-in awarded the place.
    for (let i = 1; i <= 3; i++) {
      await db.set(base + '/guests/direct-' + i, { fullName: 'Direct Guest ' + i, teamId: missed, isLeader: false, checkedInAt: 1000 });
    }
    await fillTeam(db, partialTeam, 1, 'Partial');
    expect((await getLog())[earlyArrivalEntryId(missed)]).toBeUndefined();

    await closeEarlyArrival(db, EVENT_ID, 2000);
    const log = await getLog();
    expect(log[earlyArrivalEntryId(placed)]?.points).toBe(5);
    expect(parseEarlyArrivalPlace(log[earlyArrivalEntryId(missed)]?.reason)).toBe(2);
    expect(log[earlyArrivalEntryId(missed)]?.points).toBe(5);
    expect(log[earlyArrivalEntryId(partialTeam)]?.points).toBe(1);
  });

  it('closedAt write keeps failing: a retry after Game 1 started leaves out teams that arrived after the start', async () => {
    await db.update(base + '/settings', { teamSize: 3 });
    await saveEmojiContent(db, EVENT_ID, SAMPLE_EMOJI);
    const t0 = Date.now() - 60_000;
    const team = async (color: TeamColor) => (await createTeam(db, color, EVENT_ID)).teamId;
    const putGuests = async (teamId: string, count: number, at: number, prefix: string) => {
      for (let i = 1; i <= count; i++) {
        await db.set(base + '/guests/' + prefix + '-' + i, { fullName: prefix + ' Guest ' + i, teamId, isLeader: false, checkedInAt: at });
      }
    };
    const t1 = await team(RED);
    const t2 = await team(BLUE);
    const t3 = await team(GREEN);
    await fillTeam(db, t1, 3, 'Placed'); // place 1 through check-in
    await putGuests(t2, 3, t0, 'Direct'); // full, written straight into the database
    await putGuests(t3, 1, t0, 'Partial');
    const t5 = await team(RED);
    const t6 = await team(BLUE);

    let fail = true;
    const flaky = failingDb((kind, p) => fail && kind === 'transaction' && p === earlyArrivalPath(EVENT_ID));
    const startAt = Date.now();
    const s = await startGame(flaky, EVENT_ID, startAt);
    expect(s.ok).toBe(true);
    expect(await db.get(base + '/games/emoji/gameOneStartedAt')).toBe(startAt);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBeNull();

    // After Game 1 started, while the close still fails: a first guest, and a team that fills up.
    await putGuests(t5, 1, startAt + 1000, 'Late');
    await putGuests(t6, 3, startAt + 1000, 'LateFull');
    // Neither gets points while the close is still open.
    expect(await awardEarlyArrivalIfFull(db, t6, EVENT_ID)).toBeNull();
    expect(await awardEarlyArrivalForFullTeams(db, EVENT_ID)).toEqual([]);

    fail = false;
    await closeEarlyArrival(flaky, EVENT_ID, startAt + 8000);
    const log = await getLog();
    expect(parseEarlyArrivalPlace(log[earlyArrivalEntryId(t1)]?.reason)).toBe(1);
    expect(parseEarlyArrivalPlace(log[earlyArrivalEntryId(t2)]?.reason)).toBe(2);
    expect(log[earlyArrivalEntryId(t2)]?.points).toBe(5);
    expect(log[earlyArrivalEntryId(t3)]?.points).toBe(1);
    expect(log[earlyArrivalEntryId(t5)]).toBeUndefined();
    expect(log[earlyArrivalEntryId(t6)]).toBeUndefined();
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(true);
  });

  it('starting a later question does not change the saved Game 1 start time', async () => {
    await saveEmojiContent(db, EVENT_ID, SAMPLE_EMOJI);
    await startGame(db, EVENT_ID, 2000);
    expect(await db.get(base + '/games/emoji/gameOneStartedAt')).toBe(2000);
    await db.update(base + '/games/emoji', { status: 'closed', currentQuestionId: 'q2', opensAt: null });
    await startGame(db, EVENT_ID, 9000);
    expect(await db.get(base + '/games/emoji/gameOneStartedAt')).toBe(2000);
  });
});
