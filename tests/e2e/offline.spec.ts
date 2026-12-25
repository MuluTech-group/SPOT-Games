import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';
import { EMOJI, longTimers, pressUntil } from './part2-helpers';

test('offline: a phone goes offline, comes back, reloads, and still has its answer', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 2);
  await longTimers(eventId);
  await dbPut(ev(eventId, 'content/emoji'), EMOJI);

  const host = await openDevice(browser, eventId, '/host/emoji', { errors });
  await staffSignIn(host);
  const phone = await openDevice(browser, eventId, '/t/' + teams[0].code, { width: 360, height: 740, errors });
  const context = phone.context();

  const status = host.getByTestId('emoji-status');
  await expect(status).toHaveText('closed');
  await host.getByTestId('emoji-main-button').click();
  await expect(status).toHaveText('shown', { timeout: 20_000 });
  await host.getByTestId('emoji-main-button').click();
  await expect(status).toHaveText('open');

  await phone.getByRole('button', { name: /^C Fake option C1/ }).click();
  await phone.getByRole('button', { name: 'Submit answer C', exact: true }).click();
  await expect(phone.getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');
  const stored = async () =>
    dbGet<{ choice?: string; submittedAt?: number } | null>(
      ev(eventId, 'submissions/emoji/e2e-emoji-1/' + teams[0].id),
    );
  await expect.poll(async () => (await stored())?.choice).toBe('C');
  expect(typeof (await stored())?.submittedAt).toBe('number');

  // Offline: the submitted answer stays on the phone.
  await context.setOffline(true);
  await expect(phone.getByText('Offline - changes will sync').first()).toBeVisible();
  await expect(phone.getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');
  await expect(phone.getByRole('button', { name: 'Submitted: C', exact: true })).toBeDisabled();

  // Back online, then reload: the answer is still there, on the phone and in the database.
  await context.setOffline(false);
  await expect(phone.getByText('Online', { exact: true }).first()).toBeVisible();
  await phone.reload();
  await expect(phone.getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');
  await expect(phone.getByRole('button', { name: 'Submitted: C', exact: true })).toBeDisabled();
  await expect(phone.getByRole('button', { name: /^A Fake option A1/ })).toBeDisabled();
  expect((await stored())?.choice).toBe('C');

  // Reload while offline too: the answer is still shown after coming back.
  await context.setOffline(true);
  await expect(phone.getByText('Offline - changes will sync').first()).toBeVisible();
  await context.setOffline(false);
  await expect(phone.getByText('Online', { exact: true }).first()).toBeVisible();
  await phone.reload();
  await expect(phone.getByRole('button', { name: 'Submitted: C', exact: true })).toBeDisabled();

  await pressUntil(host, 'emoji-main-button', 'emoji-status', 'locked');
  await expect(phone.getByTestId('emoji-panel-locked')).toContainText('Your answer: C');
  expect(errors).toEqual([]);
});
