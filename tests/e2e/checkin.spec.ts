import { test, expect, openDevice, staffSignIn, dbGet, ev } from './helpers';

test('check-in: a group of 5, a new team, the QR link opens the team page, a second scan works', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const staff = await openDevice(browser, eventId, '/checkin', { errors });
  await staffSignIn(staff);
  await expect(staff.getByRole('heading', { name: 'Check-in', exact: true })).toBeVisible();

  const names = ['Fake Guest A', 'Fake Guest B', 'Fake Guest C', 'Fake Guest D', 'Fake Guest E'];
  for (let i = 1; i < names.length; i++) await staff.getByRole('button', { name: 'Add another' }).click();
  for (let i = 0; i < names.length; i++) {
    await staff.getByLabel(i === 0 ? 'Full name' : 'Full name ' + (i + 1), { exact: true }).fill(names[i]);
  }
  await staff.getByRole('checkbox', { name: 'Team leader' }).first().check();
  await staff.getByRole('radio', { name: 'Blue' }).check();
  await staff.getByRole('button', { name: 'Create new team in this color' }).click();
  await expect(staff.getByText('Created team Blue-1.')).toBeVisible();
  await staff.getByRole('button', { name: 'Check in', exact: true }).click();

  await expect.poll(async () => Object.keys((await dbGet<Record<string, unknown>>(ev(eventId, 'guests'))) ?? {}).length).toBe(5);
  const teams = await dbGet<Record<string, { code: string; name: string }>>(ev(eventId, 'teams'));
  expect(Object.keys(teams).length).toBe(1);
  const team = Object.values(teams)[0];

  await staff.getByRole('button', { name: /Show QR/ }).first().click();
  const code = staff.getByTestId('team-code');
  await expect(code).toHaveText(team.code);
  const link = await staff.locator('[data-testid="qr-panel"] a').getAttribute('href');
  expect(link).toContain('/t/' + team.code);

  for (let scan = 0; scan < 2; scan++) {
    const phone = await browser.newContext({ viewport: { width: 360, height: 740 } });
    const p = await phone.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(link!);
    await expect(p.getByText(team.name).first()).toBeVisible();
    await phone.close();
  }
  expect(errors).toEqual([]);
});
