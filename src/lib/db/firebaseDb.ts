import { initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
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
  private readonly auth: Auth;
  private readonly ready: Promise<void>;
  private staffListeners = new Set<(staff: boolean) => void>();
  private staffTimer: ReturnType<typeof setInterval> | null = null;
  /** serverTime - localTime, from .info/serverTimeOffset; 0 until known. */
  private serverTimeOffset = 0;

  constructor(config: FirebaseConfig) {
    const app = initializeApp(config as FirebaseOptions);
    this.db = getDatabase(app);
    this.auth = getAuth(app);
    // Keep a restored session (for example a staff sign-in) instead of replacing it
    // with an anonymous one. Only sign in anonymously when nobody is signed in.
    this.ready = Promise.resolve()
      .then(() => (typeof this.auth.authStateReady === 'function' ? this.auth.authStateReady() : undefined))
      .then(() => {
        if (this.auth.currentUser) return undefined;
        return signInAnonymously(this.auth).then(
          () => undefined,
          (error: unknown) => {
            console.error('Firebase anonymous sign-in failed', error);
          },
        );
      })
      .catch(() => undefined);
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

  /** True when a non-anonymous (staff email/password) user is signed in. */
  isStaffSignedIn(): boolean {
    const user: User | null = this.auth.currentUser;
    return user !== null && !user.isAnonymous;
  }

  /**
   * Calls the listener whenever the staff sign-in state changes. Auth state changes
   * are picked up by checking the current user about once a second.
   */
  subscribeStaff(listener: (staff: boolean) => void): Unsubscribe {
    this.staffListeners.add(listener);
    void this.ready.then(() => listener(this.isStaffSignedIn()));
    if (this.staffTimer === null) {
      this.staffTimer = setInterval(() => {
        const staff = this.isStaffSignedIn();
        for (const l of this.staffListeners) l(staff);
      }, 1000);
    }
    return () => {
      this.staffListeners.delete(listener);
      if (this.staffListeners.size === 0 && this.staffTimer !== null) {
        clearInterval(this.staffTimer);
        this.staffTimer = null;
      }
    };
  }

  /** Signs in to the shared staff account. The PIN is the account password. */
  async signInStaff(email: string, password: string): Promise<void> {
    await this.ready;
    await signInWithEmailAndPassword(this.auth, email, password);
    this.notifyStaff();
  }

  /** Signs out the staff account and goes back to an anonymous visitor. */
  async lockStaff(): Promise<void> {
    await signOut(this.auth);
    await signInAnonymously(this.auth);
    this.notifyStaff();
  }

  private notifyStaff(): void {
    const staff = this.isStaffSignedIn();
    for (const listener of this.staffListeners) listener(staff);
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
