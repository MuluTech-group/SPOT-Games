import { describe, expect, it } from 'vitest';
import { createMemoryDb } from '../db/memoryDb';
import { addScore, computeTotals, rank, scoreLogPath, undoScore } from './score';
import type { ScoreEntry } from './types';

function entry(teamId: string, points: number, extra: Partial<ScoreEntry> = {}): ScoreEntry {
  return {
    teamId,
    points,
    categoryId: 'games',
    activityId: 'emoji-easy',
    reason: '',
    at: 0,
    byRole: 'staff',
    undone: false,
    undoOf: null,
    ...extra,
  };
}

describe('computeTotals', () => {
  it('returns an empty object for no entries', () => {
    expect(computeTotals(null)).toEqual({});
    expect(computeTotals(undefined)).toEqual({});
    expect(computeTotals([])).toEqual({});
    expect(computeTotals({})).toEqual({});
  });

  it('sums points per team from a list or a map', () => {
    const list = [entry('t1', 2), entry('t2', 5), entry('t1', 3)];
    expect(computeTotals(list)).toEqual({ t1: 5, t2: 5 });
    const map = { a: list[0], b: list[1], c: list[2] };
    expect(computeTotals(map)).toEqual({ t1: 5, t2: 5 });
  });

  it('ignores undone entries', () => {
    const totals = computeTotals([
      entry('t1', 2),
      entry('t1', 10, { undone: true }),
      entry('t1', 2, { undone: true, undoOf: 'x' }),
      entry('t2', 1),
    ]);
    expect(totals).toEqual({ t1: 2, t2: 1 });
  });

  it('includes negative points', () => {
    expect(computeTotals([entry('t1', 5), entry('t1', -2)])).toEqual({ t1: 3 });
  });
});

describe('rank', () => {
  it('orders by total, highest first', () => {
    const ranked = rank([
      { teamId: 't1', name: 'Blue', total: 3 },
      { teamId: 't2', name: 'Red', total: 9 },
      { teamId: 't3', name: 'Green', total: 5 },
    ]);
    expect(ranked.map((t) => [t.name, t.rank])).toEqual([
      ['Red', 1],
      ['Green', 2],
      ['Blue', 3],
    ]);
  });

  it('ties share a rank and are ordered by team name (competition ranking)', () => {
    const ranked = rank([
      { teamId: 't1', name: 'Red', total: 4 },
      { teamId: 't2', name: 'Blue-2', total: 7 },
      { teamId: 't3', name: 'Blue', total: 7 },
      { teamId: 't4', name: 'Green', total: 1 },
    ]);
    expect(ranked.map((t) => [t.name, t.rank])).toEqual([
      ['Blue', 1],
      ['Blue-2', 1],
      ['Red', 3],
      ['Green', 4],
    ]);
  });

  it('handles negative totals and ties cleanly', () => {
    const ranked = rank([
      { teamId: 't1', name: 'Yellow', total: -2 },
      { teamId: 't2', name: 'Blue', total: -2 },
      { teamId: 't3', name: 'Red', total: 0 },
    ]);
    expect(ranked.map((t) => [t.name, t.rank, t.total])).toEqual([
      ['Red', 1, 0],
      ['Blue', 2, -2],
      ['Yellow', 2, -2],
    ]);
  });

  it('does not mutate the input', () => {
    const input = [
      { teamId: 't1', name: 'Blue', total: 1 },
      { teamId: 't2', name: 'Red', total: 2 },
    ];
    rank(input);
    expect(input[0].teamId).toBe('t1');
  });
});

