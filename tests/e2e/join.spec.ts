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

test('the QR code for lost pages is on the welcome screen and opens with a button, and large for staff (#315)', async ({ browser, eventId }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  await seedTeams(eventId, 30);
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  // Not before the staff PIN.
  await expect(screen.getByTestId('screen-lost-qr-button')).toHaveCount(0);
  await staffSignIn(screen);
  const button = screen.getByRole('button', { name: 'Lost page QR code' });
  const dialog = screen.getByTestId('screen-lost-qr-dialog');
  const qr = screen.getByTestId('screen-join-qr');

  for (const [width, height] of [[1280, 720], [1920, 1080]]) {
    let buttonPlace: { x: number; y: number } | null = null;
    await screen.setViewportSize({ width, height });
    // The welcome screen keeps its large QR code.
    await dbPut(ev(eventId, 'display/screen'), 'welcome');
    await expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', 'welcome');
    await expect(qr).toContainText('Team leaders: lost your page? Scan here');
    expect((await qr.locator('svg').boundingBox())!.width).toBeGreaterThanOrEqual(width * 0.28);

    // The leaderboard never shows it by itself.
    await dbPut(ev(eventId, 'display/screen'), 'leaderboard');
    await expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', 'leaderboard');
    await screen.waitForTimeout(26_000);
    await expect(qr).toHaveCount(0);

    for (const view of ['welcome', 'leaderboard']) {
      await dbPut(ev(eventId, 'display/screen'), view);
      await expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', view);
      await expect(button).toBeInViewport({ ratio: 1 });
      const box = (await button.boundingBox())!;
      // The same place in every view, inside the slim top bar above the game.
      if (buttonPlace) {
        expect(Math.abs(box.x - buttonPlace.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(box.y - buttonPlace.y)).toBeLessThanOrEqual(1);
      }
      buttonPlace = { x: box.x, y: box.y };
      const page = (await screen.getByTestId('screen-page').boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(page.y + 1);
      const bust = (await screen.locator('.saint-paul-bust').boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(bust.x + 1);

      await button.focus();
      await screen.keyboard.press('Enter');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Team leaders: lost your page? Scan here');
      await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
      const code = (await dialog.locator('svg.qr-code').boundingBox())!;
      expect(code.width).toBeGreaterThanOrEqual(height * 0.5);
      await expect(dialog.locator('svg.qr-code')).toBeInViewport({ ratio: 1 });
      expect(new URL((await dialog.locator('svg.qr-code').getAttribute('data-qr-value'))!).pathname).toBe('/join');
      await screen.screenshot({ path: testInfo.outputPath('open-' + view + '-' + width + '.png') });
      if (view === 'welcome') await dialog.getByRole('button', { name: 'Close' }).click();
      else await screen.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', view);
    }
  }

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

test('during an open question the lost page QR code opens and closes with the button, and the game goes on (#315)', async ({ browser, eventId }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  await seedTeams(eventId, 30);
  const options = { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' };
  const question = { id: 'q1', level: 'easy', emojis: '1 2', options };
  const opensAt = Date.now();
  await dbPut(ev(eventId, 'content/emoji'), [{ id: 'q1', level: 'easy', emojis: '1 2', options, answer: 'B', selected: true }]);
  await dbPut(ev(eventId, 'games/emoji'), {
    status: 'open', currentQuestionId: 'q1', opensAt, endsAt: opensAt + 600_000, question,
  });
  await dbPut(ev(eventId, 'display/screen'), 'emoji');
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  await staffSignIn(screen);
  const button = screen.getByRole('button', { name: 'Lost page QR code' });
  const dialog = screen.getByTestId('screen-lost-qr-dialog');
  const timer = screen.getByTestId('big-timer-number').first();

  for (const [width, height] of [[1280, 720], [1920, 1080]]) {
    await screen.setViewportSize({ width, height });
    await expect(screen.getByTestId('side-board')).toBeVisible();
    // The side leaderboard only turns through its team pages.
    await expect(screen.getByTestId('side-board-pager')).toHaveText(/^[1-3] of 3$/);
    await expect(screen.getByTestId('screen-join-qr')).toHaveCount(0);
    const game = () => screen.locator('.emoji-screen').boundingBox();
    const before = await game();
    const seconds = async () => Number((await timer.textContent())!.replace(/\D+/g, ''));
    const t0 = await seconds();

    await button.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('svg.qr-code')).toBeInViewport({ ratio: 1 });
    await screen.screenshot({ path: testInfo.outputPath('question-' + width + '.png') });
    await screen.waitForTimeout(2_500);
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);

    // The timer went on behind the code, and the game has the same position and size.
    expect(await seconds()).toBeLessThan(t0);
    expect(await game()).toEqual(before);
    await expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', 'emoji');
    await expect(screen.getByTestId('screen-join-qr')).toHaveCount(0);
  }

  // After a reload the code does not open by itself.
  await button.click();
  await expect(dialog).toBeVisible();
  await screen.reload();
  await expect(screen.getByTestId('screen-page')).toHaveAttribute('data-view', 'emoji');
  await expect(dialog).toHaveCount(0);
  expect(errors, errors.join('\n')).toEqual([]);
});
