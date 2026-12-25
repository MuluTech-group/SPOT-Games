import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';
import { EMOJI, longTimers } from './part2-helpers';

test('pass leadership: wrong name refused, right name accepted, old phone view only', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 1);
  await longTimers(eventId);
  await dbPut(ev(eventId, 'content/emoji'), EMOJI);
  // A second made-up member of the team, who will become the new leader.
  await dbPut(ev(eventId, 'guests/guest-2'), {
    fullName: 'Test Guest B',
    teamId: teams[0].id,
    isLeader: false,
    createdAt: 2000,
  });

  const leader = await openDevice(browser, eventId, '/t/' + teams[0].code, { width: 360, height: 740, errors });
  await expect(leader.getByTestId('pass-leadership-btn')).toBeVisible();
  await leader.getByTestId('pass-leadership-btn').click();
  await expect(leader.getByTestId('leadership-picker')).toBeVisible();
  await leader.getByRole('radio', { name: 'Test Guest B' }).check();
  await leader.getByTestId('leadership-confirm-btn').click();
  await expect(leader.getByTestId('leadership-qr-panel')).toBeVisible();
  await expect(leader.getByTestId('leadership-qr-panel')).toContainText('Ask the new leader to scan this');

  // The second phone opens the team link while the pass is pending: it gets the name form.
  const second = await openDevice(browser, eventId, '/t/' + teams[0].code, { width: 360, height: 740, errors });
  await expect(second.getByTestId('leadership-name-form')).toBeVisible();
  await expect(second.getByTestId('emoji-panel')).toHaveCount(0);

  // Wrong name refused.
  await second.getByPlaceholder('Full name').fill('Test Guest Z');
  await second.getByTestId('leadership-claim-submit').click();
  await expect(second.getByTestId('leadership-name-error')).toHaveText(
    'That name does not match. Check with your team leader.',
  );
  await expect(second.getByTestId('leadership-name-form')).toBeVisible();
  expect(await dbGet(ev(eventId, 'leadership/' + teams[0].id + '/current'))).toBeNull();

  // Right name accepted (extra spaces and capitals are ignored).
  await second.getByPlaceholder('Full name').fill('  test   guest b ');
  await second.getByTestId('leadership-claim-submit').click();
  await expect(second.getByTestId('leadership-name-form')).toHaveCount(0);
  await expect(second.getByTestId('pass-leadership-btn')).toBeVisible();
  await expect(second.locator('.team-page')).toHaveAttribute('data-view-only', 'false');
  await expect
    .poll(async () => (await dbGet<{ guestId?: string } | null>(ev(eventId, 'leadership/' + teams[0].id + '/current')))?.guestId)
    .toBe('guest-2');

  // Old phone is view only.
  await expect(leader.getByTestId('leadership-passed-notice')).toBeVisible();
  await expect(leader.getByTestId('leadership-passed-notice')).toContainText('You passed leadership to Test Guest B');
  await expect(leader.locator('.team-page')).toHaveAttribute('data-view-only', 'true');
  await expect(leader.getByTestId('pass-leadership-btn')).toHaveCount(0);

  // During a game, only the new leader phone can answer.
  const host = await openDevice(browser, eventId, '/host/emoji', { errors });
  await staffSignIn(host);
  const status = host.getByTestId('emoji-status');
  await host.getByTestId('emoji-main-button').click();
  await expect(status).toHaveText('shown', { timeout: 20_000 });
  await host.getByTestId('emoji-main-button').click();
  await expect(status).toHaveText('open');
  await expect(second.getByTestId('emoji-panel')).toBeVisible();
  await expect(leader.getByTestId('emoji-panel')).toHaveCount(0);
  await second.getByRole('button', { name: /^B Fake option B1/ }).click();
  await second.getByRole('button', { name: 'Submit answer B', exact: true }).click();
  await expect(second.getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');

  // The old phone stays view only after a reload.
  await leader.reload();
  await expect(leader.getByTestId('leadership-passed-notice')).toBeVisible();
  await expect(leader.locator('.team-page')).toHaveAttribute('data-view-only', 'true');
  expect(errors).toEqual([]);
});
