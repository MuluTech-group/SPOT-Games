import { initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  connectDatabaseEmulator,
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
import { EMULATOR_AUTH_PORT, EMULATOR_DB_PORT, EMULATOR_HOST, USE_EMULATOR } from './emulator';

/** Firebase web config read from Vite env vars. */
export interface FirebaseConfig {
  apiKey: string;
  authDomain?: string;
  databaseURL: string;
  projectId: string;
}

/** Backoff delays (ms) before retrying a failed anonymous sign-in: 2s, 5s, 10s, then every 30s. */
export const SIGN_IN_RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000] as const;

/** Small random delay (ms) added to each retry so devices do not all retry at the same instant. */
export const SIGN_IN_RETRY_JITTER_MS = 1_000;

interface SubscriptionEntry {
  path: string;
  listener: DbListener<unknown>;
  stopped: boolean;
  refused: boolean;
  inner?: Unsubscribe;
  onRefused?: (error: unknown) => void;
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
 * Retries anonymous sign-in automatically on failure and restarts refused subscriptions
 * once signed in. Never reports a subscription error as empty data.
 */
export class FirebaseDb implements Db {
  private readonly db: Database;
  private readonly auth: Auth;
  private readonly ready: Promise<void>;
  private staffListeners = new Set<(staff: boolean) => void>();
  private staffTimer: ReturnType<typeof setInterval> | null = null;
  private errorListeners = new Set<(unreachable: boolean) => void>();
  private subscriptions = new Set<SubscriptionEntry>();
  private signedIn = false;
  private dataUnreachable = false;
  private retryAttempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private signInInFlight: Promise<boolean> | null = null;
  private disposed = false;
  private readonly handleOnline: () => void;
  /** serverTime - localTime, from .info/serverTimeOffset; 0 until known. */
  private serverTimeOffset = 0;

  constructor(config: FirebaseConfig) {
    const app = initializeApp(config as FirebaseOptions);
    this.db = getDatabase(app);
    this.auth = getAuth(app);
    if (USE_EMULATOR) {
      connectDatabaseEmulator(this.db, EMULATOR_HOST, EMULATOR_DB_PORT);
      connectAuthEmulator(this.auth, 'http://' + EMULATOR_HOST + ':' + EMULATOR_AUTH_PORT, { disableWarnings: true });
    }

    this.handleOnline = () => {
      if (this.disposed) return;
      if (this.dataUnreachable && !this.isSignedIn()) {
        this.clearRetryTimer();
        void this.retryAnonymousSignInNow();
      }
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', this.handleOnline);
    }

    // Keep a restored session (for example a staff sign-in) instead of replacing it
    // with an anonymous one. Only sign in anonymously when nobody is signed in.
    this.ready = Promise.resolve()
      .then(() => (typeof this.auth.authStateReady === 'function' ? this.auth.authStateReady() : undefined))
      .then(async () => {
        if (this.disposed) return;
        if (this.auth.currentUser) {
          this.signedIn = true;
          return;
        }
        const ok = await this.attemptAnonymousSignIn();
        if (!ok && !this.isSignedIn() && !this.disposed) {
          this.setDataUnreachable(true);
          this.scheduleAnonymousRetry();
        }
      })
      .catch(() => undefined);

    // Subscribe once at start and keep the latest offset.
    onValue(ref(this.db, '.info/serverTimeOffset'), (snap) => {
      const value: unknown = snap.val();
      this.serverTimeOffset = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    });
  }

  private isSignedIn(): boolean {
    return this.signedIn || this.auth.currentUser != null;
  }

  private setDataUnreachable(unreachable: boolean): void {
    if (this.dataUnreachable === unreachable) return;
    this.dataUnreachable = unreachable;
    for (const listener of this.errorListeners) listener(unreachable);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private nextRetryDelayMs(): number {
    const index = Math.min(this.retryAttempt, SIGN_IN_RETRY_DELAYS_MS.length - 1);
    const baseDelay = SIGN_IN_RETRY_DELAYS_MS[index];
    const jitter = Math.floor(Math.random() * SIGN_IN_RETRY_JITTER_MS);
    return baseDelay + jitter;
  }

  private scheduleAnonymousRetry(): void {
    if (this.disposed || this.retryTimer !== null || this.isSignedIn()) return;
    const delay = this.nextRetryDelayMs();
    this.retryAttempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.retryAnonymousSignInNow();
    }, delay);
  }

  private async retryAnonymousSignInNow(): Promise<void> {
    if (this.disposed || this.isSignedIn()) return;
    const ok = await this.attemptAnonymousSignIn();
    if (!ok && !this.isSignedIn() && !this.disposed) {
      this.setDataUnreachable(true);
      this.scheduleAnonymousRetry();
    }
  }

