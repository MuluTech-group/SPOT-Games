import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// In-memory fake of the Firebase SDK so firebaseDb can be tested without a project.
const store = new Map<string, unknown>();
interface ListenerRecord {
  cb: (snap: unknown) => void;
  onError?: (err: Error) => void;
}
const valueListeners = new Map<string, Set<ListenerRecord>>();
const authState: { currentUser: { uid: string; isAnonymous: boolean } | null } = { currentUser: null };
let signInAnonBehavior: () => Promise<{ user: { uid: string; isAnonymous: boolean } }> = async () => {
  const user = { uid: 'anon', isAnonymous: true };
  authState.currentUser = user;
  return { user };
};

const calls = {
  initializeApp: vi.fn(),
  signInAnonymously: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
};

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
      for (const rec of set) rec.cb(snapOf(p));
    }
  }
}

function failListeners(path: string, err: Error) {
  const set = valueListeners.get(path);
  if (!set) return;
  for (const rec of Array.from(set)) {
    rec.onError?.(err);
  }
}

vi.mock('firebase/app', () => ({
  initializeApp: (config: unknown) => {
    calls.initializeApp(config);
    return { name: 'test' };
  },
}));

vi.mock('firebase/auth', () => ({
  getAuth: () => authState,
  signInAnonymously: async (auth: unknown) => {
    calls.signInAnonymously(auth);
    return signInAnonBehavior();
  },
  signInWithEmailAndPassword: async (auth: unknown, email: string, password: string) => {
    calls.signInWithEmailAndPassword(auth, email, password);
    const user = { uid: 'staff-1', isAnonymous: false };
    authState.currentUser = user;
    return { user };
  },
  signOut: async (auth: unknown) => {
    calls.signOut(auth);
    authState.currentUser = null;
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
  onValue: (r: { path: string }, cb: (snap: unknown) => void, onError?: (err: Error) => void) => {
    let set = valueListeners.get(r.path);
    if (!set) valueListeners.set(r.path, (set = new Set()));
    const rec: ListenerRecord = { cb, onError };
    set.add(rec);
    cb(snapOf(r.path));
    return () => set.delete(rec);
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

import {
  createFirebaseDb,
  SIGN_IN_RETRY_DELAYS_MS,
  SIGN_IN_RETRY_JITTER_MS,
  type FirebaseDb,
} from './firebaseDb';

const config = { apiKey: 'k', databaseURL: 'https://example.firebaseio.com', projectId: 'p' };

describe('firebaseDb', () => {
  const created: FirebaseDb[] = [];
  const makeDb = () => {
    const db = createFirebaseDb(config);
    created.push(db);
    return db;
  };

  beforeEach(() => {
    store.clear();
    valueListeners.clear();
    authState.currentUser = null;
    signInAnonBehavior = async () => {
      const user = { uid: 'anon', isAnonymous: true };
      authState.currentUser = user;
      return { user };
    };
    calls.initializeApp.mockClear();
    calls.signInAnonymously.mockClear();
    calls.signInWithEmailAndPassword.mockClear();
    calls.signOut.mockClear();
  });

  afterEach(() => {
    while (created.length) created.pop()?.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('initializes the app and signs in anonymously', async () => {
    const db = makeDb();
    await db.get('events');
    expect(calls.initializeApp).toHaveBeenCalledWith(config);
    expect(calls.signInAnonymously).toHaveBeenCalled();
  });

  it('get, set and update read and write paths', async () => {
    const db = makeDb();
    expect(await db.get('events/e1/teams')).toBeNull();
    await db.set('/events/e1/teams/t1/', { name: 'Blue', leaderGuestId: undefined });
    expect(store.get('events/e1/teams/t1')).toEqual({ name: 'Blue' });
    await db.update('events/e1/teams/t1', { leaderGuestId: 'g1' });
    expect(await db.get('events/e1/teams/t1')).toEqual({ name: 'Blue', leaderGuestId: 'g1' });
  });

  it('push returns the new key', async () => {
    const db = makeDb();
    const key = await db.push('events/e1/scoreLog', { points: 2 });
    expect(key).toBe('-pushed1');
    expect(await db.get('events/e1/scoreLog/-pushed1')).toEqual({ points: 2 });
  });

  it('subscribe delivers values and stops after unsubscribe', async () => {
    const db = makeDb();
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
    const db = makeDb();
    const r1 = await db.runTransaction<number>('events/e1/counters/blue', (c) => (c ?? 0) + 1);
    expect(r1).toEqual({ committed: true, value: 1 });
    const r2 = await db.runTransaction<number>('events/e1/counters/blue', () => undefined);
    expect(r2).toEqual({ committed: false, value: 1 });
  });

  it('subscribeConnection reads .info/connected', () => {
    const db = makeDb();
    store.set('.info/connected', true);
    const listener = vi.fn();
    db.subscribeConnection(listener);
    expect(listener).toHaveBeenLastCalledWith(true);
    store.set('.info/connected', false);
    notify('.info/connected');
    expect(listener).toHaveBeenLastCalledWith(false);
  });

  it('now() adds the live .info/serverTimeOffset, 0 until known (T20)', () => {
    const db = makeDb();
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

  it('retries failed anonymous sign-in with backoff and restarts refused subscriptions without reload (T50)', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(Math, 'random').mockReturnValue(0.25);

    store.set('.info/connected', true);
    store.set('events/e1/teams', { t1: { name: 'Blue 1' } });

    let attempts = 0;
    signInAnonBehavior = async () => {
      attempts += 1;
      if (attempts <= 2) throw new Error('auth/too-many-requests');
      const user = { uid: 'anon-3', isAnonymous: true };
      authState.currentUser = user;
      return { user };
    };

    const db = makeDb();
    const errorListener = vi.fn();
    const connListener = vi.fn();
    const dataListener = vi.fn();
    db.subscribeError(errorListener);
    db.subscribeConnection(connListener);
    db.subscribe('events/e1/teams', dataListener);

    // Flush initial sign-in failure
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    expect(errorListener).toHaveBeenLastCalledWith(true);
    expect(connListener).toHaveBeenLastCalledWith(false);
    // Must NEVER report empty data (null) on failure
    expect(dataListener).not.toHaveBeenCalled();

    // 1st retry after 2s + 250ms jitter fails
    await vi.advanceTimersByTimeAsync(SIGN_IN_RETRY_DELAYS_MS[0] + SIGN_IN_RETRY_JITTER_MS);
    expect(attempts).toBe(2);
    expect(errorListener).toHaveBeenLastCalledWith(true);
    expect(dataListener).not.toHaveBeenCalled();

    // 2nd retry after 5s + 250ms jitter succeeds
    await vi.advanceTimersByTimeAsync(SIGN_IN_RETRY_DELAYS_MS[1] + SIGN_IN_RETRY_JITTER_MS);
    expect(attempts).toBe(3);
    expect(errorListener).toHaveBeenLastCalledWith(false);
    expect(connListener).toHaveBeenLastCalledWith(true);
    expect(dataListener).toHaveBeenCalledTimes(1);
    expect(dataListener).toHaveBeenLastCalledWith({ t1: { name: 'Blue 1' } });
  });

  it('retries immediately when browser comes back online (T50)', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    let attempts = 0;
    signInAnonBehavior = async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('auth/network-request-failed');
      const user = { uid: 'anon-online', isAnonymous: true };
      authState.currentUser = user;
      return { user };
    };

    const db = makeDb();
    const errorListener = vi.fn();
    db.subscribeError(errorListener);
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    expect(errorListener).toHaveBeenLastCalledWith(true);

    // Browser comes back online before the 2s timer fires -> retries immediately
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(2);
    expect(errorListener).toHaveBeenLastCalledWith(false);
  });

  it('never replaces an existing staff sign-in with anonymous sign-in (T50)', async () => {
    authState.currentUser = { uid: 'staff-1', isAnonymous: false };
    const db = makeDb();
    await db.get('events/e1/teams');
    expect(calls.signInAnonymously).not.toHaveBeenCalled();
    expect(db.isStaffSignedIn()).toBe(true);
  });

  it('keeps old data and does not call listener(null) when a subscription is refused after data loaded (T50)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    store.set('events/e1/teams', { t1: { name: 'Blue 1' } });
    const db = makeDb();
    const listener = vi.fn();
    db.subscribe('events/e1/teams', listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith({ t1: { name: 'Blue 1' } }));

    failListeners('events/e1/teams', new Error('PERMISSION_DENIED'));
    // Still only called once with the real data, never with null
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith({ t1: { name: 'Blue 1' } });
  });

  it('does not retry forever when a signed-in anonymous user is refused a staff-only path (T50)', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const db = makeDb();
    const errorListener = vi.fn();
    const listener = vi.fn();
    db.subscribeError(errorListener);
    db.subscribe('events/e1/content/emoji', listener);
    await vi.advanceTimersByTimeAsync(0);

    expect(calls.signInAnonymously).toHaveBeenCalledTimes(1);
    failListeners('events/e1/content/emoji', new Error('PERMISSION_DENIED'));

    // Advance 60s: should not show global unreachable error and should not retry sign-in
    await vi.advanceTimersByTimeAsync(60_000);
    expect(errorListener).toHaveBeenLastCalledWith(false);
    expect(calls.signInAnonymously).toHaveBeenCalledTimes(1);
  });
});
