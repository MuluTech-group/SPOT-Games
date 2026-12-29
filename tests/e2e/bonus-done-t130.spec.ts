import type { Page } from '@playwright/test';
import { test, expect, openDevice, seedTeams, dbPut, ev } from './helpers';
import { contrastProblems } from './contrast';

// T130 (#322). Made-up questions and teams only.
const QUESTIONS = Array.from({ length: 2 }, (_, i) => ({
  question: 'Made-up question ' + (i + 1) + '?',
  choices: { A: 'Pick A', B: 'Pick B', C: 'Pick C', D: 'Pick D' },
}));
const SENT = 'Your answers are in. Watch the big screen.';
const SENDING = 'Sending your last answers. Keep this page open.';

/** The whole card and the practice label are on the 360x640 screen without scrolling. */
async function check(phone: Page, id: string, theme: 'light' | 'dark', practice: boolean) {
  const card = phone.getByTestId(id);
  await expect(card).toBeVisible();
  await expect(phone.locator('html')).toHaveAttribute('data-theme', theme);
  await phone.evaluate(() => document.fonts.ready);
  const practiceLabel = phone.getByTestId('bonus-panel').getByText('Practice, no points', { exact: true });
  if (practice) {
    await expect(practiceLabel).toBeVisible();
    const box = (await practiceLabel.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
  } else {
    await expect(practiceLabel).toHaveCount(0);
  }

  const layout = await phone.evaluate((testId) => {
    const el = document.querySelector<HTMLElement>('[data-testid="' + testId + '"]')!;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const clipped: string[] = [];
    for (const child of el.querySelectorAll('p, svg')) {
      const b = child.getBoundingClientRect();
      if (b.top < r.top - 1 || b.bottom > r.bottom + 1 || b.left < r.left - 1 || b.right > r.right + 1) {
        clipped.push(child.textContent || child.tagName);
      }
    }
    // No container between the card and the page may need scrolling to show the card.
    const scrolled: string[] = [];
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && p.scrollTop > 0) scrolled.push(p.className);
    }
    return {
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      right: r.right,
      bottom: r.bottom,
      background: cs.backgroundColor,
      clipped,
      scrolled,
      horizontal: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      innerHorizontal: el.scrollWidth - el.clientWidth,
      timerSize: parseFloat(getComputedStyle(el.querySelector('.bonus-panel-big') ?? el).fontSize),
    };
  }, id);
  expect(layout.x).toBeGreaterThanOrEqual(0);
  expect(layout.y).toBeGreaterThanOrEqual(0);
  expect(layout.right).toBeLessThanOrEqual(360);
  expect(layout.bottom).toBeLessThanOrEqual(640);
  expect(layout.horizontal).toBeLessThanOrEqual(0);
  expect(layout.innerHorizontal).toBeLessThanOrEqual(0);
  expect(layout.clipped).toEqual([]);
  expect(layout.scrolled).toEqual([]);

  const bodyBackground = await phone.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(layout.background).toBe(theme === 'dark' ? 'rgb(42, 47, 56)' : 'rgb(238, 237, 235)');
  expect(bodyBackground).toBe(theme === 'dark' ? 'rgb(18, 21, 26)' : 'rgb(251, 250, 248)');
  expect(await contrastProblems(phone)).toEqual([]);
  return layout;
}

for (const theme of ['light', 'dark'] as const) {
  for (const practice of [false, true]) {
    test('bonus early finish cards at 360x640, ' + theme + ', ' + (practice ? 'practice' : 'bonus round') + ' (T130)', async ({
      browser,
      eventId,
    }, testInfo) => {
      const errors: string[] = [];
      const teams = await seedTeams(eventId, 2);
      const now = Date.now();
      await dbPut(ev(eventId, 'games/bonus'), {
        status: 'running',
        roundId: 'r1',
        practice,
        teamIds: Object.fromEntries(teams.map((t) => [t.id, true])),
        onScreen: true,
        opensAt: now - 1000,
        endsAt: now + 120_000,
        questions: QUESTIONS,
        scores: {
          roundId: 'r1',
          teams: { [teams[0].id]: { right: 7, wrong: 8, score: 19, lastRightAt: now } },
        },
      });

      const phone = await openDevice(browser, eventId, '/t/' + teams[0].code, { width: 360, height: 640, errors });
      await phone.emulateMedia({ colorScheme: theme });
      const region = phone.getByTestId('bonus-panel-announcement');
      await expect(region).toHaveCount(1);
      const regionHandle = await region.elementHandle();

      await expect(phone.getByTestId('bonus-panel-question')).toHaveText('Made-up question 1?');
      await expect(phone.getByTestId('bonus-panel-timer')).toBeVisible();
      await phone.waitForTimeout(400);
      await phone.locator('[data-choice="A"]').click();
      await expect(phone.getByTestId('bonus-panel-question')).toHaveText('Made-up question 2?');
      await phone.waitForTimeout(400);

      // The last answer cannot be sent yet.
      await phone.context().setOffline(true);
      await phone.locator('[data-choice="B"]').click();
      const done = phone.getByTestId('bonus-panel-done');
      await expect(done).toContainText('All done!');
      await expect(done).toContainText(SENDING);
      const sending = await check(phone, 'bonus-panel-done', theme, practice);
      await phone.screenshot({ path: testInfo.outputPath('sending.png') });

      await phone.context().setOffline(false);
      await expect(done).toContainText(SENT);
      await expect(done.locator('[data-icon="check"]')).toBeVisible();
      await expect(phone.getByTestId('bonus-panel-timer')).toHaveCount(0);
      await expect(phone.getByTestId('bonus-panel').getByText(/^\d+ s$/)).toHaveCount(1);
      await expect(region).toHaveText('All done!');
      expect(await done.innerText()).not.toMatch(/right|wrong|score/i);
      const first = await check(phone, 'bonus-panel-done', theme, practice);
      expect(first.timerSize).toBeGreaterThanOrEqual(40);
      await phone.screenshot({ path: testInfo.outputPath('all-done.png') });

      await dbPut(ev(eventId, 'games/bonus/endsAt'), Date.now() - 100);
      await expect(phone.getByTestId('bonus-panel-time')).toContainText('Time!');
      await expect(region).toHaveText('Time!');
      const time = await check(phone, 'bonus-panel-time', theme, practice);
      await phone.screenshot({ path: testInfo.outputPath('time.png') });

      await dbPut(ev(eventId, 'games/bonus/status'), 'done');
      await expect(phone.getByTestId('bonus-panel-result')).toContainText('Your bonus score');
      await expect(region).toHaveText('Your bonus score');
      const result = await check(phone, 'bonus-panel-result', theme, practice);
      await phone.screenshot({ path: testInfo.outputPath('result.png') });

      for (const other of [sending, time, result]) {
        expect(Math.abs(other.width - first.width)).toBeLessThanOrEqual(1);
        expect(Math.abs(other.height - first.height)).toBeLessThanOrEqual(8);
        expect(Math.abs(other.x - first.x)).toBeLessThanOrEqual(1);
      }
      for (const other of [time, result]) expect(Math.abs(other.y - first.y)).toBeLessThanOrEqual(1);
      expect(await regionHandle!.evaluate((el) => el.isConnected)).toBe(true);
      expect(errors).toEqual([]);
    });
  }
}
