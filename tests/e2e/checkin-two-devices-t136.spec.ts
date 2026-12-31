import { dbGet, dbPut, ev, expect, openDevice, staffSignIn, test } from './helpers';

test('check-in: three devices that save at almost the same moment make one team per group (#348)', async ({ browser, eventId }) => {
  const errors: string[] = [];
  await dbPut(ev(eventId, 'settings/teamSize'), 5);
  const pages = [];
  for (let d = 0; d < 3; d++) {
    const page = await openDevice(browser, eventId, '/checkin', { errors });
    await staffSignIn(page);
    await expect(page.getByRole('button', { name: 'Check in', exact: true })).toBeEnabled();
    pages.push(page);
  }
  const rounds = 4;
  for (let r = 0; r < rounds; r++) {
    for (const [d, page] of pages.entries()) {
      for (let i = 1; i < 5; i++) await page.getByRole('button', { name: 'Add another' }).click();
      for (let i = 1; i <= 5; i++) {
        await page.getByLabel(i === 1 ? 'Full name' : 'Full name ' + i, { exact: true }).fill('Round' + r + ' Device' + d + ' Guest' + i);
      }
      await page.getByRole('checkbox', { name: 'Team leader' }).first().check();
    }
    await Promise.all(
      pages.map(async (page, d) => {
        await page.waitForTimeout(d * (40 + r * 40));
        await page.getByRole('button', { name: 'Check in', exact: true }).click();
        await expect(page.getByLabel('Full name', { exact: true })).toHaveValue('');
      }),
    );
  }
  const guests = Object.values(await dbGet<Record<string, { teamId: string; fullName: string; isLeader?: boolean }>>(ev(eventId, 'guests')));
  const teams = Object.keys(await dbGet<Record<string, unknown>>(ev(eventId, 'teams')));
  expect(guests).toHaveLength(rounds * 3 * 5);
  expect(teams).toHaveLength(rounds * 3);
  for (const id of teams) {
    const members = guests.filter((g) => g.teamId === id);
    expect(members).toHaveLength(5);
    expect(members.filter((g) => g.isLeader)).toHaveLength(1);
    expect(new Set(members.map((g) => g.fullName.replace(/ Guest\d$/, ''))).size).toBe(1);
  }
  expect(errors).toEqual([]);
});
