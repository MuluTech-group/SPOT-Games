import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { clearWordListMemoryCache, loadWordList } from '../../lib/domain/wordLists';
import { importFeud, parseFeudImport, type WordListMap } from './feudBoardData';
import { importVerses, parseVerseImport } from './verseBoardData';

// T128 (#320). All content below is generated fake data.
const EVENT = 'feud-import-t128';
const PATH = 'events/' + EVENT + '/wordLists';

const verse = { label: 'Bible words', words: ['fake Verse', 'fake another'] };
const oldList = { label: 'Fake old list', words: ['fake old'] };
const keptList = { label: 'Fake shared list', words: ['fake before'] };
const newLists: WordListMap = {
  'fake-shared': { label: 'Fake shared list', words: ['fake after'] },
  'fake-new': { label: 'Fake new list', words: ['fake apple', 'fake pear'] },
};

let db: Db;

beforeEach(async () => {
  clearWordListMemoryCache();
  localStorage.clear();
  db = createMemoryDb();
  await db.set(PATH, { 'fake-old': oldList, 'fake-shared': keptList });
});

async function loadVerse() {
  const parsed = parseVerseImport(
    JSON.stringify({
      verses: [{ number: 1, book: 'Ruth', chapter: 1, verse: 1, text: 'fake verse words for this test only' }],
      wordLists: { verse: { words: verse.words } },
    }),
  );
  expect(parsed.errors).toEqual([]);
  expect((await importVerses(db, EVENT, parsed)).ok).toBe(true);
}

async function loadFeud(wordLists?: WordListMap) {
  const parsed = parseFeudImport(
    JSON.stringify({
      questions: [{ id: 'fake-q1', text: 'Name a fake thing', answers: ['fake apple'], wordList: 'fake-new' }],
      ...(wordLists ? { wordLists } : {}),
    }),
  );
  expect(parsed.errors).toEqual([]);
  expect((await importFeud(db, EVENT, parsed)).ok).toBe(true);
}

describe('Family Feud import keeps the verse word list (T128)', () => {
  it('verse first, then Family Feud: keeps the verse list and removes old Family Feud lists', async () => {
    await loadVerse();
    await loadFeud(newLists);
    expect(await db.get(PATH)).toEqual({ verse, ...newLists });
    clearWordListMemoryCache();
    localStorage.clear();
    expect(await loadWordList(db, EVENT, 'verse', { demo: false })).toEqual(verse);
  });

  it('Family Feud first, then verse: keeps both the verse list and the new Family Feud lists', async () => {
    await loadFeud(newLists);
    await loadVerse();
    expect(await db.get(PATH)).toEqual({ verse, ...newLists });
    // Importing Family Feud again must still keep the verse list.
    await loadFeud(newLists);
    expect(await db.get(PATH)).toEqual({ verse, ...newLists });
  });

  it('replaces the verse list when the Family Feud file has its own verse list', async () => {
    await loadVerse();
    const replacement = { label: 'Fake replacement', words: ['fake replacement word'] };
    await loadFeud({ ...newLists, verse: replacement });
    expect(await db.get(PATH)).toEqual({ verse: replacement, ...newLists });
  });

  it('an empty wordLists object removes every Family Feud list but keeps the verse list', async () => {
    await loadVerse();
    await loadFeud({});
    expect(await db.get(PATH)).toEqual({ verse });
  });

  it('removes lists with numeric ids and works when no verse list is saved', async () => {
    const numeric = { label: 'Fake numbered list', words: ['fake number'] };
    await db.set(PATH, { '0': numeric, '1': numeric });
    await loadFeud(newLists);
    expect(await db.get(PATH)).toEqual(newLists);
    await loadFeud({});
    expect((await db.get(PATH)) ?? {}).toEqual({});
    await loadFeud(newLists);
    expect(await db.get(PATH)).toEqual(newLists);
  });

  it('a file without wordLists keeps every saved list', async () => {
    await loadVerse();
    await loadFeud();
    expect(await db.get(PATH)).toEqual({ verse, 'fake-old': oldList, 'fake-shared': keptList });
  });
});
