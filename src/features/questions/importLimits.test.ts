import { describe, expect, it } from 'vitest';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { FAKE_EMOJI_QUESTIONS } from '../emoji-host/emojiData';
import { FAKE_FEUD_QUESTIONS } from '../family-feud-host/feudData';
import { backupText, buildBackup, parseBackup, restoreBackup } from '../event-tools/backup';
import { exportFeud, importFeud, parseFeudImport, validateFeudQuestion } from './feudBoardData';
import { FAKE_VERSES } from '../verse-panel/verseData';
import { exportEmoji, importEmoji, parseEmojiImport } from './questionsData';
import { exportVerses, importVerses, parseVerseImport } from './verseBoardData';

// T51 (#120): imports and the backup restore use the same checks as the question editor.
// All questions here are fake.

const EVENT = 'import-limits-test';

function feudFile(overrides: Record<string, unknown> = {}, answers: unknown[] = [{ text: 'Fake one', aliases: [] }, { text: 'Fake two', aliases: [], points: 4 }]) {
  return JSON.stringify({
    questions: [{ id: 'fake-f1', text: 'Name a fake thing', order: 1, ready: true, multiplier: 1, wordList: null, answers, offBoard: [], ...overrides }],
    wordLists: {},
  });
}

async function storedFeud(db: ReturnType<typeof createMemoryDb>) {
  return db.get('events/' + EVENT + '/content/feud');
}

describe('T51 Family Feud import: multiplier', () => {
  for (const bad of [0, 7, 1.5, '2', 'three', -1, 4, true]) {
    it('refuses multiplier ' + JSON.stringify(bad) + ' and names the question and field', () => {
      const r = parseFeudImport(feudFile({ multiplier: bad }));
      expect(r.ok).toBe(false);
      expect(r.questions).toEqual([]);
      expect(r.errors.join(' ')).toContain('Question 1 ("fake-f1")');
      expect(r.errors.join(' ')).toContain('multiplier');
    });
  }

  for (const good of [1, 2, 3]) {
    it('accepts multiplier ' + good, () => {
      const r = parseFeudImport(feudFile({ multiplier: good }));
      expect(r.ok).toBe(true);
      expect(r.questions[0].multiplier).toBe(good);
    });
  }

  it('a missing multiplier still means 1', () => {
    const file = JSON.parse(feudFile()) as { questions: Record<string, unknown>[] };
    delete file.questions[0].multiplier;
    const r = parseFeudImport(JSON.stringify(file));
    expect(r.ok).toBe(true);
    expect(r.questions[0].multiplier).toBe(1);
  });

  it('a bad question refuses the whole file and nothing changes', async () => {
    const db = createMemoryDb();
    const good = parseFeudImport(feudFile({ multiplier: 2 }));
    expect((await importFeud(db, EVENT, good)).ok).toBe(true);
    const before = await storedFeud(db);
    const mixed = JSON.parse(feudFile()) as { questions: Record<string, unknown>[] };
    mixed.questions.push({ ...mixed.questions[0], id: 'fake-f2', multiplier: 7 });
    const r = parseFeudImport(JSON.stringify(mixed));
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('Question 2 ("fake-f2")');
    expect(await storedFeud(db)).toEqual(before);
  });

  it('the editor refuses the same multipliers', () => {
    const base = { id: 'fake-f1', text: 'Name a fake thing', order: 1, ready: true, wordList: null, answers: [{ text: 'Fake one', aliases: [] }], offBoard: [] };
    for (const bad of [0, 7, 1.5]) expect(validateFeudQuestion({ ...base, multiplier: bad }, []).join(' ')).toContain('multiplier');
    for (const good of [1, 2, 3]) expect(validateFeudQuestion({ ...base, multiplier: good }, [])).toEqual([]);
  });
});

describe('T51 Family Feud import: every editor limit', () => {
  it('refuses negative or non-number answer points, like the editor', () => {
    for (const p of [-1, 'five', true]) {
      const r = parseFeudImport(feudFile({}, [{ text: 'Fake one', aliases: [], points: p }]));
      expect(r.ok).toBe(false);
      expect(r.errors.join(' ')).toContain('points');
      expect(r.errors.join(' ')).toContain('answer 1');
    }
    expect(parseFeudImport(feudFile({}, [{ text: 'Fake one', aliases: [], points: 0 }])).ok).toBe(true);
  });

  it('refuses a question with no answers, like the editor', () => {
    const r = parseFeudImport(feudFile({}, []));
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('at least one answer');
  });

  it('refuses a question without text and an id with an invalid character, like the editor', () => {
    expect(parseFeudImport(feudFile({ text: '  ' })).ok).toBe(false);
    expect(parseFeudImport(feudFile({ id: 'bad.id' })).ok).toBe(false);
  });

  it('more than 10 answers is only a warning in the editor, so the import accepts it', () => {
    const answers = Array.from({ length: 12 }, (_, i) => ({ text: 'Fake answer ' + (i + 1), aliases: [] }));
    expect(parseFeudImport(feudFile({}, answers)).ok).toBe(true);
  });
});

