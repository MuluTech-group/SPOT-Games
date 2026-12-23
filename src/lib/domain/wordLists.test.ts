import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryDb } from '../db/memoryDb';
import {
  DEMO_WORD_LIST,
  clearWordListMemoryCache,
  loadWordList,
  parseWordList,
  readCachedWordList,
  saveWordList,
  wordListPath,
} from './wordLists';

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

const fake = { label: 'Fake fruits', words: [...DEMO_WORD_LIST.words] };

beforeEach(() => clearWordListMemoryCache());

describe('wordLists', () => {
  it('uses the path /events/{eventId}/wordLists/{listId}', () => {
    expect(wordListPath('e1', 'fruits')).toBe('events/e1/wordLists/fruits');
  });

  it('saves and loads a list', async () => {
    const db = createMemoryDb();
    const storage = fakeStorage();
    await saveWordList(db, 'e1', 'fruits', fake, { storage });
    expect(await db.get('events/e1/wordLists/fruits')).toEqual(fake);
    clearWordListMemoryCache();
    expect(await loadWordList(db, 'e1', 'fruits', { storage, demo: false })).toEqual(fake);
  });

  it('reads words stored as an object with numeric keys', () => {
    expect(parseWordList({ label: 'x', words: { 0: 'Apple', 1: 'Pear' } })).toEqual({
      label: 'x',
      words: ['Apple', 'Pear'],
    });
    expect(parseWordList(null)).toBeNull();
  });

  it('caches a loaded list in memory and storage', async () => {
    const db = createMemoryDb();
    const storage = fakeStorage();
    await db.set('events/e1/wordLists/fruits', fake);
    await loadWordList(db, 'e1', 'fruits', { storage, demo: false });
    clearWordListMemoryCache();
    expect(readCachedWordList('e1', 'fruits', storage)).toEqual(fake);
  });

  it('still works offline after the list was loaded once', async () => {
    const db = createMemoryDb();
    const storage = fakeStorage();
    await db.set('events/e1/wordLists/fruits', fake);
    expect(await loadWordList(db, 'e1', 'fruits', { storage, demo: false })).toEqual(fake);

    // Simulate a new page load with no network: memory is empty and the db fails.
    clearWordListMemoryCache();
    const offlineDb = { get: () => Promise.reject(new Error('offline')) };
    expect(await loadWordList(offlineDb, 'e1', 'fruits', { storage, demo: false })).toEqual(fake);
  });

  it('returns null offline when the list was never loaded', async () => {
    const storage = fakeStorage();
    const offlineDb = { get: () => Promise.reject(new Error('offline')) };
    expect(await loadWordList(offlineDb, 'e1', 'fruits', { storage, demo: false })).toBeNull();
  });

  it('uses the fake fruit list in DEMO MODE when nothing is stored', async () => {
    const db = createMemoryDb();
    const list = await loadWordList(db, 'e1', 'fruits', { storage: fakeStorage(), demo: true });
    expect(list).toEqual(DEMO_WORD_LIST);
    expect(list!.words.length).toBeGreaterThanOrEqual(30);
  });
});
