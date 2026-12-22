import type { Db } from './types';
import { createMemoryDb } from './memoryDb';
import { createFirebaseDb, type FirebaseConfig } from './firebaseDb';

export type { Db, DbListener, Unsubscribe, UpdateValues, TransactionUpdater, TransactionResult } from './types';
export { MemoryDb, createMemoryDb } from './memoryDb';
export { DEFAULT_EVENT_ID, EVENT_ID, readEventId, eventPath } from './event';
export { FirebaseDb, createFirebaseDb, type FirebaseConfig } from './firebaseDb';

type Env = Record<string, string | boolean | undefined>;

/** Reads the Firebase config from env vars, or null if required values are missing. */
export function readFirebaseConfig(env: Env): FirebaseConfig | null {
  const apiKey = env.VITE_FIREBASE_API_KEY;
  const databaseURL = env.VITE_FIREBASE_DATABASE_URL;
  const projectId = env.VITE_FIREBASE_PROJECT_ID;
  const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN;
  if (typeof apiKey !== 'string' || !apiKey.trim()) return null;
  if (typeof databaseURL !== 'string' || !databaseURL.trim()) return null;
  if (typeof projectId !== 'string' || !projectId.trim()) return null;
  return {
    apiKey: apiKey.trim(),
    databaseURL: databaseURL.trim(),
    projectId: projectId.trim(),
    authDomain: typeof authDomain === 'string' && authDomain.trim() ? authDomain.trim() : undefined,
  };
}

const env = import.meta.env as unknown as Env;

const firebaseConfig = readFirebaseConfig(env);

/** True when no Firebase env vars are set: the app uses the in-memory db. */
export const isDemoMode = firebaseConfig === null;

/** The app-wide database: Firebase when configured, otherwise in-memory. */
export const db: Db = firebaseConfig ? createFirebaseDb(firebaseConfig) : createMemoryDb();
