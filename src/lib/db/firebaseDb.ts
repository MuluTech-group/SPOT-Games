import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import {
  getDatabase,
  ref,
  get,
  set,
  update,
  push,
  onValue,
  runTransaction,
  goOffline,
  goOnline,
  type Database,
} from 'firebase/database';
import type { Db, DbListener, TransactionResult, TransactionUpdater, Unsubscribe, UpdateValues } from './types';
import { normalizePath } from './paths';

/** Firebase web config read from Vite env vars. */
export interface FirebaseConfig {
  apiKey: string;
  authDomain?: string;
  databaseURL: string;
  projectId: string;
}

/** Removes keys whose value is undefined (Realtime Database rejects undefined). */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripUndefined(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

/**
 * Firebase Realtime Database implementation of {@link Db}.
 * Signs in anonymously; security rules require auth != null under /events.
 * The SDK keeps working offline and syncs queued writes on reconnect.
 */
export class FirebaseDb implements Db {
  private readonly db: Database;
  private readonly ready: Promise<void>;
  /** serverTime - localTime, from .info/serverTimeOffset; 0 until known. */
  private serverTimeOffset = 0;

  constructor(config: FirebaseConfig) {
    const app = initializeApp(config as FirebaseOptions);
    this.db = getDatabase(app);
    this.ready = signInAnonymously(getAuth(app)).then(
      () => undefined,
      (error: unknown) => {
        console.error('Firebase anonymous sign-in failed', error);
      },
    );
    // Subscribe once at start and keep the latest offset.
    onValue(ref(this.db, '.info/serverTimeOffset'), (snap) => {
      const value: unknown = snap.val();
      this.serverTimeOffset = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    });
  }

  /** Shared server clock: the device clock corrected by .info/serverTimeOffset. */
  now(): number {
    return Date.now() + this.serverTimeOffset;
  }

  private refAt(path: string) {
    const p = normalizePath(path);
    return p ? ref(this.db, p) : ref(this.db);
  }

  async get<T>(path: string): Promise<T | null> {
    await this.ready;
    const snap = await get(this.refAt(path));
    return snap.exists() ? (snap.val() as T) : null;
  }

  async set<T>(path: string, value: T): Promise<void> {
    await this.ready;
    await set(this.refAt(path), stripUndefined(value) ?? null);
  }

  async update(path: string, values: UpdateValues): Promise<void> {
    await this.ready;
    await update(this.refAt(path), stripUndefined(values));
  }

  async push<T>(path: string, value: T): Promise<string> {
    await this.ready;
    const child = push(this.refAt(path));
    await set(child, stripUndefined(value) ?? null);
    return child.key as string;
  }

  subscribe<T>(path: string, listener: DbListener<T>): Unsubscribe {
    let stopped = false;
    let inner: Unsubscribe | undefined;
    void this.ready.then(() => {
      if (stopped) return;
      inner = onValue(
        this.refAt(path),
        (snap) => listener(snap.exists() ? (snap.val() as T) : null),
        (error) => {
          console.error('Firebase subscription failed', path, error);
          listener(null);
        },
      );
    });
    return () => {
      stopped = true;
      inner?.();
    };
  }

  async runTransaction<T>(path: string, updater: TransactionUpdater<T>): Promise<TransactionResult<T>> {
    await this.ready;
    const result = await runTransaction(this.refAt(path), (current: T | null) => {
      const next = updater(current ?? null);
      return next === undefined ? undefined : (stripUndefined(next) as T);
    });
    const value = result.snapshot.exists() ? (result.snapshot.val() as T) : null;
    return { committed: result.committed, value };
  }

  subscribeConnection(listener: (online: boolean) => void): Unsubscribe {
    return onValue(ref(this.db, '.info/connected'), (snap) => {
      listener(snap.val() === true);
    });
  }

  /** Disconnects this client (used by tests / debugging offline behaviour). */
  goOffline(): void {
    goOffline(this.db);
  }

  /** Reconnects this client. */
  goOnline(): void {
    goOnline(this.db);
  }
}

/** Creates a Firebase-backed database. */
export function createFirebaseDb(config: FirebaseConfig): FirebaseDb {
  return new FirebaseDb(config);
}