describe('addScore and undoScore', () => {
  it('writes an entry with role, time and reason and updates computed totals', async () => {
    const db = createMemoryDb();
    const res = await addScore(db, {
      teamId: 'team-1',
      points: 3,
      categoryId: 'games',
      activityId: 'emoji-hard',
      reason: 'Solved round 2',
      byRole: 'staff',
      at: 1_700_000_000_000,
      eventId: 'test-evt',
    });

    expect(res.entry).toEqual({
      teamId: 'team-1',
      points: 3,
      categoryId: 'games',
      activityId: 'emoji-hard',
      reason: 'Solved round 2',
      at: 1_700_000_000_000,
      byRole: 'staff',
      undone: false,
      undoOf: null,
    });

    const log = await db.get<Record<string, ScoreEntry>>(scoreLogPath('test-evt'));
    // Firebase does not store null, so undoOf: null is not kept; a missing undoOf means the same.
    const { undoOf, ...storedFields } = res.entry;
    expect(undoOf).toBeNull();
    expect(log?.[res.id]).toEqual(storedFields);
    expect(log?.[res.id]?.undoOf ?? null).toBeNull();
    expect(computeTotals(log)).toEqual({ 'team-1': 3 });
  });

  it('supports negative points and ties across teams', async () => {
    const db = createMemoryDb();
    await addScore(db, {
      teamId: 'team-a',
      points: 5,
      categoryId: 'games',
      activityId: 'emoji-extreme',
      eventId: 'test-evt',
    });
    await addScore(db, {
      teamId: 'team-a',
      points: -2,
      categoryId: 'games',
      activityId: 'verse-wrong-order',
      eventId: 'test-evt',
    });
    await addScore(db, {
      teamId: 'team-b',
      points: 3,
      categoryId: 'games',
      activityId: 'emoji-hard',
      eventId: 'test-evt',
    });

    const log = await db.get<Record<string, ScoreEntry>>(scoreLogPath('test-evt'));
    const totals = computeTotals(log);
    expect(totals).toEqual({ 'team-a': 3, 'team-b': 3 });
    const ranked = rank([
      { teamId: 'team-a', name: 'Red', total: totals['team-a'] ?? 0 },
      { teamId: 'team-b', name: 'Blue', total: totals['team-b'] ?? 0 },
    ]);
    expect(ranked.map((r) => [r.name, r.rank])).toEqual([
      ['Blue', 1],
      ['Red', 1],
    ]);
  });

  it('requires a non-empty reason for manual adjustments', async () => {
    const db = createMemoryDb();
    await expect(
      addScore(db, {
        teamId: 'team-1',
        points: 4,
        categoryId: 'bonus',
        activityId: 'manual',
        reason: '   ',
        eventId: 'test-evt',
      }),
    ).rejects.toThrow(/reason is required/i);

    const ok = await addScore(db, {
      teamId: 'team-1',
      points: -3,
      categoryId: 'bonus',
      activityId: 'manual',
      reason: 'Correction for duplicate entry',
      eventId: 'test-evt',
    });
    expect(ok.entry.points).toBe(-3);
    expect(ok.entry.reason).toBe('Correction for duplicate entry');
  });

  it('undoScore restores previous total, keeps both entries, and blocks undoing twice', async () => {
    const db = createMemoryDb();
    const first = await addScore(db, {
      teamId: 'team-1',
      points: 2,
      categoryId: 'gathering',
      activityId: 'icebreaker',
      reason: 'Icebreaker',
      at: 1000,
      eventId: 'test-evt',
    });
    const second = await addScore(db, {
      teamId: 'team-1',
      points: 5,
      categoryId: 'games',
      activityId: 'emoji-extreme',
      reason: 'Round 4',
      at: 2000,
      eventId: 'test-evt',
    });

    let log = await db.get<Record<string, ScoreEntry>>(scoreLogPath('test-evt'));
    expect(computeTotals(log)).toEqual({ 'team-1': 7 });

    const undone = await undoScore(db, second.id, {
      byRole: 'host',
      at: 3000,
      eventId: 'test-evt',
    });

    expect(undone.undoneId).toBe(second.id);
    expect(undone.entry.undoOf).toBe(second.id);
    expect(undone.entry.undone).toBe(true);
    expect(undone.entry.byRole).toBe('host');
    expect(undone.entry.at).toBe(3000);
    expect(undone.entry.reason).toBe('Undo: Round 4');

    log = await db.get<Record<string, ScoreEntry>>(scoreLogPath('test-evt'));
    expect(Object.keys(log ?? {})).toHaveLength(3);
    expect(log?.[first.id].undone).toBe(false);
    expect(log?.[second.id].undone).toBe(true);
    expect(log?.[undone.id].undoOf).toBe(second.id);
    expect(computeTotals(log)).toEqual({ 'team-1': 2 });

    // Undoing the same entry a second time is blocked.
    await expect(undoScore(db, second.id, { eventId: 'test-evt' })).rejects.toThrow(/already been undone/i);

    // Undoing the audit undo entry itself is blocked.
    await expect(undoScore(db, undone.id, { eventId: 'test-evt' })).rejects.toThrow(/cannot undo an undo entry/i);

    // Unknown entry id is rejected.
    await expect(undoScore(db, 'missing-id', { eventId: 'test-evt' })).rejects.toThrow(/not found/i);
  });

  it('undoScore works when undoOf is missing (Firebase RTDB drops null fields)', async () => {
    const db = createMemoryDb();
    const added = await addScore(db, {
      teamId: 'team-1',
      points: 4,
      categoryId: 'games',
      activityId: 'emoji-hard',
      reason: 'Round 1',
      eventId: 'test-evt',
    });
    const path = scoreLogPath('test-evt');

    // Simulate Firebase RTDB: a stored null is a deletion, so undoOf is absent.
    const stored = await db.get<ScoreEntry>(path + '/' + added.id);
    const withoutUndoOf = { ...stored } as Partial<ScoreEntry>;
    delete withoutUndoOf.undoOf;
    await db.set(path + '/' + added.id, withoutUndoOf);
    const reread = await db.get<Record<string, unknown>>(path + '/' + added.id);
    expect(reread && 'undoOf' in reread).toBe(false);

    const undone = await undoScore(db, added.id, { eventId: 'test-evt' });
    expect(undone.undoneId).toBe(added.id);
    expect(undone.entry.undoOf).toBe(added.id);

    const log = await db.get<Record<string, ScoreEntry>>(path);
    expect(log?.[added.id].undone).toBe(true);
    expect(log?.[undone.id].undoOf).toBe(added.id);
    expect(computeTotals(log)).toEqual({});

    // A second undo is still rejected, and the audit entry cannot be undone.
    await expect(undoScore(db, added.id, { eventId: 'test-evt' })).rejects.toThrow(/already been undone/i);
    await expect(undoScore(db, undone.id, { eventId: 'test-evt' })).rejects.toThrow(/cannot undo an undo entry/i);
  });

  it('undoScore does not depend on a separate push for the audit entry', async () => {
    const db = createMemoryDb();
    const added = await addScore(db, {
      teamId: 'team-1',
      points: 3,
      categoryId: 'games',
      activityId: 'emoji-hard',
      eventId: 'test-evt',
    });
    const path = scoreLogPath('test-evt');

    // If the audit entry were written by a second write, this would fail and
    // leave the original undone without an audit entry.
    db.push = async () => {
      throw new Error('second write failed');
    };

    const undone = await undoScore(db, added.id, { eventId: 'test-evt' });
    const log = await db.get<Record<string, ScoreEntry>>(path);
    expect(Object.keys(log ?? {})).toHaveLength(2);
    expect(log?.[added.id].undone).toBe(true);
    expect(log?.[undone.id].undoOf).toBe(added.id);
    expect(log?.[undone.id].undone).toBe(true);
    expect(computeTotals(log)).toEqual({});
  });

  it('concurrent undos of the same entry commit once, with exactly one audit entry', async () => {
    const db = createMemoryDb();
    const added = await addScore(db, {
      teamId: 'team-1',
      points: 5,
      categoryId: 'games',
      activityId: 'emoji-extreme',
      eventId: 'test-evt',
    });
    const other = await addScore(db, {
      teamId: 'team-2',
      points: 2,
      categoryId: 'games',
      activityId: 'emoji-hard',
      eventId: 'test-evt',
    });
    const path = scoreLogPath('test-evt');

    const results = await Promise.allSettled([
      undoScore(db, added.id, { eventId: 'test-evt' }),
      undoScore(db, added.id, { eventId: 'test-evt' }),
      undoScore(db, added.id, { eventId: 'test-evt' }),
      // Undoing a different entry at the same time must still succeed.
      undoScore(db, other.id, { eventId: 'test-evt' }),
    ]);

    expect(results.slice(0, 3).filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results.slice(0, 3)) {
      if (r.status === 'rejected') expect(String(r.reason)).toMatch(/already been undone/i);
    }
    expect(results[3].status).toBe('fulfilled');

    const log = await db.get<Record<string, ScoreEntry>>(path);
    const entries = Object.entries(log ?? {});
    expect(entries).toHaveLength(4);
    expect(entries.filter(([, e]) => e.undoOf === added.id)).toHaveLength(1);
    expect(entries.filter(([, e]) => e.undoOf === other.id)).toHaveLength(1);
    expect(log?.[added.id].undone).toBe(true);
    expect(log?.[other.id].undone).toBe(true);
    expect(computeTotals(log)).toEqual({});
    // Every undone original has a matching audit entry.
    for (const [id, e] of entries) {
      if (e.undone && e.undoOf == null) {
        expect(entries.some(([, a]) => a.undoOf === id)).toBe(true);
      }
    }
  });
});
