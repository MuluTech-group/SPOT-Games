import { test, expect, openDevice, seedTeams, dbPut, ev } from './helpers';

/** T95: the smallest space between two texts next to each other, in the headers and in every row. */
const MIN_GAP = 8;

for (const manual of [12, 1300]) {
  for (const [width, height] of [
    [1280, 800],
    [1920, 1080],
  ]) {
    test('layout: leaderboard columns never touch at ' + width + 'x' + height + ' with "Other" up to ' + manual, async ({ browser, eventId }) => {
      const errors: string[] = [];
      const teams = await seedTeams(eventId, 30);
      const log: Record<string, unknown> = {};
      teams.forEach((t, i) => {
        log['early-' + i] = { teamId: t.id, points: 5, activityId: 'early-arrival', at: 1000 + i };
        log['emoji-' + i] = { teamId: t.id, points: 30 + i, activityId: 'emoji-easy', at: 2000 + i };
        log['other-' + i] = { teamId: t.id, points: manual - (i % 10), reason: 'Fake points by hand', at: 3000 + i };
      });
      await dbPut(ev(eventId, 'scoreLog'), log);
      const board = await openDevice(browser, eventId, '/board?top=30', { width, height, errors });
      await expect(board.getByTestId('board-row')).toHaveCount(30);
      await expect(board.getByTestId('board-th-other').first()).toBeVisible();
      await board.evaluate(() => document.fonts.ready);
      const problems = await board.evaluate((min) => {
        const out: string[] = [];
        for (const row of document.querySelectorAll('.board-head-row, .board-row')) {
          const texts = [...row.children]
            .filter((cell) => cell.textContent?.trim())
            .map((cell) => {
              const range = document.createRange();
              range.selectNodeContents(cell);
              return { text: cell.textContent, box: range.getBoundingClientRect() };
            });
          for (let i = 1; i < texts.length; i++) {
            const gap = texts[i].box.left - texts[i - 1].box.right;
            if (gap < min) out.push('"' + texts[i - 1].text + '" and "' + texts[i].text + '": ' + gap.toFixed(1) + 'px');
          }
        }
        return out;
      }, MIN_GAP);
      expect(problems, problems.join('\n')).toEqual([]);
      expect(errors, errors.join('\n')).toEqual([]);
    });
  }
}
