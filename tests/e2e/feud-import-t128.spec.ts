import type { Page } from '@playwright/test';
import { test, expect, openDevice, staffSignIn, dbGet, dbPut, ev } from './helpers';
import { FEUD } from './part2-helpers';

// T128 (#320): importing Family Feud keeps the verse game's suggestion words. Fake data only.
const VERSE = { label: 'Bible words', words: ['fake Verse', 'fake another'] };
const OLD = { label: 'Fake old list', words: ['fake old'] };
const NEW = { label: 'Fake new list', words: ['fake apple', 'fake pear'] };

async function importVerse(page: Page, eventId: string) {
  await page.getByRole('tab', { name: 'Unscramble the verse' }).click();
  await page.locator('#qb-import-verse').fill(
    JSON.stringify({
      verses: [{ number: 1, book: 'Ruth', chapter: 1, verse: 1, text: 'fake verse words for the e2e test only' }],
      wordLists: { verse: { words: VERSE.words } },
    }),
  );
  const box = page.locator('#qb-import-verse').locator('xpath=..');
  await box.getByRole('button', { name: 'Check', exact: true }).click();
  await box.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.locator('#qb-import-verse')).toHaveValue('');
  await expect.poll(() => dbGet(ev(eventId, 'wordLists/verse'))).toEqual(VERSE);
}

async function importFamilyFeud(page: Page, wordLists: Record<string, unknown>) {
  await page.getByRole('tab', { name: 'Family Feud' }).click();
  await page.locator('#qb-import-feud').fill(JSON.stringify({ questions: FEUD, wordLists }));
  await page
    .locator('#qb-import-feud')
    .locator('xpath=..')
    .getByRole('button', { name: 'Import', exact: true })
    .click();
  await expect(page.locator('#qb-import-feud')).toHaveValue('');
}

for (const order of ['verse first', 'Family Feud first'] as const) {
  test('Family Feud import keeps the verse word list: ' + order + ' (T128)', async ({ browser, eventId }) => {
    const errors: string[] = [];
    await dbPut(ev(eventId, 'wordLists'), { 'fake-old': OLD, ...(order === 'Family Feud first' ? { verse: VERSE } : {}) });
    const host = await openDevice(browser, eventId, '/host/questions', { width: 360, height: 740, errors });
    await staffSignIn(host);

    if (order === 'verse first') {
      await importVerse(host, eventId);
      await importFamilyFeud(host, { 'fake-new': NEW });
    } else {
      await importFamilyFeud(host, { 'fake-new': NEW });
      await importVerse(host, eventId);
      await importFamilyFeud(host, { 'fake-new': NEW });
    }

    // The old Family Feud list is removed; the verse list and the new list stay.
    expect(await dbGet(ev(eventId, 'wordLists'))).toEqual({ verse: VERSE, 'fake-new': NEW });

    // A Family Feud file that names the verse list replaces it, as before.
    const replacement = { label: 'Fake replacement', words: ['fake replacement word'] };
    await importFamilyFeud(host, { 'fake-new': NEW, verse: replacement });
    expect(await dbGet(ev(eventId, 'wordLists'))).toEqual({ verse: replacement, 'fake-new': NEW });

    expect(errors).toEqual([]);
    await host.context().close();
  });
}
