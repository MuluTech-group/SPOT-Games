import { beforeEach, describe, expect, it, vi } from 'vitest';

// In-memory fake of the Firebase SDK so firebaseDb can be tested without a project.
const store = new Map<string, unknown>();
const valueListeners = new Map<string, Set<(snap: unknown) => void>>();
const calls = { initializeApp: vi.fn(), signInAnonymously: vi.fn() };

function snapOf(path: string) {
  const value = store.has(path) ? store.get(path) : null;
  return { exists: () => value !== null && value !== undefined, val: () => value, key: path.split('/').pop() };
}

function setAt(path: string, value: unknown) {
  const parts = path.split('/');
  // store nested values inside ancestor objects as well, like the real database
  for (let i = parts.length - 1; i > 0; i--) {
    const ancestor = parts.slice(0, i).join('/');
    const parent = store.get(ancestor);
    if (parent && typeof parent === 'object') {
      let node = parent as Record<string, unknown>;
      for (let j = i; j < parts.length - 1; j++) {
        if (!node[parts[j]] || typeof node[parts[j]] !== 'object') node[parts[j]] = {};
        node = node[parts[j]] as Record<string, unknown>;
      }
      node[parts[parts.length - 1]] = value;
      return;
    }
  }
  store.set(path, value);
}

function notify(path: string) {
  for (const [p, set] of valueListeners) {
    if (p === path || path.startsWith(p + '/') || p.startsWith(path + '/') || p === '') {
      for (const cb of set) cb(snapOf(p));
    }
  }
}

vi.mock('firebase/app', () => ({
  initializeApp: (config: unknown) => {
    calls.initializeApp(config);
    return { name: 'test' };
  },
}));

vi.mock('firebase/auth', () => ({
  getAuth: () => ({ auth: true }),
  signInAnonymously: async (auth: unknown) => {
    calls.signInAnonymously(auth);
    return { user: { uid: 'anon' } };
  },
}));

vi.mock('firebase/database', () => ({
  getDatabase: () => ({ db: true }),
  ref: (_db: unknown, path = '') => ({ path }),
  get: async (r: { path: string }) => snapOf(r.path),
  set: async (r: { path: string }, value: unknown) => {
    if (value === null) store.delete(r.path);
    else setAt(r.path, value);
    notify(r.path);
  },
  update: async (r: { path: string }, values: Record<string, unknown>) => {
    for (const [child, value] of Object.entries(values)) setAt(`${r.path}/${child}`, value);
    notify(r.path);
  },
  push: (r: { path: string }) => ({ path: `${r.path}/-pushed1`, key: '-pushed1' }),
  onValue: (r: { path: string }, cb: (snap: unknown) => void) => {
    let set = valueListeners.get(r.path);
    if (!set) valueListeners.set(r.path, (set = new Set()));
    set.add(cb);
    cb(snapOf(r.path));
    return () => set.delete(cb);
  },
  runTransaction: async (r: { path: string }, updater: (current: unknown) => unknown) => {
    const current = store.has(r.path) ? store.get(r.path) : null;
    const next = updater(current);
    if (next === undefined) return { committed: false, snapshot: snapOf(r.path) };
    store.set(r.path, next);
    return { committed: true, snapshot: snapOf(r.path) };
  },
  goOffline: vi.fn(),
  goOnline: vi.fn(),
}));

import { createFirebaseDb } from './firebaseDb';

const config = { apiKey: 'k', databaseURL: 'https://example.firebaseio.com', projectId: 'p' };

describe('firebaseDb', () => {
  beforeEach(() => {
    store.clear();
    valueListeners.clear();
  });

  it('initializes the app and signs in anonymously', async () => {
    const db = createFirebaseDb(config);
    await db.get('events');
    expect(calls.initializeApp).toHaveBeenCalledWith(config);
    expect(calls.signInAnonymously).toHaveBeenCalled();
  });

  it('get, set and update read and write paths', async () => {
    const db = createFirebaseDb(config);
    expect(await db.get('events/e1/teams')).toBeNull();
    await db.set('/events/e1/teams/t1/', { name: 'Blue', leaderGuestId: undefined });
    expect(store.get('events/e1/teams/t1')).toEqual({ name: 'Blue' });
    await db.update('events/e1/teams/t1', { leaderGuestId: 'g1' });
    expect(await db.get('events/e1/teams/t1')).toEqual({ name: 'Blue', leaderGuestId: 'g1' });
  });

  it('push returns the new key', async () => {
    const db = createFirebaseDb(config);
    const key = await db.push('events/e1/scoreLog', { points: 2 });
    expect(key).toBe('-pushed1');
    expect(await db.get('events/e1/scoreLog/-pushed1')).toEqual({ points: 2 });
  });

  it('subscribe delivers values and stops after unsubscribe', async () => {
    const db = createFirebaseDb(config);
    const listener = vi.fn();
    const unsubscribe = db.subscribe('events/e1/settings', listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(null));
    await db.set('events/e1/settings', { name: 'NYE' });
    expect(listener).toHaveBeenLastCalledWith({ name: 'NYE' });
    unsubscribe();
    await db.set('events/e1/settings', { name: 'Other' });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('runTransaction commits or aborts', async () => {
    const db = createFirebaseDb(config);
    const r1 = await db.runTransaction<number>('events/e1/counters/blue', (c) => (c ?? 0) + 1);
    expect(r1).toEqual({ committed: true, value: 1 });
    const r2 = await db.runTransaction<number>('events/e1/counters/blue', () => undefined);
    expect(r2).toEqual({ committed: false, value: 1 });
  });

  it('subscribeConnection reads .info/connected', () => {
    const db = createFirebaseDb(config);
    store.set('.info/connected', true);
    const listener = vi.fn();
    db.subscribeConnection(listener);
    expect(listener).toHaveBeenLastCalledWith(true);
    store.set('.info/connected', false);
    notify('.info/connected');
    expect(listener).toHaveBeenLastCalledWith(false);
  });

  it('now() adds the live .info/serverTimeOffset, 0 until known (T20)', () => {
    const db = createFirebaseDb(config);
    const before = Date.now();
    expect(db.now()).toBeGreaterThanOrEqual(before);
    expect(db.now()).toBeLessThanOrEqual(Date.now());
    store.set('.info/serverTimeOffset', -120_000);
    notify('.info/serverTimeOffset');
    expect(db.now()).toBeGreaterThanOrEqual(before - 120_000);
    expect(db.now()).toBeLessThanOrEqual(Date.now() - 120_000);
    store.set('.info/serverTimeOffset', 90_000);
    notify('.info/serverTimeOffset');
    expect(db.now()).toBeGreaterThanOrEqual(before + 90_000);
  });
});
