import { useEffect, useState } from 'react';
import type { Db } from '../db/types';
import { isDemoMode } from '../db';

/**
 * Word lists for suggestions while typing (T19).
 * Lists live in the database at /events/{eventId}/wordLists/{listId} and are
 * entered at runtime by staff. No real list is stored in the repo.
 * A loaded list is kept in memory and in local storage so suggestions keep
 * working if the Wi-Fi drops.
 */

/** A word list as stored in the database. */
export interface WordList {
  label: string;
  words: string[];
}

/** Path of one word list, e.g. events/nye-2026/wordLists/feud. */
export function wordListPath(eventId: string, listId: string): string {
  return `events/${eventId}/wordLists/${listId}`;
}

/** local storage key for the cached copy of one word list. */
export function wordListCacheKey(eventId: string, listId: string): string {
  return `spot-games:wordList:${eventId}:${listId}`;
}

/**
 * Fake list used by tests and DEMO MODE only (at least 30 fruits).
 * Includes numbered entries so a leading number can be tested.
 */
export const DEMO_FRUIT_WORDS: readonly string[] = [
  'Apple',
  '1 Apple',
  '2 Apple',
  'Apricot',
  'Avocado',
  'Banana',
  'Blackberry',
  'Blueberry',
  'Cantaloupe',
  'Cherry',
  'Clementine',
  'Coconut',
  'Cranberry',
  'Date',
  'Fig',
  'Grape',
  'Grapefruit',
  'Guava',
  'Honeydew',
  'Kiwi',
  'Lemon',
  'Lime',
  'Lychee',
  'Mandarin',
  'Mango',
  'Nectarine',
  'Orange',
  'Papaya',
  'Passion Fruit',
  'Peach',
  'Pear',
  'Pineapple',
  'Plum',
  'Pomegranate',
  'Raspberry',
  'Strawberry',
  'Tangerine',
  'Watermelon',
  'Green Apple',
];

/** Fake list used by tests and DEMO MODE only. */
export const DEMO_WORD_LIST: WordList = { label: 'Demo fruits', words: [...DEMO_FRUIT_WORDS] };

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Turns a stored value (array, or object with numeric keys) into clean words. */
function toWords(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'object' && value !== null
      ? Object.keys(value as Record<string, unknown>)
          .sort((a, b) => Number(a) - Number(b))
          .map((k) => (value as Record<string, unknown>)[k])
      : [];
  return raw.filter((w): w is string => typeof w === 'string' && w.trim() !== '').map((w) => w.trim());
}

/** Normalizes a stored value into a WordList, or null if it holds no words. */
export function parseWordList(value: unknown): WordList | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as { label?: unknown; words?: unknown };
  const words = toWords(record.words);
  if (words.length === 0) return null;
  return { label: typeof record.label === 'string' ? record.label : '', words };
}

const memoryCache = new Map<string, WordList>();

/** Clears the in-memory cache (used by tests). */
export function clearWordListMemoryCache(): void {
  memoryCache.clear();
}

/** Returns the cached copy of a list (memory first, then local storage), or null. */
export function readCachedWordList(
  eventId: string,
  listId: string,
  storage: StorageLike | null = defaultStorage(),
): WordList | null {
  const key = wordListCacheKey(eventId, listId);
  const inMemory = memoryCache.get(key);
  if (inMemory) return inMemory;
  if (!storage) return null;
  try {
    const text = storage.getItem(key);
    const parsed = text ? parseWordList(JSON.parse(text)) : null;
    if (parsed) memoryCache.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(eventId: string, listId: string, list: WordList, storage: StorageLike | null): void {
  const key = wordListCacheKey(eventId, listId);
  memoryCache.set(key, list);
  try {
    storage?.setItem(key, JSON.stringify(list));
  } catch {
    // Storage full or blocked: the in-memory copy still works.
  }
}

export interface WordListOptions {
  storage?: StorageLike | null;
  /** Use the fake fruit list when nothing is stored (defaults to DEMO MODE). */
  demo?: boolean;
}

/**
 * Loads one word list once. On success the list is cached in memory and local
 * storage. If the database cannot be read (for example offline), the cached
 * copy is returned. In DEMO MODE the fake fruit list is used when nothing is stored.
 */
export async function loadWordList(
  db: Pick<Db, 'get'>,
  eventId: string,
  listId: string,
  options: WordListOptions = {},
): Promise<WordList | null> {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const demo = options.demo ?? isDemoMode;
  try {
    const list = parseWordList(await db.get<unknown>(wordListPath(eventId, listId)));
    if (list) {
      writeCache(eventId, listId, list, storage);
      return list;
    }
    return readCachedWordList(eventId, listId, storage) ?? (demo ? DEMO_WORD_LIST : null);
  } catch {
    return readCachedWordList(eventId, listId, storage) ?? (demo ? DEMO_WORD_LIST : null);
  }
}

/** Saves one word list to the database and updates the local cache. */
export async function saveWordList(
  db: Pick<Db, 'set'>,
  eventId: string,
  listId: string,
  list: WordList,
  options: WordListOptions = {},
): Promise<void> {
  const clean: WordList = { label: list.label, words: toWords(list.words) };
  await db.set(wordListPath(eventId, listId), clean);
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  writeCache(eventId, listId, clean, storage);
}

export interface UseWordListResult {
  list: WordList | null;
  words: string[];
  loaded: boolean;
}

/**
 * Loads one word list once (when the component using it opens) and keeps it.
 * Shows the cached copy right away, then the database copy when it arrives.
 */
export function useWordList(
  db: Pick<Db, 'get'>,
  eventId: string,
  listId: string,
  options: WordListOptions = {},
): UseWordListResult {
  const key = wordListCacheKey(eventId, listId);
  const [state, setState] = useState<{ key: string; list: WordList | null; loaded: boolean }>(() => ({
    key,
    list: readCachedWordList(eventId, listId, options.storage === undefined ? defaultStorage() : options.storage),
    loaded: false,
  }));

  const storage = options.storage;
  const demo = options.demo;
  useEffect(() => {
    let active = true;
    loadWordList(db, eventId, listId, { storage, demo }).then((list) => {
      if (active) setState({ key, list, loaded: true });
    });
    return () => {
      active = false;
    };
  }, [db, eventId, listId, key, storage, demo]);

  const current = state.key === key ? state : { list: readCachedWordList(eventId, listId), loaded: false };
  return { list: current.list, words: current.list?.words ?? [], loaded: current.loaded };
}
