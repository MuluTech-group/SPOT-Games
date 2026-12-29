import { test, expect, openDevice, seedTeams, dbPut, ev } from './helpers';
import { contrastProblems } from './contrast';

for (const theme of ['light', 'dark']) {
  test('one "How to play" section on the leader phone, before and in a game, in ' + theme + ' (#265)', async ({ browser, eventId }, testInfo) => {
    const errors: string[] = [];
    const [team] = await seedTeams(eventId, 1);
    const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
    await phone.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    const main = phone.getByRole('button', { name: 'How to play', exact: true });
    await expect(main).toHaveAttribute('aria-expanded', 'false');

    await dbPut(ev(eventId, 'teams/' + team.id + '/packetNumber'), 1);
    await dbPut(ev(eventId, 'games/verse/status'), 'open');
    await expect(phone.locator('.team-page')).toHaveAttribute('data-game-open', 'true');
    await expect(main).toHaveCount(1);
    await expect(main).toHaveAttribute('aria-expanded', 'false');
    // It is right under the games.
    const area = (await phone.locator('.game-area').boundingBox())!;
    const bar = (await phone.getByTestId('how-to-play').boundingBox())!;
    expect(bar.y).toBeGreaterThanOrEqual(area.y + area.height);
    expect(bar.y - area.y - area.height).toBeLessThan(40);

    await phone.getByLabel('Book', { exact: true }).fill('Rut');
    await main.click();
    const bars = phone.getByTestId('how-to-play').getByRole('button');
    await expect(bars).toHaveText(['How to play', 'Unscramble the verseNow', 'Emoji puzzles', 'Family Feud', 'Bonus round']);
    await expect(phone.getByTestId('how-to-play').getByRole('listitem').first()).toBeVisible();
    for (const box of await bars.all()) expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(phone.getByLabel('Book', { exact: true })).toHaveValue('Rut');
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(await contrastProblems(phone)).toEqual([]);
    await phone.getByTestId('how-to-play').scrollIntoViewIfNeeded();
    await phone.screenshot({ path: testInfo.outputPath('how-to-play.png') });
    expect(errors, errors.join('\n')).toEqual([]);
  });
}
