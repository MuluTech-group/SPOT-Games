import type { Db, DbListener, TransactionResult, TransactionUpdater, Unsubscribe, UpdateValues } from './types';
import { clone, normalizePath, splitPath } from './paths';

type Json = unknown;

/**
 * Stores a value the way Firebase Realtime Database does: keys whose value is null or
 * undefined are dropped, and objects or arrays left with no children are removed too.
 * Returns null when nothing is left (which deletes the location).
 */
export function toFirebaseShape(value: Json): Json {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    const kept: [number, Json][] = [];
    value.forEach((v, i) => {
      const c = toFirebaseShape(v);
      if (c !== null) kept.push([i, c]);
    });
    if (kept.length === 0) return null;
    // Dense from 0: the SDK hands it back as an array. With gaps it comes back as an object keyed by index.
    if (kept.every(([i], n) => i === n)) return kept.map(([, c]) => c);
    return Object.fromEntries(kept.map(([i, c]) => [String(i), c]));
  }
  if (typeof value === 'object') {
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(value as Record<string, Json>)) {
      const c = toFirebaseShape(v);
      if (c !== null) out[k] = c;
    }
    return Object.keys(out).length === 0 ? null : out;
  }
  return value;
}

function isObject(value: Json): value is Record<string, Json> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * In-memory Db used in tests and in DEMO MODE (no Firebase env vars).
 * Data lives only in this browser tab / process and is never saved.
 */
export class MemoryDb implements Db {
  private root: Json = null;
  private listeners = new Map<string, Set<DbListener<unknown>>>();
  private connectionListeners = new Set<(online: boolean) => void>();
  private errorListeners = new Set<(unreachable: boolean) => void>();
  private online = true;
  private dataError = false;
  private pushCounter = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private timeOffset = 0;

  constructor(initial?: unknown) {
    if (initial !== undefined) this.root = toFirebaseShape(clone(initial));
  }

  private read(path: string): Json {
    let node: Json = this.root;
    for (const segment of splitPath(path)) {
      if (Array.isArray(node)) {
        const index = Number(segment);
        if (!Number.isInteger(index) || index < 0 || index >= node.length) return null;
        node = node[index];
      } else if (isObject(node)) {
        if (!(segment in node)) return null;
        node = node[segment];
      } else {
        return null;
      }
    }
    return node === undefined ? null : node;
  }

  private write(path: string, value: Json): void {
    const segments = splitPath(path);
    const clean = toFirebaseShape(clone(value));
    if (segments.length === 0) {
      this.root = clean;
      return;
    }
    if (!isObject(this.root) && !Array.isArray(this.root)) this.root = {};
    let node = this.root as Record<string, Json>;
    for (let i = 0; i < segments.length - 1; i++) {
      const key = segments[i];
      const child = node[key];
      if (!isObject(child) && !Array.isArray(child)) node[key] = {};
      node = node[key] as Record<string, Json>;
    }
    const last = segments[segments.length - 1];
    if (clean === null) delete node[last];
    else node[last] = clean;
  }

  private notify(): void {
    for (const [path, set] of this.listeners) {
      const value = clone(this.read(path));
      for (const listener of set) listener(value);
    }
  }

  async get<T>(path: string): Promise<T | null> {
    return clone(this.read(path)) as T | null;
  }

  async set<T>(path: string, value: T): Promise<void> {
    this.write(path, value);
    this.notify();
  }

  async update(path: string, values: UpdateValues): Promise<void> {
    for (const [childPath, value] of Object.entries(values)) {
      const full = normalizePath(path + '/' + childPath);
      this.write(full, value);
    }
    this.notify();
  }

  async push<T>(path: string, value: T): Promise<string> {
    this.pushCounter += 1;
    const key = `-demo${Date.now().toString(36)}${this.pushCounter.toString(36).padStart(4, '0')}`;
    this.write(normalizePath(path) + '/' + key, value);
    this.notify();
    return key;
  }

  subscribe<T>(path: string, listener: DbListener<T>): Unsubscribe {
    const key = normalizePath(path);
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    const wrapped = listener as DbListener<unknown>;
    set.add(wrapped);
    listener(clone(this.read(path)) as T | null);
    return () => {
      set.delete(wrapped);
      if (set.size === 0) this.listeners.delete(key);
    };
  }

  runTransaction<T>(path: string, updater: TransactionUpdater<T>): Promise<TransactionResult<T>> {
    // Serialize transactions so concurrent calls see each other's results.
    const run = this.queue.then(() => {
      const current = clone(this.read(path)) as T | null;
      const next = updater(current);
      if (next === undefined) return { committed: false, value: current };
      this.write(path, next);
      this.notify();
      return { committed: true, value: clone(next) as T | null };
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  subscribeConnection(listener: (online: boolean) => void): Unsubscribe {
    this.connectionListeners.add(listener);
    listener(this.online && !this.dataError);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  subscribeError(listener: (unreachable: boolean) => void): Unsubscribe {
    this.errorListeners.add(listener);
    listener(this.dataError);
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  /** Shared clock: Date.now() plus the offset set with {@link setTimeOffset}. */
  now(): number {
    return Date.now() + this.timeOffset;
  }

  /**
   * Test helper: pretend this device's clock differs from the server clock.
   * offsetMs is added to Date.now(), e.g. -120000 for a phone 2 minutes fast.
   */
  setTimeOffset(offsetMs: number): void {
    this.timeOffset = offsetMs;
  }

  /** Test helper: simulate going offline/online. */
  setOnline(online: boolean): void {
    this.online = online;
    for (const listener of this.connectionListeners) listener(this.online && !this.dataError);
  }

  /** Test helper: simulate database unreachable state (e.g. failed sign-in). */
  setDataError(unreachable: boolean): void {
    this.dataError = unreachable;
    for (const listener of this.errorListeners) listener(unreachable);
    for (const listener of this.connectionListeners) listener(this.online && !this.dataError);
  }
}

/** Creates a new in-memory database, optionally pre-filled with data. */
export function createMemoryDb(initial?: unknown): MemoryDb {
  return new MemoryDb(initial);
}
