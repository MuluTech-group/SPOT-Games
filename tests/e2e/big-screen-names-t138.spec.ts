import type { Page } from '@playwright/test';
import { dbPut, ev, expect, openDevice, seedTeams, staffSignIn, test } from './helpers';

const NICKNAMES = ['Gate of Heaven Crew', 'Lions of Judah', 'The Mustard Seeds', 'Wonderful Shepherds', 'Ark'];

/** Names that are cut off, sideways or at the bottom. */
const cutNames = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((els) =>
    els
      .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 3)
      .map((el) => el.textContent),
  );
const fontSize = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

for (const [width, height] of [
  [1280, 720],
  [1920, 1080],
]) {
  test('big screen: team names are large and never cut at ' + width + 'x' + height + ' (#350)', async ({ browser, eventId }, testInfo) => {
    const errors: string[] = [];
    const teams = await seedTeams(eventId, 25);
    for (const [i, text] of NICKNAMES.entries()) await dbPut(ev(eventId, 'nicknames/' + teams[i].id), { text, at: 1 });
    await dbPut(
      ev(eventId, 'guests'),
      Object.fromEntries(
        teams.flatMap((t) =>
          [1, 2, 3, 4, 5].map((n) => [t.id + '-' + n, { fullName: 'Bethelhem Tadesse' + ' ' + n, teamId: t.id, isLeader: n === 1, checkedInAt: n }]),
        ),
      ),
    );
    await dbPut(
      ev(eventId, 'scoreLog'),
      Object.fromEntries(teams.map((t, i) => ['s-' + i, { teamId: t.id, points: 900 - i * 10, activityId: 'emoji-easy', at: 1000 + i }])),
    );
    const shot = async (name: string) => page.screenshot({ path: testInfo.outputPath(name + '.png') });
    const page = await openDevice(browser, eventId, '/screen', { width, height, errors });
    await staffSignIn(page);

    // The full leaderboard.
    await expect(page.getByTestId('board-row').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await shot('board');
    expect(await cutNames(page, '.board-place-name, .board-team-name, .board-page .team-label')).toEqual([]);
    expect(await fontSize(page, '.board-team')).toBeGreaterThanOrEqual(height * 0.03);

    // The leaderboard beside a game.
    await dbPut(ev(eventId, 'games/verse'), { status: 'open' });
    await expect(page.getByTestId('side-board-row')).toHaveCount(10);
    await page.waitForTimeout(600);
    await shot('side');
    expect(await cutNames(page, '.side-board-team, .side-board-team-nick, .side-board-team-base')).toEqual([]);
    expect(await fontSize(page, '.side-board-team')).toBeGreaterThanOrEqual(height * 0.036);

    // The winners, with their members.
    await dbPut(ev(eventId, 'games/verse'), { status: 'closed' });
    const host = await openDevice(browser, eventId, '/host/winners', { errors });
    await staffSignIn(host);
    await host.getByRole('button', { name: 'Prepare', exact: true }).click();
    for (const place of [3, 2, 1]) {
      await host.getByTestId('winners-next').click();
      await expect(page.getByTestId('winners-place-' + place)).toBeVisible();
      await page.waitForTimeout(500);
      await shot('winners-' + place);
      expect(await cutNames(page, '.winners-team, .winners-team-text, .winners-team-members')).toEqual([]);
    }
    expect(await fontSize(page, '.winners-team-members')).toBeGreaterThanOrEqual(height * 0.03);
    await host.getByTestId('winners-next').click();
    await expect(page.getByTestId('winners-top10')).toBeVisible();
    await page.waitForTimeout(500);
    await shot('top10');
    expect(await cutNames(page, '.winners-table-name-text')).toEqual([]);
    const box = (await page.getByTestId('winners-top10').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(errors).toEqual([]);
  });
}
