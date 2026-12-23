import { describe, expect, it, vi } from 'vitest';
import { createMemoryDb } from './memoryDb';

describe('memoryDb', () => {
  it('get returns null for missing paths and a copy of stored values', async () => {
    const db = createMemoryDb();
    expect(await db.get('events/e1/teams')).toBeNull();
    await db.set('events/e1/settings', { name: 'Demo', teamSize: 10 });
    const value = await db.get<{ name: string }>('/events/e1/settings/');
    expect(value).toEqual({ name: 'Demo', teamSize: 10 });
    value!.name = 'Changed';
    expect(await db.get('events/e1/settings/name')).toBe('Demo');
  });

  it('set replaces and null removes a value', async () => {
    const db = createMemoryDb();
    await db.set('a/b', { x: 1 });
    await db.set('a/b', { y: 2 });
    expect(await db.get('a')).toEqual({ b: { y: 2 } });
    await db.set('a/b', null);
    expect(await db.get('a/b')).toBeNull();
  });

  it('update merges child paths, including nested paths', async () => {
    const db = createMemoryDb();
    await db.set('events/e1/teams/t1', { name: 'Blue', number: 1 });
    await db.update('events/e1/teams/t1', { leaderGuestId: 'g1' });
    await db.update('events/e1', { 'teams/t2/name': 'Blue-2' });
    expect(await db.get('events/e1/teams')).toEqual({
      t1: { name: 'Blue', number: 1, leaderGuestId: 'g1' },
      t2: { name: 'Blue-2' },
    });
  });

  it('push adds children with unique keys', async () => {
    const db = createMemoryDb();
    const k1 = await db.push('log', { points: 1 });
    const k2 = await db.push('log', { points: 2 });
    expect(k1).not.toBe(k2);
    expect(await db.get(`log/${k1}`)).toEqual({ points: 1 });
    expect(Object.keys((await db.get<Record<string, unknown>>('log'))!)).toHaveLength(2);
  });

  it('subscribe emits the current value and later changes until unsubscribed', async () => {
    const db = createMemoryDb();
    await db.set('teams/t1/name', 'Red');
    const listener = vi.fn();
    const unsubscribe = db.subscribe('teams/t1', listener);
    expect(listener).toHaveBeenLastCalledWith({ name: 'Red' });
    await db.set('teams/t1/name', 'Red-2');
    expect(listener).toHaveBeenLastCalledWith({ name: 'Red-2' });
    await db.set('other', 1);
    expect(listener).toHaveBeenCalledTimes(3); // any write re-emits current value
    unsubscribe();
    await db.set('teams/t1/name', 'Red-3');
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('runTransaction updates atomically and can abort', async () => {
    const db = createMemoryDb();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        db.runTransaction<number>('counters/blue', (current) => (current ?? 0) + 1),
      ),
    );
    expect(results.every((r) => r.committed)).toBe(true);
    expect(await db.get('counters/blue')).toBe(5);

    const aborted = await db.runTransaction<number>('counters/blue', () => undefined);
    expect(aborted).toEqual({ committed: false, value: 5 });
    expect(await db.get('counters/blue')).toBe(5);
  });

  it('subscribeConnection reports connection changes', () => {
    const db = createMemoryDb();
    const listener = vi.fn();
    db.subscribeConnection(listener);
    expect(listener).toHaveBeenLastCalledWith(true);
    db.setOnline(false);
    expect(listener).toHaveBeenLastCalledWith(false);
  });

  it('now() is Date.now() plus the offset set by tests (T20)', () => {
    const db = createMemoryDb();
    const before = Date.now();
    expect(db.now()).toBeGreaterThanOrEqual(before);
    db.setTimeOffset(-120_000);
    expect(db.now()).toBeGreaterThanOrEqual(before - 120_000);
    expect(db.now()).toBeLessThanOrEqual(Date.now() - 120_000);
    db.setTimeOffset(120_000);
    expect(db.now()).toBeGreaterThanOrEqual(before + 120_000);
  });
});
