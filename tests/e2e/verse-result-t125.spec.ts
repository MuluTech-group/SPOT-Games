import type { Page } from '@playwright/test';
import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, ev } from './helpers';
import { contrastProblems } from './contrast';

// T125 (#314): the verse result card on the leader's phone. Fake verses only.
const VERSES = [
  { number: 1, book: 'Ruth', chapter: 1, verse: 1, text: 'fake verse words for the e2e test only' },
  {
    number: 2,
    book: 'Letter of Jeremiah',
    chapter: 1,
    verse: 20,
    text: 'other fake verse words for the e2e test only',
  },
];

async function answer(phone: Page, book: string, chapter: number, verse: number) {
  await phone.getByLabel('Book', { exact: true }).fill(book);
  await phone.getByLabel('Book', { exact: true }).blur();
  await phone.getByLabel('Chapter', { exact: true }).selectOption(String(chapter));
  await phone.getByLabel('Verse', { exact: true }).selectOption(String(verse));
  await phone.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(phone.getByTestId('verse-status')).toHaveText('Saved. You can still edit until Game 1 starts.');
}

async function look(phone: Page) {
  const card = phone.getByTestId('verse-result');
  return {
    cls: (await card.getAttribute('class')) ?? '',
    word: await card.getByTestId('verse-result-word').textContent(),
    points: await card.getByTestId('verse-result-points').textContent(),
    yours: await card.getByTestId('verse-your-reference').textContent(),
    correct: (await card.getByTestId('verse-right-reference').count())
      ? await card.getByTestId('verse-right-reference').textContent()
      : null,
    labels: await card.locator('.verse-result-label').allTextContents(),
  };
}

/** Layout and readability of one card at 360 px. */
async function checkCard(phone: Page, theme: string) {
  const card = phone.getByTestId('verse-result');
  await expect(phone.locator('html')).toHaveAttribute('data-theme', theme);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // The title, then the result with its points as the largest text, then the answers.
  const boxes = await card.evaluate((el) => {
    const box = (sel: string) => {
      const node = el.querySelector(sel)!;
      const r = node.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, size: parseFloat(getComputedStyle(node).fontSize) };
    };
    return {
      title: box('.verse-result-title'),
      outcome: box('.verse-result-outcome'),
      answers: box('.verse-result-answers'),
      label: box('.verse-result-label'),
      parts: [...el.querySelectorAll('.verse-result-answer')].map((n) => {
        const r = n.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      }),
    };
  });
  expect(boxes.title.bottom).toBeLessThanOrEqual(boxes.outcome.top + 1);
  expect(boxes.outcome.bottom).toBeLessThanOrEqual(boxes.answers.top + 1);
  expect(boxes.outcome.size).toBeGreaterThan(boxes.title.size);
  expect(boxes.outcome.size).toBeGreaterThan(boxes.label.size);
  // At 360 px the two answers are below each other.
  if (boxes.parts.length === 2) expect(boxes.parts[1].top).toBeGreaterThanOrEqual(boxes.parts[0].bottom - 1);
  expect(await contrastProblems(phone)).toEqual([]);
}

