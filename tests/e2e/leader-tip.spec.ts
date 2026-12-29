import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, ev } from './helpers';
import { longTimers } from './part2-helpers';

const EMOJI = [
  {
    id: 'e2e-emoji-1',
    level: 'easy',
    emojis: '1 2 3',
    options: { A: 'Fake option A1', B: 'Fake option B1', C: 'Fake option C1', D: 'Fake option D1' },
    answer: 'B',
    reference: 'Fake 1:1',
    selected: true,
  },
];

test('layout: Submit fits on a 360x740 phone when the leader never dismissed the tip', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 1);
  await longTimers(eventId);
  await dbPut(ev(eventId, 'content/emoji'), EMOJI);
  // Team and packet number make the line under the team name as long as on the night.
  await dbPut(ev(eventId, 'teams/' + team.id + '/teamNumber'), 1);
  await dbPut(ev(eventId, 'teams/' + team.id + '/packetNumber'), 1);
  const host = await openDevice(browser, eventId, '/host/emoji', { errors });
  await staffSignIn(host);
  const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
  await expect(phone.getByTestId('leader-tip')).toBeVisible();

  // #247: Start game, then the question opens by itself after the countdown.
  await host.getByTestId('emoji-main-button').click();
  await expect(host.getByTestId('emoji-status')).toHaveText('open', { timeout: 20_000 });
  const submit = phone.locator('.emoji-submit');
  await expect(submit).toBeVisible();
  const box = (await submit.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(740);
  await phone.screenshot({ path: test.info().outputPath('phone.png') });
  expect(errors, errors.join('\n')).toEqual([]);
});