  private attemptAnonymousSignIn(): Promise<boolean> {
    if (this.auth.currentUser) {
      this.signedIn = true;
      this.onAuthRecovered();
      return Promise.resolve(true);
    }
    if (this.signInInFlight) return this.signInInFlight;

    const run = Promise.resolve()
      .then(() => signInAnonymously(this.auth))
      .then(
        () => {
          this.signedIn = true;
          this.onAuthRecovered();
          return true;
        },
        (error: unknown) => {
          console.error('Firebase anonymous sign-in failed', error);
          // A staff sign-in may have completed while this anonymous attempt was in flight.
          if (this.auth.currentUser) {
            this.signedIn = true;
            this.onAuthRecovered();
            return true;
          }
          return false;
        },
      )
      .finally(() => {
        this.signInInFlight = null;
      });

    this.signInInFlight = run;
    return run;
  }

  private onAuthRecovered(): void {
    this.clearRetryTimer();
    this.retryAttempt = 0;
    this.setDataUnreachable(false);
    this.restartRefusedSubscriptions();
  }

  private restartRefusedSubscriptions(): void {
    for (const entry of this.subscriptions) {
      if (!entry.stopped && entry.refused) {
        this.attachSubscription(entry);
      }
    }
  }

  private attachSubscription(entry: SubscriptionEntry): void {
    if (entry.stopped) return;
    entry.inner?.();
    entry.inner = undefined;
    entry.refused = false;
    entry.inner = onValue(
      this.refAt(entry.path),
      (snap) => {
        if (entry.stopped) return;
        entry.listener(snap.exists() ? snap.val() : null);
      },
      (error) => {
        if (entry.stopped) return;
        if (entry.onRefused) {
          entry.inner?.();
          entry.inner = undefined;
          entry.refused = true;
          if (!this.isSignedIn()) {
            this.setDataUnreachable(true);
            this.scheduleAnonymousRetry();
          }
          entry.onRefused(error);
          return;
        }
        console.error('Firebase subscription failed', entry.path, error);
        // Never report an error as empty data: keep the last value on screen,
        // or stay in the loading state if no value has arrived yet.
        entry.inner?.();
        entry.inner = undefined;
        entry.refused = true;
        // Only retry anonymous sign-in when nobody is signed in. A refusal while signed in
        // (for example strict rules blocking an anonymous visitor from a staff-only path)
        // is intentional and must not retry forever.
        if (!this.isSignedIn()) {
          this.setDataUnreachable(true);
          this.scheduleAnonymousRetry();
        }
      },
    );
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

  subscribe<T>(path: string, listener: DbListener<T>, onRefused?: (error: unknown) => void): Unsubscribe {
    const entry: SubscriptionEntry = {
      path,
      listener: listener as DbListener<unknown>,
      stopped: false,
      refused: false,
      ...(onRefused ? { onRefused } : {}),
    };
    this.subscriptions.add(entry);

    void this.ready.then(() => {
      if (entry.stopped) return;
      if (!this.isSignedIn()) {
        entry.refused = true;
        return;
      }
      this.attachSubscription(entry);
    });

    return () => {
      entry.stopped = true;
      entry.inner?.();
      entry.inner = undefined;
      this.subscriptions.delete(entry);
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
    let connected = false;
    const emit = () => listener(connected && !this.dataUnreachable);
    const unsubConn = onValue(ref(this.db, '.info/connected'), (snap) => {
      connected = snap.val() === true;
      emit();
    });
    const unsubErr = this.subscribeError(() => emit());
    return () => {
      unsubConn();
      unsubErr();
    };
  }

  /** Subscribes to whether the database is unreachable (for example while retrying anonymous sign-in). */
  subscribeError(listener: (unreachable: boolean) => void): Unsubscribe {
    this.errorListeners.add(listener);
    listener(this.dataUnreachable);
    return () => {
      this.errorListeners.delete(listener);
    };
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
    this.signedIn = true;
    this.onAuthRecovered();
    this.notifyStaff();
  }

  /** Signs out the staff account and goes back to an anonymous visitor. */
  async lockStaff(): Promise<void> {
    await signOut(this.auth);
    this.signedIn = false;
    this.notifyStaff();
    const ok = await this.attemptAnonymousSignIn();
    if (!ok && !this.isSignedIn() && !this.disposed) {
      this.setDataUnreachable(true);
      this.scheduleAnonymousRetry();
    }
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

  /** Cleans up timers and browser listeners (used by tests). */
  dispose(): void {
    this.disposed = true;
    this.clearRetryTimer();
    if (this.staffTimer !== null) {
      clearInterval(this.staffTimer);
      this.staffTimer = null;
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', this.handleOnline);
    }
    for (const entry of this.subscriptions) {
      entry.stopped = true;
      entry.inner?.();
      entry.inner = undefined;
    }
    this.subscriptions.clear();
  }
}

/** Creates a Firebase-backed database. */
export function createFirebaseDb(config: FirebaseConfig): FirebaseDb {
  return new FirebaseDb(config);
}
