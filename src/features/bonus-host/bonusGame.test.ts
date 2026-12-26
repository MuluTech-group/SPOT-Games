import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { eventPath } from '../../lib/db/event';
import { openTies } from '../../lib/domain/bonusRound';
import {
  bonusContentPath,
  bonusGamePath,
  bonusPhase,
  bonusRoundPath,
  bonusTeamAnswersPath,
  isRankSecret,
  readBonusState,
} from './bonusData';
import {
  callNewTie,
  endBonusPractice,
  finishBonusRound,
  openBonusRound,
  runBonusAgain,
  sendBonusAnswer,
  skipBonusRound,
  startBonusPractice,
  startBonusRound,
  stopBonusRound,
  syncBonusOffer,
  teamTotals,
  undoSkip,
} from './bonusGame';
import { startBonusRunner } from './bonusRunner';
import { entry, seedTie } from './bonusTestKit';

const EVENT = 'bonus-test';
const T0 = 1_800_000_000_000;
let db: MemoryDb;

const state = async () => readBonusState(await db.get(bonusGamePath(EVENT)));
const setScore = (key: string, teamId: string, points: number) => db.set(eventPath('scoreLog/' + key, EVENT), entry(teamId, points));

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  db = createMemoryDb();
});
afterEach(() => vi.useRealTimers());

/** Sends answers 1, 2, 3, ... for a team, one second apart. The key is A, B, C, D, A, ... */
async function play(teamId: string, choices: string) {
  const s = await state();
  for (const [n, choice] of [...choices].entries()) {
    const at = s.opensAt! + 1000 * (n + 1);
    await db.set(bonusTeamAnswersPath(EVENT, s.roundId!, teamId) + '/' + n, { choice, at });
  }
}
async function start() {
  await syncBonusOffer(db, EVENT);
  expect((await startBonusRound(db, EVENT)).ok).toBe(true);
}
const finish = async () => {
  const s = await state();
  return finishBonusRound(db, EVENT, s.endsAt! + 5000);
};

