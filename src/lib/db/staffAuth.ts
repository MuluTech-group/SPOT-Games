import { useEffect, useState } from 'react';
import { db, isDemoMode } from './index';
import type { FirebaseDb } from './firebaseDb';
import { eventPath } from './event';

type Env = Record<string, string | boolean | undefined>;

/** Minimum length of the staff password (Firebase requires at least 6 characters). */
export const MIN_STAFF_PASSWORD_LENGTH = 6;

/** The shared staff account email from VITE_STAFF_EMAIL, or '' when not set. */
export function readStaffEmail(env: Env): string {
  const value = env.VITE_STAFF_EMAIL;
  return typeof value === 'string' ? value.trim() : '';
}

/** The shared staff account email ('' when VITE_STAFF_EMAIL is not set). */
export const STAFF_EMAIL = readStaffEmail(import.meta.env as unknown as Env);

function firebaseDb(): FirebaseDb | null {
  const candidate = db as unknown as Partial<FirebaseDb>;
  return typeof candidate.signInStaff === 'function' ? (db as unknown as FirebaseDb) : null;
}

/**
 * True when the PIN gate signs in to the shared staff account: VITE_STAFF_EMAIL is
 * set and the app is not in DEMO MODE. Otherwise the PIN gate works as before.
 */
export function isStaffMode(): boolean {
  return STAFF_EMAIL !== '' && !isDemoMode && firebaseDb() !== null;
}

/** True when this device is signed in to the staff account. */
export function isStaffSignedIn(): boolean {
  return firebaseDb()?.isStaffSignedIn() ?? false;
}

/**
 * Removes the old staff PIN hash from settings. Anyone signed in (even anonymously)
 * can read settings, so the hash must not stay there once staff sign-in is on.
 * Does nothing when there is no hash. Never throws.
 */
export async function removeStoredPinHash(): Promise<void> {
  try {
    const path = eventPath('settings/staffPinHash');
    const stored = await db.get<unknown>(path);
    if (stored === null || stored === undefined || stored === '') return;
    await db.set<null>(path, null);
  } catch {
    // Not fatal: the next staff sign-in tries again.
  }
}

/** Signs in to the staff account with the typed PIN as the password. */
export async function signInStaff(pin: string): Promise<void> {
  const fdb = firebaseDb();
  if (!fdb) throw new Error('Staff sign-in is not available.');
  await fdb.signInStaff(STAFF_EMAIL, pin);
  await removeStoredPinHash();
}

/** Signs out the staff account and returns this device to an anonymous visitor. */
export async function lockStaffDevice(): Promise<void> {
  await firebaseDb()?.lockStaff();
}

/** Live staff sign-in state of this device. */
export function useStaffSignedIn(): boolean {
  const [staff, setStaff] = useState<boolean>(() => isStaffSignedIn());
  useEffect(() => {
    const fdb = firebaseDb();
    if (!fdb) return;
    return fdb.subscribeStaff(setStaff);
  }, []);
  return staff;
}