for (const theme of ['light', 'dark'] as const) {
  test(`verse result card on a leader phone at 360x740 in ${theme} (T125)`, async ({ browser, eventId }, testInfo) => {
    const errors: string[] = [];
    const teams = await seedTeams(eventId, 4);
    for (let i = 0; i < 4; i++) await dbPut(ev(eventId, 'teams/' + teams[i].id + '/packetNumber'), i < 3 ? 1 : 2);
    await dbPut(ev(eventId, 'content/verse'), VERSES);

    const host = await openDevice(browser, eventId, '/host/verse', { errors });
    await staffSignIn(host);
    const phones: Page[] = [];
    for (const t of teams) {
      const phone = await openDevice(browser, eventId, '/t/' + t.code, { width: 360, height: 740, errors });
      if (theme === 'dark') await phone.getByRole('button', { name: 'Switch to dark mode' }).click();
      await expect(phone.locator('html')).toHaveAttribute('data-theme', theme);
      phones.push(phone);
    }
    const [exact, close, wrong, none] = phones;

    await host.getByRole('button', { name: 'Open the verse', exact: true }).click();
    await expect(host.getByTestId('verse-game-status')).toContainText('Open');
    await answer(exact, 'Ruth', 1, 1);
    await answer(close, 'Ruth', 1, 4);
    await answer(wrong, 'Letter of Jeremiah', 1, 20); // The longest book name, and wrong for packet 1.
    // Team 4 sends nothing.

    // Before scoring, nothing about the correct answer is on a phone.
    for (const phone of phones) {
      await expect(phone.getByTestId('verse-status')).toBeVisible();
      await expect(phone.getByTestId('verse-result')).toHaveCount(0);
      await expect(phone.locator('body')).not.toContainText('Correct answer');
    }

    // Locked, but not scored yet: the host page finishes the scoring by itself, so this short moment
    // is checked in the unit test (verseResultT125.test.tsx).

    await host.getByRole('button', { name: 'Lock and score now', exact: true }).click();
    await host.getByRole('button', { name: 'Yes, lock it', exact: true }).click();
    await expect(host.getByTestId('verse-game-status')).toHaveText('Locked and scored.');

    await expect(exact.getByTestId('verse-result-word')).toHaveText('Correct!');
    expect(await look(exact)).toMatchObject({
      word: 'Correct!',
      points: '+10 points',
      yours: 'Ruth 1:1',
      correct: 'Ruth 1:1',
      labels: ['Your answer', 'Correct answer'],
    });
    expect((await look(exact)).cls).toContain('is-correct');
    expect(await look(close)).toMatchObject({ word: 'Close!', points: '+7 points', yours: 'Ruth 1:4', correct: 'Ruth 1:1' });
    expect((await look(close)).cls).toContain('is-close');
    expect(await look(wrong)).toMatchObject({
      word: 'Not correct',
      points: '+2 points',
      yours: 'Letter of Jeremiah 1:20',
      correct: 'Ruth 1:1',
    });
    expect((await look(wrong)).cls).toContain('is-neutral');
    expect(await look(none)).toMatchObject({ word: 'No answer', points: '+0 points', yours: 'No answer', correct: null });
    expect((await look(none)).cls).toContain('is-neutral');
    await expect(none.getByTestId('verse-result')).not.toContainText('Correct answer');
    await expect(none.getByTestId('verse-result')).not.toContainText('Letter of Jeremiah');
    for (const phone of phones) {
      await expect(phone.getByTestId('verse-result')).toHaveAttribute('role', 'status');
      expect((await look(phone)).cls).not.toMatch(/red/);
      await checkCard(phone, theme);
    }
    await wrong.getByTestId('verse-result').scrollIntoViewIfNeeded();
    await wrong.screenshot({ path: testInfo.outputPath(`verse-result-wrong-${theme}.png`) });

    // The host accepts the wrong answer: the card follows by itself, with the green color.
    const row = host.getByTestId('verse-answer').filter({ hasText: 'Letter of Jeremiah 1:20' });
    await row.getByRole('button', { name: 'Mark as correct', exact: true }).click();
    await expect(wrong.getByTestId('verse-result')).toHaveClass(/is-correct/);
    expect(await look(wrong)).toMatchObject({ word: 'Correct!', points: '+10 points' });
    await row.getByRole('button', { name: 'Mark as wrong', exact: true }).click();
    await expect(wrong.getByTestId('verse-result')).toHaveClass(/is-neutral/);
    expect(await look(wrong)).toMatchObject({ word: 'Not correct', points: '+2 points' });

    // With room, the two answers are beside each other.
    await close.setViewportSize({ width: 900, height: 740 });
    const parts = await close.locator('.verse-result-answer').evaluateAll((els) => els.map((n) => n.getBoundingClientRect().top));
    expect(parts).toHaveLength(2);
    expect(Math.abs(parts[0] - parts[1])).toBeLessThan(2);

    expect(errors, errors.join('\n')).toEqual([]);
  });
}
