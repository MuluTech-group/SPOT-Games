import type { Page } from '@playwright/test';
import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, ev } from './helpers';

/** Problems with the puzzle: more than one line, cut off, or over something else. */
async function lineProblems(page: Page, testId: string, areaSelector: string) {
  return page.evaluate(
    ([id, area]) => {
      const out: string[] = [];
      const el = document.querySelector('[data-testid="' + id + '"]')!;
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      const box = document.querySelector(area)!.getBoundingClientRect();
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (text.height > size * 1.6) out.push('more than one line: ' + text.height + 'px for a font of ' + size + 'px');
      if (text.left < box.left - 1 || text.right > box.right + 1) out.push('outside: ' + text.left + ' to ' + text.right);
      if (text.width < box.width * 0.5) out.push('smaller than needed: ' + text.width);
      if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('the page scrolls sideways');
      for (const other of document.querySelectorAll('.side-board, .emoji-screen-options, .big-timer-foot, .game-points, .fastest-teams, .emoji-panel-choices')) {
        const r = other.getBoundingClientRect();
        if (r.width && r.left < text.right && r.right > text.left && r.top < text.bottom && r.bottom > text.top) out.push('over ' + other.className);
      }
      return out;
    },
    [testId, areaSelector] as const,
  );
}

test('emoji: a puzzle with 11 emojis stays on one line on the big screen and the phone (#248)', async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 2);
  const emojis = '🍎 ➕ 🍌 ➕ 🍇  ➡️  🍉 ➕ 🍒 ➕ 🥝';
  const options = { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' };
  await dbPut(ev(eventId, 'content/emoji'), [{ id: 'q1', level: 'easy', emojis, options, answer: 'B', reference: 'Fake 1:1', selected: true }]);
  const opensAt = Date.now();
  const game = { status: 'open', currentQuestionId: 'q1', opensAt, endsAt: opensAt + 600_000, question: { id: 'q1', level: 'easy', emojis, options } };
  await dbPut(ev(eventId, 'games/emoji'), game);

  const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
  await expect(phone.getByTestId('emoji-panel-emojis')).toHaveText(emojis, { useInnerText: true });
  expect(await lineProblems(phone, 'emoji-panel-emojis', '.emoji-panel')).toEqual([]);
  await phone.screenshot({ path: testInfo.outputPath('phone.png') });

  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  await staffSignIn(screen);
  const puzzle = screen.getByTestId('emoji-screen-emojis');
  await expect(puzzle).toBeVisible();
  await expect(screen.getByTestId('emoji-screen')).toBeVisible();
  for (const [width, height] of [[1280, 720], [1920, 1080]]) {
    await screen.setViewportSize({ width, height });
    for (const side of [true, false]) {
      await dbPut(ev(eventId, 'display/sideBoard'), side);
      await expect(screen.getByTestId('side-board')).toHaveCount(side ? 1 : 0);
      await dbPut(ev(eventId, 'games/emoji'), game);
      await expect(screen.getByTestId('emoji-screen')).toHaveAttribute('data-phase', 'open');
      await expect(puzzle).toBeVisible();
      expect(await lineProblems(screen, 'emoji-screen-emojis', '.emoji-screen'), width + ' ' + side).toEqual([]);
      await screen.screenshot({ path: testInfo.outputPath('screen-' + width + '-' + side + '.png') });
      await dbPut(ev(eventId, 'games/emoji'), { ...game, status: { status: 'revealed', state: 'open' } });
      await expect(screen.getByTestId('emoji-screen')).toHaveAttribute('data-phase', 'revealed');
      // T133 (#337): after the reveal the emojis move up on purpose, so only one line and inside the screen.
      expect(await lineProblems(screen, 'emoji-screen-emojis', '.emoji-screen'), width + ' ' + side).toEqual([]);
    }
  }
  expect(errors, errors.join('\n')).toEqual([]);
});
