import { test, expect, seedTeams, dbPut, ev } from './helpers';
import { EMOJI } from './part2-helpers';

test('refused sign-in: shows the error message, then recovers without a reload', async ({ browser, eventId }) => {
  const teams = await seedTeams(eventId, 1);
  await dbPut(ev(eventId, 'content/emoji'), EMOJI);

  const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  // Refuse anonymous sign-in on the Auth emulator until the test lets it through.
  let refuse = true;
  let refusedCalls = 0;
  await context.route(/accounts:signUp/, async (route) => {
    if (refuse) {
      refusedCalls++;
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 400, message: 'ADMIN_ONLY_OPERATION' } }),
      });
    } else {
      await route.continue();
    }
  });

  await page.goto('/t/' + teams[0].code + '?event=' + eventId);
  // A marker that is lost if the page reloads.
  await page.evaluate(() => {
    (window as unknown as { __e2eNoReload?: boolean }).__e2eNoReload = true;
  });

  const banner = page.getByTestId('data-error-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toHaveText('Cannot reach the event data. Trying again...');
  await expect(page.getByText('Trying again...').first()).toBeVisible();
  await expect(page.getByTestId('team-banner')).toHaveCount(0);
  expect(refusedCalls).toBeGreaterThan(0);

  // Let sign-in through. The automatic retry signs in and loads the team without a reload.
  refuse = false;
  await expect(page.getByTestId('team-banner')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('heading', { name: teams[0].name })).toBeVisible();
  await expect(banner).toHaveCount(0);
  await expect(page.getByText('Online', { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __e2eNoReload?: boolean }).__e2eNoReload)).toBe(true);
  expect(pageErrors).toEqual([]);
  await context.close();
});
