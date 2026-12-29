/** Values passed to a multi-path update: child paths (may contain '/') to new values. */
export type UpdateValues = Record<string, unknown>;

/** Called with the current value whenever data at a subscribed path changes. */
export type DbListener<T> = (value: T | null) => void;

/** Stops a subscription. */
export type Unsubscribe = () => void;

/**
 * Transaction updater. Receives the current value at the path (null if none)
 * and returns the new value, or `undefined` to abort the transaction.
 */
export type TransactionUpdater<T> = (current: T | null) => T | undefined;

/** Result of {@link Db.runTransaction}. */
export interface TransactionResult<T> {
  committed: boolean;
  value: T | null;
}

/**
 * Storage interface used by all features. Paths are slash separated and
 * relative to the database root, e.g. `events/nye-2026/teams`.
 * Implemented by firebaseDb and memoryDb.
 */
export interface Db {
  /** Reads the value at a path, or null if it does not exist. */
  get<T>(path: string): Promise<T | null>;
  /** Replaces the value at a path. */
  set<T>(path: string, value: T): Promise<void>;
  /** Merges child values into the object at a path. */
  update(path: string, values: UpdateValues): Promise<void>;
  /** Adds a child with a unique key under a path and returns the new key. */
  push<T>(path: string, value: T): Promise<string>;
  /** Calls the listener with the current value and on every change. Returns an unsubscribe function. */
  subscribe<T>(path: string, listener: DbListener<T>, onRefused?: (error: unknown) => void): Unsubscribe;
  /** Atomically reads, transforms and writes the value at a path. */
  runTransaction<T>(path: string, updater: TransactionUpdater<T>): Promise<TransactionResult<T>>;
  /** Subscribes to the connection state (true = connected to the backend). */
  subscribeConnection(listener: (online: boolean) => void): Unsubscribe;
  /**
   * Optional: subscribes to whether the database is currently unreachable
   * (for example while anonymous sign-in is failing and retrying).
   */
  subscribeError?(listener: (unreachable: boolean) => void): Unsubscribe;
  /**
   * Current time in milliseconds since epoch on the shared server clock, so every
   * phone agrees on countdowns and deadlines even when its own clock is off.
   */
  now(): number;
}
