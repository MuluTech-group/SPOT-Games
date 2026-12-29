import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryDb } from '../db/memoryDb';
import { EVENT_ID } from '../db/event';
import type { Db } from '../db/types';
import { computeTotals, scoreLogPath, undoScore } from './score';
import { defaultSettings } from './seed';
import {
  addGuest,
  awardEarlyArrival,
  awardEarlyArrivalForWaitingTeams,
  closeEarlyArrival,
  createTeam,
  earlyArrivalClosedPath,
  earlyArrivalCloseDone,
  earlyArrivalPath,
  earlyArrivalEntryId,
  formatEarlyArrivalMessage,
  moveGuest,
  parseEarlyArrivalPlace,
  removeGuest,
  restoreGuest,
  retireTeam,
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

describe('early arrival points for the first member (#249)', () => {
  it('places 1, 10, 11, 15, 16 get 5, 5, 3, 3, 1, and only the first member counts', async () => {
    const teamIds: string[] = [];
    for (let i = 1; i <= 16; i++) {
      const { teamId } = await createTeam(db, i % 2 === 0 ? BLUE : RED, EVENT_ID);
      teamIds.push(teamId);
      expect((await addGuest(db, `Team ${i} Guest 1`, teamId, EVENT_ID)).earlyArrival?.place).toBe(i);
      expect((await addGuest(db, `Team ${i} Guest 2`, teamId, EVENT_ID)).earlyArrival).toBeUndefined();
    }
    const log = await getLog();
    expect([1, 10, 11, 15, 16].map((place) => log[earlyArrivalEntryId(teamIds[place - 1])]?.points)).toEqual([5, 5, 3, 3, 1]);
    const e1 = log[earlyArrivalEntryId(teamIds[0])];
    expect(e1.categoryId).toBe('gathering');
    expect(e1.activityId).toBe('early-arrival');
    expect(parseEarlyArrivalPlace(e1.reason)).toBe(1);
    expect(formatEarlyArrivalMessage('Blue-7', { place: 4, points: 5 })).toBe('Early arrival for Blue-7: place 4, +5 points');
  });

  it('reads custom places and points from settings.earlyArrival', async () => {
    await db.update(base + '/settings', {
      earlyArrival: { firstTeams: 1, firstPoints: 10, nextTeams: 1, nextPoints: 6, restPoints: 2 },
    });
    const points: (number | undefined)[] = [];
    for (const [i, color] of [RED, BLUE, GREEN].entries()) {
      const { teamId } = await createTeam(db, color, EVENT_ID);
      points.push((await addGuest(db, 'Guest ' + i, teamId, EVENT_ID)).earlyArrival?.points);
    }
    expect(points).toEqual([10, 6, 2]);
  });

  it('a created team gets nothing, and the place follows the first members, not the creation or the size', async () => {
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const t3 = (await createTeam(db, GREEN, EVENT_ID)).teamId;
    expect(await getLog()).toEqual({});
    // Team 2 starts first and stays at 7, team 1 grows to 12.
    expect((await fillTeam(db, t2, 7, 'Seven')).lastAward?.place).toBe(1);
    expect((await fillTeam(db, t1, 12, 'Twelve')).lastAward?.place).toBe(2);
    expect(Object.keys(await getLog()).sort()).toEqual([earlyArrivalEntryId(t1), earlyArrivalEntryId(t2)].sort());
    await closeEarlyArrival(db, EVENT_ID, 5000);
    expect((await getLog())[earlyArrivalEntryId(t3)]).toBeUndefined();
  });

  it('awards however the first member comes: added, moved or restored', async () => {
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const t3 = (await createTeam(db, GREEN, EVENT_ID)).teamId;
    const mover = await addGuest(db, 'Mover Guest', t1, EVENT_ID);
    expect(mover.earlyArrival?.place).toBe(1);
    expect((await moveGuest(db, mover.guestId, t2, EVENT_ID)).earlyArrival?.place).toBe(2);
    // A guest who was removed before this team had an entry.
    await db.set(base + '/removedGuests/back', { fullName: 'Back Guest', teamId: t3, isLeader: false, checkedInAt: 1, removedAt: 2 });
    expect((await restoreGuest(db, 'back', EVENT_ID)).earlyArrival?.place).toBe(3);
  });

  it('two devices at the same time never give the same place or a double entry', async () => {
    const teamIds: string[] = [];
    for (let i = 0; i < 6; i++) teamIds.push((await createTeam(db, i % 2 === 0 ? RED : BLUE, EVENT_ID)).teamId);
    await Promise.all([
      ...teamIds.map((id, i) => addGuest(db, 'First A ' + i, id, EVENT_ID)),
      ...teamIds.map((id, i) => addGuest(db, 'First B ' + i, id, EVENT_ID)),
    ]);
    const early = Object.entries(await getLog()).filter(([id]) => id.startsWith('early-'));
    expect(early.map(([, e]) => parseEarlyArrivalPlace(e.reason)).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('keeps points and place when the only member leaves and another one comes', async () => {
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const first = await addGuest(db, 'First Guest', t1, EVENT_ID);
    await removeGuest(db, first.guestId, EVENT_ID);
    expect(computeTotals(await getLog())[t1]).toBe(5);
    await addGuest(db, 'Other Team', t2, EVENT_ID);
    expect((await addGuest(db, 'Second Guest', t1, EVENT_ID)).earlyArrival).toBeUndefined();
    const entries = Object.values(await getLog()).filter((e) => e.teamId === t1);
    expect(entries.map((e) => [e.points, parseEarlyArrivalPlace(e.reason)])).toEqual([[5, 1]]);
  });

  it('staff can undo the entry, and it is not given again, also not at the close', async () => {
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const { guestId } = await addGuest(db, 'Undo Guest', t1, EVENT_ID);
    await undoScore(db, earlyArrivalEntryId(t1), { byRole: 'staff', reason: 'Test undo', eventId: EVENT_ID });
    await removeGuest(db, guestId, EVENT_ID);
    expect((await addGuest(db, 'New Member', t1, EVENT_ID)).earlyArrival).toBeUndefined();
    // The next team gets place 2, not place 1 again.
    expect((await addGuest(db, 'Next Guest', t2, EVENT_ID)).earlyArrival?.place).toBe(2);
    expect((await closeEarlyArrival(db, EVENT_ID, 5000)).awardedTeamIds).toEqual([]);
    expect(computeTotals(await getLog())[t1] ?? 0).toBe(0);
  });

  it('a team made by mistake can be retired after its member left, and its place is not given again', async () => {
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const t3 = (await createTeam(db, GREEN, EVENT_ID)).teamId;
    const wrong = await addGuest(db, 'Moved Guest', t1, EVENT_ID);
    expect((await moveGuest(db, wrong.guestId, t2, EVENT_ID)).earlyArrival?.place).toBe(2);
    await retireTeam(db, t1, EVENT_ID);
    // The entry stays as a record of the place, but gives no points.
    expect((await getLog())[earlyArrivalEntryId(t1)]).toMatchObject({ undone: true, reason: 'Early arrival: place 1' });
    expect((await addGuest(db, 'Third Guest', t3, EVENT_ID)).earlyArrival?.place).toBe(3);
  });

  it('does not give the latest place again when that team is retired', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 11; i++) ids.push((await createTeam(db, RED, EVENT_ID)).teamId);
    let last = '';
    for (let i = 0; i < 10; i++) last = (await addGuest(db, 'Test Guest ' + i, ids[i], EVENT_ID)).guestId;
    await removeGuest(db, last, EVENT_ID);
    await retireTeam(db, ids[9], EVENT_ID);
    expect((await addGuest(db, 'Test Guest 11', ids[10], EVENT_ID)).earlyArrival).toMatchObject({ place: 11, points: 3 });
    expect(computeTotals(await getLog())[ids[9]] ?? 0).toBe(0);
  });

  it('practice does not close it, Game 1 does, and a later first member gets nothing', async () => {
    await saveEmojiContent(db, EVENT_ID, SAMPLE_EMOJI);
    const early = (await createTeam(db, RED, EVENT_ID)).teamId;
    const late = (await createTeam(db, GREEN, EVENT_ID)).teamId;
    await addGuest(db, 'Early Guest', early, EVENT_ID);

    expect((await startPractice(db, EVENT_ID, 1000)).ok).toBe(true);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBeNull();
    await db.update(base + '/games/emoji', { status: 'closed', practice: null });
    expect((await startGame(db, EVENT_ID, 2000)).ok).toBe(true);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBe(2000);
    expect((await addGuest(db, 'Late Guest', late, EVENT_ID)).earlyArrival).toBeUndefined();

    // Starting again never adds points.
    await db.update(base + '/games/emoji', { status: 'closed', currentQuestionId: 'q2', opensAt: null });
    expect((await startGame(db, EVENT_ID, 9000)).ok).toBe(true);
    expect(computeTotals(await getLog())).toEqual({ [early]: 5 });
  });

  it('a device that was offline awards the waiting teams in the order of their first members', async () => {
    const t1 = (await createTeam(db, RED, EVENT_ID)).teamId;
    const t2 = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const t3 = (await createTeam(db, GREEN, EVENT_ID)).teamId;
    let offline = true;
    const flakyDb: Db = {
      get: (p) => db.get(p),
      set: (p, v) => db.set(p, v),
      update: (p, v) => db.update(p, v),
      push: (p, v) => db.push(p, v),
      subscribe: (p, l) => db.subscribe(p, l),
      subscribeConnection: (l) => db.subscribeConnection(l),
      now: () => db.now(),
      runTransaction: (p, u) => (offline && p.endsWith('/scoreLog') ? Promise.reject(new Error('offline')) : db.runTransaction(p, u)),
    };
    // The guests are saved although the points could not be.
    const first = await addGuest(flakyDb, 'Offline Guest', t2, EVENT_ID);
    expect(first.earlyArrival).toBeUndefined();
    await db.update(base + '/guests/' + first.guestId, { checkedInAt: 100 });
    await db.set(base + '/guests/late', { fullName: 'Later', teamId: t1, isLeader: false, checkedInAt: 300 });
    await db.set(base + '/guests/early', { fullName: 'Earlier', teamId: t1, isLeader: false, checkedInAt: 200 });

    offline = false;
    const awards = await awardEarlyArrivalForWaitingTeams(flakyDb, EVENT_ID, 4000);
    expect(awards.map((a) => [a.teamId, a.place])).toEqual([[t2, 1], [t1, 2]]);
    expect(await awardEarlyArrivalForWaitingTeams(flakyDb, EVENT_ID, 5000)).toEqual([]);
    expect(await awardEarlyArrival(flakyDb, t1, EVENT_ID, 6000)).toBeNull();
    expect(await awardEarlyArrival(flakyDb, t3, EVENT_ID, 6000)).toBeNull();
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

  /** Writes a guest straight into the database, so no check-in gave the team its place. */
  async function putGuest(teamId: string, fullName: string, checkedInAt: number) {
    await db.set(base + '/guests/' + fullName.replace(/ /g, '-'), { fullName, teamId, isLeader: false, checkedInAt });
  }

  async function setupTeams() {
    await saveEmojiContent(db, EVENT_ID, SAMPLE_EMOJI);
    await openVerse(db, EVENT_ID);
    const placedTeam = (await createTeam(db, RED, EVENT_ID)).teamId;
    const waitingTeam = (await createTeam(db, BLUE, EVENT_ID)).teamId;
    const emptyTeam = (await createTeam(db, GREEN, EVENT_ID)).teamId;
    await addGuest(db, 'Placed Guest', placedTeam, EVENT_ID);
    await putGuest(waitingTeam, 'Direct Guest', 1000);
    return { placedTeam, waitingTeam, emptyTeam };
  }

  it('closedAt write fails: the verse is still locked, the host sees a message, and a later call closes and awards', async () => {
    const { placedTeam, waitingTeam, emptyTeam } = await setupTeams();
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
    expect((await getLog())[earlyArrivalEntryId(waitingTeam)]).toBeUndefined();

    // The host page tries again once the connection is back.
    fail = false;
    const retry = await closeEarlyArrival(flaky, EVENT_ID, 3000);
    expect(retry.awardedTeamIds).toEqual([waitingTeam]);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBe(3000);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(true);
    const log = await getLog();
    expect(log[earlyArrivalEntryId(waitingTeam)]?.points).toBe(5);
    expect(log[earlyArrivalEntryId(placedTeam)]?.points).toBe(5);
    expect(log[earlyArrivalEntryId(emptyTeam)]).toBeUndefined();
  });

  it('score write fails after closedAt: the verse is still locked, and a later call gives the place without late teams', async () => {
    const { placedTeam, waitingTeam, emptyTeam } = await setupTeams();
    let fail = true;
    const flaky = failingDb((kind, p) => fail && kind === 'transaction' && p === scoreLogPath(EVENT_ID));

    const s = await startGame(flaky, EVENT_ID, 2000);
    expect(s.ok).toBe(true);
    expect(s.message).toContain('Early arrival points could not be saved yet');
    expect(await verseStatus()).toBe('locked');
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBe(2000);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(false);
    expect((await getLog())[earlyArrivalEntryId(waitingTeam)]).toBeUndefined();

    // A team with no guests gets its first guest after the close: it must get nothing.
    fail = false;
    await addGuest(db, 'Late Guest', emptyTeam, EVENT_ID);

    const retry = await closeEarlyArrival(flaky, EVENT_ID, 4000);
    expect(retry.awardedTeamIds).toEqual([waitingTeam]);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBe(2000);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(true);
    const log = await getLog();
    expect(log[earlyArrivalEntryId(waitingTeam)]?.points).toBe(5);
    expect(parseEarlyArrivalPlace(log[earlyArrivalEntryId(waitingTeam)]?.reason)).toBe(2);
    expect(log[earlyArrivalEntryId(emptyTeam)]).toBeUndefined();
    expect(log[earlyArrivalEntryId(placedTeam)]?.points).toBe(5);

    // Finished: calling again changes nothing.
    const again = await closeEarlyArrival(db, EVENT_ID, 5000);
    expect(again.alreadyClosed).toBe(true);
    expect(again.awardedTeamIds).toEqual([]);
    expect(await getLog()).toEqual(log);
  });

  it('done flag write fails after the points: a later call sets it and adds nothing', async () => {
    const { waitingTeam } = await setupTeams();
    let fail = true;
    const flaky = failingDb((kind, p) => fail && kind === 'update' && p === earlyArrivalPath(EVENT_ID));
    await expect(closeEarlyArrival(flaky, EVENT_ID, 2000)).rejects.toThrow();
    expect((await getLog())[earlyArrivalEntryId(waitingTeam)]?.points).toBe(5);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(false);
    fail = false;
    await closeEarlyArrival(flaky, EVENT_ID, 3000);
    expect(earlyArrivalCloseDone(await db.get(earlyArrivalPath(EVENT_ID)))).toBe(true);
    expect(computeTotals(await getLog())[waitingTeam]).toBe(5);
  });

  it('two host devices finishing the close at the same time never give points twice', async () => {
    const { waitingTeam, emptyTeam } = await setupTeams();
    const other = (await createTeam(db, RED, EVENT_ID)).teamId;
    await putGuest(other, 'Other Guest', 2000);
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
    expect(awarded).toEqual([waitingTeam, other].sort());
    expect(parseEarlyArrivalPlace((await getLog())[earlyArrivalEntryId(other)]?.reason)).toBe(3);
    const log = await getLog();
    expect(computeTotals(log)[waitingTeam]).toBe(5);
    expect(computeTotals(log)[other]).toBe(5);
    expect(log[earlyArrivalEntryId(emptyTeam)]).toBeUndefined();
    expect(Object.keys(log).filter((id) => id.startsWith('early-'))).toHaveLength(3);
  });

  it('closedAt write keeps failing: a retry after Game 1 started leaves out teams that arrived after the start', async () => {
    await saveEmojiContent(db, EVENT_ID, SAMPLE_EMOJI);
    const startAt = Date.now();
    const team = async (color: TeamColor) => (await createTeam(db, color, EVENT_ID)).teamId;
    const [t1, t2, t3, t4] = [await team(RED), await team(BLUE), await team(GREEN), await team(RED)];
    await addGuest(db, 'Placed Guest', t1, EVENT_ID);
    await putGuest(t2, 'Second Direct', startAt - 1000);
    await putGuest(t3, 'First Direct', startAt - 2000);

    let fail = true;
    const flaky = failingDb((kind, p) => fail && kind === 'transaction' && p === earlyArrivalPath(EVENT_ID));
    expect((await startGame(flaky, EVENT_ID, startAt)).ok).toBe(true);
    expect(await db.get(base + '/games/emoji/gameOneStartedAt')).toBe(startAt);
    expect(await db.get(earlyArrivalClosedPath(EVENT_ID))).toBeNull();

    // A first member after the start gets nothing, also while the close still fails.
    await putGuest(t4, 'Late Guest', startAt + 1000);
    expect(await awardEarlyArrival(db, t4, EVENT_ID)).toBeNull();
    expect(await awardEarlyArrivalForWaitingTeams(db, EVENT_ID)).toEqual([]);

    fail = false;
    await closeEarlyArrival(flaky, EVENT_ID, startAt + 8000);
    const log = await getLog();
    expect([t1, t2, t3].map((id) => parseEarlyArrivalPlace(log[earlyArrivalEntryId(id)]?.reason))).toEqual([1, 3, 2]);
    expect(log[earlyArrivalEntryId(t4)]).toBeUndefined();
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