describe('calling the tied teams', () => {
  it('calls them when Family Feud ended, not before', async () => {
    await seedTie(db, EVENT, [9, 9, 5], false);
    await syncBonusOffer(db, EVENT);
    expect((await state()).status).toBe('closed');
    await db.set(eventPath('games/family-feud/endedAt', EVENT), T0);
    await syncBonusOffer(db, EVENT);
    expect(await state()).toMatchObject({ status: 'offered', teamIds: ['team-1', 'team-2'], onScreen: false });
  });

  it('writes nothing for an event without a tie', async () => {
    await seedTie(db, EVENT, [9, 8, 5, 0, 0]);
    await syncBonusOffer(db, EVENT);
    expect(await db.get(bonusGamePath(EVENT))).toBeNull();
  });

  it('follows corrected scores, and never names the place to phones', async () => {
    await seedTie(db, EVENT, [9, 9, 5]);
    await syncBonusOffer(db, EVENT);
    const { roundId } = await state();
    await setScore('s3', 'team-3', 9);
    await syncBonusOffer(db, EVENT);
    expect(await state()).toMatchObject({ status: 'offered', roundId, teamIds: ['team-1', 'team-2', 'team-3'] });
    expect(JSON.stringify(await db.get(bonusGamePath(EVENT)))).not.toMatch(/place|total/);
    await setScore('s1', 'team-1', 11);
    await setScore('s2', 'team-2', 10);
    await syncBonusOffer(db, EVENT);
    expect((await state()).status).toBe('closed');
    expect((await startBonusRound(db, EVENT)).ok).toBe(false);
  });

  it('the tie is gone at the moment of Start: no round', async () => {
    await seedTie(db, EVENT, [9, 9, 5]);
    await syncBonusOffer(db, EVENT);
    await setScore('s1', 'team-1', 10);
    const r = await startBonusRound(db, EVENT);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('no team is tied');
    expect((await state()).status).toBe('closed');
  });

  it('skip shares the place, and undo calls the teams again until the winners are prepared', async () => {
    await seedTie(db, EVENT, [9, 9, 5]);
    await syncBonusOffer(db, EVENT);
    expect((await skipBonusRound(db, EVENT)).ok).toBe(true);
    await syncBonusOffer(db, EVENT);
    expect((await state()).status).toBe('skipped');
    expect((await undoSkip(db, EVENT)).ok).toBe(true);
    expect((await state()).status).toBe('offered');
    vi.advanceTimersByTime(3000);
    await skipBonusRound(db, EVENT);
    await db.set(eventPath('games/winners', EVENT), { step: 'prepared' });
    expect((await undoSkip(db, EVENT)).ok).toBe(false);
  });

  it('a second tap on a step is refused', async () => {
    await seedTie(db, EVENT, [9, 9]);
    await syncBonusOffer(db, EVENT);
    const step = { phase: 'offered' as const, roundId: (await state()).roundId };
    const [a, b] = await Promise.all([startBonusRound(db, EVENT, T0, step), startBonusRound(db, EVENT, T0, step)]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect((await openBonusRound(db, EVENT)).ok).toBe(false);
  });

  it('does not start without questions', async () => {
    await seedTie(db, EVENT, [9, 9]);
    await db.set(bonusContentPath(EVENT), null);
    await syncBonusOffer(db, EVENT);
    expect((await startBonusRound(db, EVENT)).message).toContain('No bonus questions');
  });
});

describe('isRankSecret', () => {
  it('hides the rank on phones from the call until 1st place is revealed', () => {
    expect(isRankSecret('offered', null, null)).toBe(true);
    expect(isRankSecret('running', null, 'idle')).toBe(true);
    expect(isRankSecret('done', null, 'second')).toBe(true);
    expect(isRankSecret('done', null, 'first')).toBe(false);
    expect(isRankSecret('running', true, null)).toBe(false);
    expect(isRankSecret('skipped', null, null)).toBe(false);
    expect(isRankSecret(null, null, null)).toBe(false);
  });
});

describe('a round', () => {
  it('puts no answer and no place in the part phones read', async () => {
    await seedTie(db, EVENT, [9, 9, 5]);
    await start();
    const raw = (await db.get<Record<string, unknown>>(bonusGamePath(EVENT)))!;
    expect((raw.questions as object[]).length).toBe(20);
    expect(Object.keys((raw.questions as object[])[0]).sort()).toEqual(['choices', 'question']);
    expect(JSON.stringify(raw)).not.toMatch(/answer|place|"key"|total/);
    expect(await db.get(bonusRoundPath(EVENT, raw.roundId as string))).toMatchObject({ groups: [{ place: 1, total: 9 }] });
  });

  it('countdown, 60 seconds and the end follow from the clock', async () => {
    await seedTie(db, EVENT, [9, 9]);
    await start();
    const s = await state();
    expect([bonusPhase(s, T0 + 4999), bonusPhase(s, T0 + 5000), bonusPhase(s, T0 + 64999), bonusPhase(s, T0 + 65000)]).toEqual([
      'countdown',
      'open',
      'open',
      'locked',
    ]);
    expect((await finishBonusRound(db, EVENT, s.endsAt! + 4000)).ok).toBe(false);
  });

  it('orders the teams, and leaves the score log and the totals as they were', async () => {
    await seedTie(db, EVENT, [9, 9, 5, 5, 5]);
    const log = await db.get(eventPath('scoreLog', EVENT));
    await start();
    await play('team-1', 'AD');
    await play('team-2', 'ABCD');
    await play('team-3', 'DDD');
    await play('team-4', 'A');
    expect((await finish()).ok).toBe(true);
    const s = await state();
    expect(s.scores['team-3'].score).toBe(-3);
    expect(Object.fromEntries(Object.entries(s.order).map(([id, o]) => [id, o.pos]))).toEqual({
      'team-2': 1,
      'team-1': 2,
      'team-4': 1,
      'team-5': 2,
      'team-3': 3,
    });
    expect(await db.get(eventPath('scoreLog', EVENT))).toEqual(log);
    // Finishing again changes nothing.
    expect((await finish()).ok).toBe(false);
    expect(await state()).toEqual(s);
  });

  it('an answer tapped at 58 s that arrives at 63 s counts, one tapped after 0:00 does not', async () => {
    await seedTie(db, EVENT, [9, 9]);
    await start();
    const s = await state();
    const round = { roundId: s.roundId!, endsAt: s.endsAt! };
    vi.setSystemTime(s.opensAt! + 63_000);
    expect(await sendBonusAnswer(db, EVENT, round, 'team-1', 0, { choice: 'A', at: s.opensAt! + 58_000 })).toBe('saved');
    expect(await sendBonusAnswer(db, EVENT, round, 'team-1', 1, { choice: 'B', at: s.opensAt! + 60_001 })).toBe('late');
    // The first answer stays.
    expect(await sendBonusAnswer(db, EVENT, round, 'team-1', 0, { choice: 'C', at: s.opensAt! + 58_500 })).toBe('exists');
    vi.setSystemTime(s.opensAt! + 65_001);
    expect(await sendBonusAnswer(db, EVENT, round, 'team-1', 2, { choice: 'C', at: s.opensAt! + 58_000 })).toBe('late');
    await finish();
    expect((await state()).scores['team-1']).toMatchObject({ right: 1, wrong: 0, score: 3 });
  });

  it('a change on the question board does not touch the round that runs', async () => {
    await seedTie(db, EVENT, [9, 9]);
    await start();
    await db.set(bonusContentPath(EVENT), null);
    await play('team-1', 'AB');
    await finish();
    expect((await state()).scores['team-1'].right).toBe(2);
  });

  it('stop saves nothing, run again starts from zero, and a new tie is called later', async () => {
    await seedTie(db, EVENT, [9, 9, 5]);
    await start();
    expect((await stopBonusRound(db, EVENT)).ok).toBe(true);
    expect(await state()).toMatchObject({ status: 'offered', order: {} });
    vi.advanceTimersByTime(3000);
    await start();
    await play('team-1', 'A');
    await finish();
    const first = (await state()).roundId;
    expect((await runBonusAgain(db, EVENT)).ok).toBe(true);
    expect(await state()).toMatchObject({ status: 'offered', order: {}, scores: {} });
    vi.advanceTimersByTime(3000);
    await start();
    expect((await state()).roundId).not.toBe(first);
    await play('team-2', 'A');
    await finish();
    expect((await state()).order['team-2'].pos).toBe(1);
    // Another team gets tied for place 3 afterwards: only the new tie is called.
    await db.set(eventPath('teams/team-4', EVENT), { name: 'Red-4', color: 'red', code: 'FAKE4', teamNumber: 4 });
    await setScore('s4', 'team-4', 5);
    expect((await callNewTie(db, EVENT)).ok).toBe(true);
    const s = await state();
    expect(s.teamIds).toEqual(['team-3', 'team-4']);
    expect(s.order['team-2'].pos).toBe(1);
  });

  it('practice changes nothing: the offer, the order and the points come back', async () => {
    await seedTie(db, EVENT, [9, 9, 5]);
    await syncBonusOffer(db, EVENT);
    const before = await state();
    const log = await db.get(eventPath('scoreLog', EVENT));
    expect((await startBonusPractice(db, EVENT, ['team-1', 'team-3'])).ok).toBe(true);
    expect(await state()).toMatchObject({ practice: true, status: 'running', teamIds: ['team-1', 'team-3'] });
    await play('team-3', 'ABCDA');
    await finish();
    expect(await state()).toMatchObject({ practice: true, status: 'done', order: {} });
    expect((await endBonusPractice(db, EVENT)).ok).toBe(true);
    expect(await state()).toMatchObject({ practice: false, status: 'offered', teamIds: before.teamIds, roundId: before.roundId });
    expect(await db.get(eventPath('scoreLog', EVENT))).toEqual(log);
  });
});

describe('several staff devices at once', () => {
  it('three open pages call, score and finish the round once, with the same scores', async () => {
    await seedTie(db, EVENT, [9, 9, 5]);
    const log = await db.get(eventPath('scoreLog', EVENT));
    const stops = [1, 2, 3].map(() => startBonusRunner(db, EVENT));
    await vi.advanceTimersByTimeAsync(300);
    expect((await state()).status).toBe('offered');
    await startBonusRound(db, EVENT);
    await vi.advanceTimersByTimeAsync(10_000);
    await play('team-1', 'ABD');
    await play('team-2', 'AB');
    await vi.advanceTimersByTimeAsync(600);
    expect((await state()).scores['team-1']).toMatchObject({ right: 2, wrong: 1, score: 5 });
    await vi.advanceTimersByTimeAsync(54_000);
    expect((await state()).status).toBe('running');
    await vi.advanceTimersByTimeAsync(8000);
    const s = await state();
    expect(s.status).toBe('done');
    expect(s.order['team-2'].pos).toBe(1);
    const teams = teamTotals(await db.get(eventPath('teams', EVENT)), await db.get(eventPath('scoreLog', EVENT)));
    expect(openTies(teams, s.order)).toEqual([]);
    expect(await db.get(eventPath('scoreLog', EVENT))).toEqual(log);
    for (const stop of stops) stop();
  });
});
