import { test, expect, openDevice, staffSignIn, seedTeams, dbGet, dbPut, ev } from './helpers';

test('a leader who closed the page signs in again with the full name and answers (#264)', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const [team, other] = await seedTeams(eventId, 2);
  const options = { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' };
  const opensAt = Date.now();
  await dbPut(ev(eventId, 'content/emoji'), [{ id: 'q1', level: 'easy', emojis: '1 2', options, answer: 'B', selected: true }]);
  await dbPut(ev(eventId, 'games/emoji'), {
    status: 'open', currentQuestionId: 'q1', opensAt, endsAt: opensAt + 600_000, question: { id: 'q1', level: 'easy', emojis: '1 2', options },
  });
  const old = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
  await expect(old.getByTestId('emoji-panel-emojis')).toBeVisible();

  const phone = await openDevice(browser, eventId, '/join', { width: 360, height: 740, errors });
  await expect(phone.getByRole('button', { name: 'Open my team' })).toBeInViewport({ ratio: 1 });
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const name = phone.getByLabel('Your full name');
  await name.fill('Fake');
  await name.press('Enter');
  await expect(phone.getByRole('alert')).toContainText('Only team leaders sign in here.');
  await name.fill('  FAKE  leader 1');
  await name.press('Enter');
  await expect(phone).toHaveURL(new RegExp('/t/' + team.code));
  await phone.getByRole('button', { name: /Fake B/ }).click();
  await phone.getByRole('button', { name: 'Submit answer B', exact: true }).click();
  await expect.poll(async () => (await dbGet<{ choice: string }>(ev(eventId, 'submissions/emoji/q1/' + team.id)))?.choice).toBe('B');
  // The old phone is signed out, and the other team is not touched.
  await expect(old.getByTestId('team-signed-out')).toBeVisible();
  expect(await dbGet(ev(eventId, 'leaderPhones/' + other.id))).toBeNull();

  // This phone goes straight to its team the next time.
  await phone.goto(phone.url().replace(/\/t\/[^?]+/, '/join'));
  await expect(phone).toHaveURL(new RegExp('/t/' + team.code));
  expect(errors, errors.join('\n')).toEqual([]);
});

test('the QR code for lost pages is on the welcome screen and the leaderboard, and large for staff (#264)', async ({ browser, eventId }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  await seedTeams(eventId, 30);
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  await staffSignIn(screen);
  const qr = screen.getByTestId('screen-join-qr');
  for (const [width, height] of [[1280, 720], [1920, 1080]]) {
    await screen.setViewportSize({ width, height });
    for (const view of ['welcome', 'leaderboard']) {
      await dbPut(ev(eventId, 'display/screen'), view);
      await expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', view);
      // On the leaderboard it takes turns with the table.
      await expect(qr).toContainText('Team leaders: lost your page? Scan here', { timeout: 30_000 });
      const code = (await qr.locator('svg').boundingBox())!;
      expect(code.width).toBeGreaterThanOrEqual(width * 0.28);
      await expect(qr).toBeInViewport({ ratio: 1 });
      await screen.screenshot({ path: testInfo.outputPath(view + '-' + width + '.png') });
    }
  }
  // Between questions it is the second page of the side leaderboard, so the game keeps its size.
  const options = { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' };
  const question = { id: 'q1', level: 'easy', emojis: '1 2', options };
  await dbPut(ev(eventId, 'games/emoji'), { status: { status: 'revealed', state: 'open' }, currentQuestionId: 'q1', question, reveal: { questionId: 'q1', answer: 'B' } });
  await dbPut(ev(eventId, 'display/screen'), 'emoji');
  for (const [width, height] of [[1280, 720], [1920, 1080]]) {
    await screen.setViewportSize({ width, height });
    await expect(screen.getByTestId('side-board-pager')).toHaveText('1 of 3', { timeout: 30_000 });
    const place = () => screen.locator('.emoji-screen').boundingBox();
    const before = await place();
    await expect(qr).toBeInViewport({ ratio: 1, timeout: 30_000 });
    expect(await place()).toEqual(before);
    expect((await qr.locator('svg').boundingBox())!.width).toBeGreaterThanOrEqual(width * 0.18);
    await screen.screenshot({ path: testInfo.outputPath('between-' + width + '.png') });
  }
  await dbPut(ev(eventId, 'games/emoji/status'), 'open');
  await expect(qr).toHaveCount(0);

  for (const path of ['/host', '/checkin']) {
    const staff = await openDevice(browser, eventId, path, { width: 360, height: 740, errors });
    await staffSignIn(staff);
    await staff.getByRole('button', { name: 'QR code for lost pages' }).click();
    const code = staff.getByRole('dialog').locator('svg.qr-code');
    await expect(code).toBeInViewport({ ratio: 1 });
    expect(new URL((await code.getAttribute('data-qr-value'))!).pathname).toBe('/join');
    await staff.screenshot({ path: testInfo.outputPath('staff' + path.replace('/', '-') + '.png') });
    await staff.keyboard.press('Escape');
    await expect(staff.getByRole('dialog')).toHaveCount(0);
  }
  expect(errors, errors.join('\n')).toEqual([]);
});
