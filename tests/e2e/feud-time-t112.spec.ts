import type { Locator, Page } from '@playwright/test';
import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';
import { FEUD, pressUntil } from './part2-helpers';

async function expectUncut(page: Page, timer: Locator, projector: boolean) {
  await timer.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(async () =>
      timer.evaluate((el, needViewportHeight) => {
        const problems: string[] = [];
        const r = el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) problems.push('timer is not visible');
        if (r.left < -1 || r.right > window.innerWidth + 1) problems.push('timer is outside the viewport sideways');
        if (needViewportHeight && (r.top < -1 || r.bottom > window.innerHeight + 1)) problems.push('timer is outside the projector');
        if (text.left < r.left - 1 || text.right > r.right + 1) {
          problems.push('timer text is outside its box');
        }
        // The line box uses line-height 1; compare the drawn digits with the height of the box.
        const style = getComputedStyle(el);
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
        const glyphs = ctx.measureText(el.textContent ?? '');
        if (glyphs.actualBoundingBoxAscent + glyphs.actualBoundingBoxDescent > r.height + 1) {
          problems.push('timer digits are taller than their box');
        }
        const title = document.querySelector('.feud-screen > h1');
        if (needViewportHeight && title) {
          const t = title.getBoundingClientRect();
          const overlapX = Math.min(t.right, r.right) - Math.max(t.left, r.left);
          const overlapY = Math.min(t.bottom, r.bottom) - Math.max(t.top, r.top);
          if (overlapX > 1 && overlapY > 1) problems.push('timer overlaps the title');
        }
        const tops = Array.from(range.getClientRects()).filter((x) => x.width > 0).map((x) => x.top);
        if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 2) problems.push('timer text wraps');
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth) problems.push('page scrolls sideways');
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const hit = document.elementFromPoint(x, y);
        if (!hit || !(hit === el || el.contains(hit))) problems.push('timer is covered');
        return problems;
      }, projector),
    )
    .toEqual([]);
}

test('T112: Family Feud defaults to 200 seconds and its timer fits projectors and phones', async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 2);
  await dbPut(ev(eventId, 'settings/timers'), null);
  await dbPut(ev(eventId, 'content/feud'), Object.fromEntries(FEUD.map((q) => [q.id, q])));

  const host = await openDevice(browser, eventId, '/host/family-feud', { errors });
  await staffSignIn(host);
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  await staffSignIn(screen);
  const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });

  await host.getByTestId('feud-main-button').click();
  await expect(host.getByTestId('feud-status')).toHaveText('shown', { timeout: 20_000 });
  await pressUntil(host, 'feud-main-button', 'feud-status', 'open');
  const game = await dbGet<{ opensAt: number; endsAt: number }>(ev(eventId, 'games/family-feud'));
  expect(game.endsAt - game.opensAt).toBe(200_000);

  const big = screen.getByTestId('big-timer-number');
  await expect(big).toHaveText(/^(200|19\d)$/);
  for (const size of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
  ]) {
    await screen.setViewportSize(size);
    for (const theme of ['light', 'dark']) {
      await dbPut(ev(eventId, 'display/theme'), theme);
      await expect.poll(() => screen.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      const start = Date.now();
      await dbPut(ev(eventId, 'games/family-feud/endsAt'), start + 200_000);
      await dbPut(ev(eventId, 'games/family-feud/opensAt'), start);
      await expect(big).toHaveText(/^(200|19[0-9])$/);
      await expectUncut(screen, big, true);
      if (theme === 'light') {
        await screen.screenshot({ path: testInfo.outputPath('projector-' + size.width + 'x' + size.height + '.png') });
      }
    }
  }

  await dbPut(ev(eventId, 'display/theme'), 'light');
  const small = phone.getByTestId('feud-timer');
  for (const width of [360, 320]) {
    await phone.setViewportSize({ width, height: 740 });
    const start = Date.now();
    await dbPut(ev(eventId, 'games/family-feud/opensAt'), start);
    await dbPut(ev(eventId, 'games/family-feud/endsAt'), start + 200_000);
    await expect(small).toHaveText(/^(200|19\d) s$/);
    await expectUncut(phone, small, false);
    await phone.screenshot({ path: testInfo.outputPath('phone-' + width + '.png') });
  }

  const hostPhone = await host.context().newPage();
  await hostPhone.setViewportSize({ width: 360, height: 740 });
  await dbPut(ev(eventId, 'settings/timers/timers'), [
    { id: 'emoji', name: 'Emoji puzzle', seconds: 30 },
    { id: 'emoji-extreme', name: 'Emoji puzzle extreme', seconds: 60 },
    { id: 'family-feud', name: 'Family Feud', seconds: 600 },
  ]);
  await hostPhone.goto('/host/ready?event=' + eventId);
  const ready = hostPhone.getByTestId('ready-check-feud-timer');
  await expect(ready).toHaveAttribute('data-level', 'yellow');
  await expect(ready).toContainText('Family Feud runs 600 seconds, which is more than 300 seconds.');
  expect(await hostPhone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});