describe('T51 existing good files still import unchanged', () => {
  it('the bundled fake Family Feud questions import and export back the same', async () => {
    const db = createMemoryDb();
    const file = JSON.stringify({ questions: Object.entries(FAKE_FEUD_QUESTIONS).map(([id, q]) => ({ id, ...q })) });
    const parsed = parseFeudImport(file);
    expect(parsed.ok).toBe(true);
    expect((await importFeud(db, EVENT, parsed)).ok).toBe(true);
    const stored = (await storedFeud(db)) as Record<string, { multiplier: number }>;
    expect(stored['fake-feud-1'].multiplier).toBe(1);
    expect(stored['fake-feud-2'].multiplier).toBe(2);
    const again = parseFeudImport(exportFeud(parsed.questions, {}));
    expect(again.ok).toBe(true);
  });

  it('the bundled fake emoji questions import and export back the same', async () => {
    const db = createMemoryDb();
    const parsed = parseEmojiImport(JSON.stringify(FAKE_EMOJI_QUESTIONS));
    expect(parsed.ok).toBe(true);
    expect((await importEmoji(db, EVENT, parsed.questions)).ok).toBe(true);
    const stored = await db.get<unknown[]>('events/' + EVENT + '/content/emoji');
    expect(JSON.parse(exportEmoji(stored as never))).toEqual(FAKE_EMOJI_QUESTIONS);
  });

  it('a good verse list imports unchanged', async () => {
    const db = createMemoryDb();
    const parsed = parseVerseImport(JSON.stringify(FAKE_VERSES));
    expect(parsed.ok).toBe(true);
    expect((await importVerses(db, EVENT, parsed)).ok).toBe(true);
    expect(JSON.parse(exportVerses(parsed.verses))).toEqual(FAKE_VERSES);
  });
});

describe('T51 emoji and verse imports use the editor checks', () => {
  it('emoji: refuses a bad level, empty emojis, wrong option count and a bad answer', () => {
    const q = { ...FAKE_EMOJI_QUESTIONS[0] };
    expect(parseEmojiImport(JSON.stringify([{ ...q, level: 'impossible' }])).ok).toBe(false);
    expect(parseEmojiImport(JSON.stringify([{ ...q, emojis: '' }])).ok).toBe(false);
    expect(parseEmojiImport(JSON.stringify([{ ...q, options: { A: 'a', B: 'b', C: 'c' } }])).ok).toBe(false);
    expect(parseEmojiImport(JSON.stringify([{ ...q, answer: 'E' }])).ok).toBe(false);
  });

  it('verse: refuses a verse without text or reference, and names the verse', () => {
    const r = parseVerseImport(JSON.stringify([{ ...FAKE_VERSES[0], text: '' }]));
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('Verse 1');
    expect(parseVerseImport(JSON.stringify([{ ...FAKE_VERSES[0], book: 'Fake' }])).ok).toBe(false);
  });
});

describe('T51 backup restore checks questions like the editor', () => {
  const content = {
    emoji: FAKE_EMOJI_QUESTIONS,
    feud: FAKE_FEUD_QUESTIONS,
    verse: FAKE_VERSES,
  };

  function backupWith(c: unknown) {
    return backupText(buildBackup({ content: c, settings: { name: 'Fake night' } } as Record<string, unknown>, 1_000));
  }

  it('a backup with good questions is accepted', () => {
    expect(parseBackup(backupWith(content)).ok).toBe(true);
  });

  it('a backup with a Family Feud multiplier of 7 is refused and names the question and field', () => {
    const bad = { ...content, feud: { ...FAKE_FEUD_QUESTIONS, 'fake-feud-2': { ...FAKE_FEUD_QUESTIONS['fake-feud-2'], multiplier: 7 } } };
    const r = parseBackup(backupWith(bad));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('Nothing was changed.');
    expect(r.error).toContain('fake-feud-2');
    expect(r.error).toContain('multiplier');
  });

  it('a refused backup changes nothing on restore', async () => {
    const db = createMemoryDb();
    await db.set('events/' + EVENT, { content, teams: { t1: { name: 'Fake team' } } });
    const before = await db.get('events/' + EVENT);
    const bad = buildBackup({ content: { ...content, feud: { f: { text: 'Fake?', multiplier: 7, answers: [{ text: 'a' }] } } } }, 1);
    await expect(restoreBackup(db, EVENT, bad, 2_000)).rejects.toThrow('Nothing was changed.');
    expect(await db.get('events/' + EVENT)).toEqual(before);
  });

  it('refuses backup emoji and verse questions the editor would refuse', () => {
    expect(parseBackup(backupWith({ ...content, emoji: [{ ...FAKE_EMOJI_QUESTIONS[0], level: 'impossible' }] })).ok).toBe(false);
    expect(parseBackup(backupWith({ ...content, verse: [{ ...FAKE_VERSES[0], text: '' }] })).ok).toBe(false);
    expect(parseBackup(backupWith({ ...content, verse: [FAKE_VERSES[0], FAKE_VERSES[0]] })).ok).toBe(false);
  });

  it('still accepts a backup with the single verse of an earlier version', () => {
    expect(parseBackup(backupWith({ ...content, verse: { reference: 'Fake 1:1', text: 'fake' } })).ok).toBe(true);
  });

  it('a backup without questions is still accepted', () => {
    expect(parseBackup(backupWith(undefined)).ok).toBe(true);
    expect(parseBackup(backupWith({})).ok).toBe(true);
  });
});
