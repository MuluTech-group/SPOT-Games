import { describe, expect, it } from 'vitest';
import { readEventId, readFirebaseConfig } from './index';

describe('db selection', () => {
  it('uses the in-memory db (demo mode) when Firebase env vars are missing', () => {
    expect(readFirebaseConfig({})).toBeNull();
    expect(readFirebaseConfig({ VITE_FIREBASE_API_KEY: 'k' })).toBeNull();
    expect(
      readFirebaseConfig({ VITE_FIREBASE_API_KEY: ' ', VITE_FIREBASE_DATABASE_URL: 'u', VITE_FIREBASE_PROJECT_ID: 'p' }),
    ).toBeNull();
  });

  it('uses Firebase when the required env vars are set', () => {
    expect(
      readFirebaseConfig({
        VITE_FIREBASE_API_KEY: 'k',
        VITE_FIREBASE_AUTH_DOMAIN: 'd',
        VITE_FIREBASE_DATABASE_URL: 'https://x.firebaseio.com',
        VITE_FIREBASE_PROJECT_ID: 'p',
      }),
    ).toEqual({ apiKey: 'k', authDomain: 'd', databaseURL: 'https://x.firebaseio.com', projectId: 'p' });
  });

  it('defaults the event id to nye-2026', () => {
    expect(readEventId({})).toBe('nye-2026');
    expect(readEventId({ VITE_EVENT_ID: 'nye-2027' })).toBe('nye-2027');
  });
});
