import { dbPut, ev, expect, openDevice, seedTeams, staffSignIn, test } from './helpers';

const LONG = 'Bartholomew-Alexander Featherstonehaugh-Montgomery';

test('check-in: a team of 12 with long names fits, and the member pop-up works with the keyboard (#252)', async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 2);
  const guests = Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [
      'long-' + i,
      { fullName: i % 3 === 0 ? LONG + ' ' + (i + 1) : 'Test Guest ' + (i + 1), teamId: team.id, isLeader: false, checkedInAt: 100 + i },
    ]),
  );
  await dbPut(ev(eventId, 'guests'), guests);
  await dbPut(ev(eventId, 'teams/' + team.id + '/leaderGuestId'), 'long-0');
  const page = await openDevice(browser, eventId, '/checkin', { width: 1280, height: 800, errors });
  await staffSignIn(page);
  const members = page.getByTestId('team-list').getByRole('list').first();
  await expect(members.getByRole('button')).toHaveCount(12);
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const member = members.getByRole('button', { name: LONG + ' 4' });

  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await sideways(), String(width)).toBeLessThanOrEqual(0);
    await member.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Make leader' })).toBeFocused();
    await expect(dialog.getByRole('button', { name: 'Remove' })).toBeInViewport({ ratio: 1 });
    // The focus stays inside a modal pop-up.
    for (let i = 0; i < 7; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('dialog'))).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath('member-' + width + '.png') });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(member).toBeFocused();
  }
  // A tap outside closes it too.
  await member.click();
  await page.mouse.click(5, 5);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await member.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('list-1280.png') });
  expect(errors).toEqual([]);
});

test('check-in: a team without a leader stands out, and choosing one opens the QR code (#253)', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const [first, second] = await seedTeams(eventId, 2);
  await dbPut(ev(eventId, 'teams/' + second.id + '/leaderGuestId'), null);
  await dbPut(ev(eventId, 'guests/guest-2/isLeader'), false);
  const page = await openDevice(browser, eventId, '/checkin', { width: 390, height: 800, errors });
  await staffSignIn(page);
  await expect(page.getByTestId('team-' + first.name)).not.toContainText('No leader yet');
  await page.getByRole('button', { name: '1 team has no leader' }).click();
  const choose = page.getByRole('button', { name: /^Choose leader for/ });
  await expect(choose).toBeInViewport({ ratio: 1 });
  await expect(choose).toBeFocused();
  await choose.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fake Leader 2' }).click();
  await page.getByRole('dialog').getByLabel(/Packet number/).fill('6');
  await page.getByRole('dialog').getByRole('button', { name: 'Save packet' }).click();
  await expect(page.getByTestId('team-code')).toHaveText(second.code);
  await expect(page.getByTestId('qr-panel')).toBeInViewport();
  await expect(page.getByText('No leader yet')).toHaveCount(0);
  expect(errors).toEqual([]);
});
