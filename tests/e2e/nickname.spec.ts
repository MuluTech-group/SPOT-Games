import { dbGet, dbPut, ev, expect, openDevice, seedTeams, staffSignIn, test } from './helpers';

const NAME = 'Happy Lions';

test('a nickname saved on a phone shows without a reload on every page that is open (#262)', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 2);
  await dbPut(ev(eventId, 'display/screen'), 'leaderboard');
  const link = '/t/' + teams[0].code;
  const phone = await openDevice(browser, eventId, link, { width: 360, height: 640, errors });
  const staffPages = ['/host', '/checkin', '/score', '/host/verse', '/screen'];
  const [secondPhone, board, ...staff] = await Promise.all([
    openDevice(browser, eventId, link, { width: 390, height: 780, errors }),
    openDevice(browser, eventId, '/board', { errors }),
    ...staffPages.map(async (path) => {
      const page = await openDevice(browser, eventId, path, { errors });
      await staffSignIn(page);
      return page;
    }),
  ]);

  await phone.getByTestId('nickname-input').fill(NAME);
  await phone.getByTestId('nickname-save').click();
  // Nothing is saved before the second step, and the pop-up can't be scrolled past.
  const confirm = phone.getByRole('dialog');
  await expect(confirm).toContainText('Save "' + NAME + '" as your team name?');
  await expect(confirm.getByTestId('nickname-confirm-yes')).toBeInViewport({ ratio: 1 });
  expect(await dbGet(ev(eventId, 'nicknames'))).toBeNull();
  await confirm.getByRole('button', { name: 'Go back' }).click();
  await expect(phone.getByTestId('nickname-unsaved')).toBeVisible();

  await phone.getByTestId('nickname-save').click();
  await phone.getByTestId('nickname-confirm-yes').click();
  await expect(phone.getByTestId('nickname-saved')).toContainText('Saved. Your team is now ' + NAME);
  await expect(phone.getByRole('heading', { level: 1 })).toHaveText(NAME);
  await expect(secondPhone.getByRole('heading', { level: 1 })).toHaveText(NAME);
  for (const page of [board, ...staff]) await expect(page.getByText(NAME).first(), page.url()).toBeVisible();
  expect(errors).toEqual([]);
});
