import type { Locator } from '@playwright/test';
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

test('check-in: the guest list is the last section, over the whole width, and scrolls (#307)', async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 2);
  await dbPut(ev(eventId, 'guests'), Object.fromEntries(
    Array.from({ length: 40 }, (_, i) => ['g' + i, { fullName: i === 3 ? LONG : 'Test Guest ' + (i + 1), teamId: team.id, isLeader: false, checkedInAt: 100 + i }]),
  ));
  const page = await openDevice(browser, eventId, '/checkin', { width: 1280, height: 800, errors });
  await staffSignIn(page);
  const section = page.getByRole('region', { name: 'Guests', exact: true });
  const list = page.getByTestId('guest-list');
  const rows = list.locator(':scope > li');
  await expect(rows).toHaveCount(40);
  const form = page.locator('form', { has: page.getByRole('button', { name: 'Check in', exact: true }) });
  const teams = page.getByRole('region', { name: 'Teams', exact: true });
  const place = async (at: Locator) => (await at.boundingBox())!;

  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    // The early arrival message can still move the page between two measurements.
    await expect(async () => {
      const [g, f, t] = [await place(section), await place(form), await place(teams)];
      expect(g.y).toBeGreaterThanOrEqual(Math.max(f.y + f.height, t.y + t.height));
      expect(g.x).toBeLessThanOrEqual(f.x);
      expect(g.x + g.width).toBeGreaterThanOrEqual(t.x + t.width - 1);
    }).toPass({ timeout: 5000 });
    expect(await list.evaluate((el) => el.clientHeight <= 0.71 * window.innerHeight && el.scrollHeight > 2 * el.clientHeight)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await section.scrollIntoViewIfNeeded();
    await list.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: testInfo.outputPath('guests-' + width + '.png') });
  }
  // One row per guest on a laptop.
  expect((await place(rows.nth(0))).height).toBeLessThan(70);
  expect((await place(list.getByTestId('guest-g3'))).height).toBeLessThan(90);

  // The keyboard scrolls it, and a search starts at the top.
  await list.focus();
  await page.keyboard.press('End');
  await expect.poll(() => list.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2)).toBe(true);
  await page.getByLabel('Search guests').fill('Test Guest');
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
  await rows.first().getByRole('button', { name: 'Rename' }).click();
  await expect(rows.first().getByRole('button', { name: 'Save name' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('guests-rename.png') });
  expect(errors).toEqual([]);
});

test("check-in: a leader's name never breaks inside a word beside the badge (#303)", async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 1);
  await dbPut(ev(eventId, 'guests'), Object.fromEntries(
    ['Fake Guestname 207', 'Test Guest B', 'Test Guest C'].map((fullName, i) => ['g' + i, { fullName, teamId: team.id, isLeader: i === 0, checkedInAt: 100 + i }]),
  ));
  await dbPut(ev(eventId, 'teams/' + team.id + '/leaderGuestId'), 'g0');
  const page = await openDevice(browser, eventId, '/checkin', { width: 1280, height: 800, errors });
  await staffSignIn(page);
  const leader = page.getByTestId('team-list').getByRole('button', { name: /^Fake Guestname 207/ });
  for (const width of [360, 720, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const broken = await leader.locator('span').first().evaluate((el) => {
      const text = el.firstChild as Text;
      return [...text.data.matchAll(/\S+/g)].filter((word) => {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
      }).length;
    });
    expect(broken, width + 'px').toBe(0);
    await leader.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('leader-' + width + '.png') });
  }
  expect(errors).toEqual([]);
});

test('check-in: a very long name without spaces never makes anything scroll sideways (#309)', async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 1);
  await dbPut(ev(eventId, 'guests'), Object.fromEntries(
    ['A', 'B', 'C'].map((x, i) => ['g' + i, { fullName: 'Test Guest ' + x, teamId: team.id, isLeader: i === 0, checkedInAt: 100 + i }]),
  ));
  await dbPut(ev(eventId, 'teams/' + team.id + '/leaderGuestId'), 'g0');
  const page = await openDevice(browser, eventId, '/checkin', { width: 360, height: 740, errors });
  await staffSignIn(page);
  const long = 'TestGuest' + 'Long'.repeat(7);
  const list = page.getByTestId('guest-list');
  const over = (at: Locator) => at.evaluate((el) => el.scrollWidth - el.clientWidth);
  // A member and the leader, who also has a badge.
  for (const id of ['g1', 'g0']) {
    const row = page.getByTestId('guest-' + id);
    await row.getByRole('button', { name: 'Rename' }).click();
    await row.getByRole('textbox').fill(long + id);
    await row.getByRole('button', { name: 'Save name' }).click();
    await expect(page.getByText('Renamed to ' + long + id + '.')).toBeVisible();
    await expect(row).toContainText(long + id);
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 740 });
      expect.soft(await over(list), 'list at ' + width).toBeLessThanOrEqual(0);
      expect.soft(await over(page.locator('html')), 'page at ' + width).toBeLessThanOrEqual(0);
      await list.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(id + '-' + width + '.png') });
    }
    await page.setViewportSize({ width: 360, height: 740 });
  }
  // The pop-up of a member shows the name too.
  await page.getByTestId('team-list').getByRole('button', { name: new RegExp('^' + long + 'g1') }).click();
  expect.soft(await over(page.getByRole('dialog'))).toBeLessThanOrEqual(0);
  await page.screenshot({ path: testInfo.outputPath('dialog.png') });
  expect(errors).toEqual([]);
});

test('check-in: newest team on top in its own scrolling section, which stays still for other devices (#254)', async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const teams: Record<string, unknown> = {};
  const guests: Record<string, unknown> = {};
  for (let i = 1; i <= 30; i++) {
    teams['t' + i] = { name: 'Red-' + i, color: 'red', teamNumber: i, code: 'E2T' + String(100 + i), leaderGuestId: 'g' + i + '-0', createdAt: 1000 + i, packetNumber: i % 3 ? i : null };
    for (let k = 0; k < 12; k++) guests['g' + i + '-' + k] = { fullName: 'Test Guest ' + i + ' ' + k, teamId: 't' + i, isLeader: k === 0, checkedInAt: i * 100 + k };
  }
  await dbPut(ev(eventId, 'teams'), teams);
  await dbPut(ev(eventId, 'guests'), guests);
  const page = await openDevice(browser, eventId, '/checkin', { width: 1280, height: 800, errors });
  await staffSignIn(page);
  const list = page.getByTestId('team-list');
  const boxes = list.locator(':scope > li');
  await expect(boxes).toHaveCount(30);
  await expect(boxes.first()).toContainText('Red-30');
  await expect(boxes.last()).toContainText('Red-1');

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(await list.evaluate((el) => el.clientHeight < window.innerHeight && el.scrollHeight > 3 * el.clientHeight)).toBe(true);
    await list.scrollIntoViewIfNeeded();
    // The packet grid has at most three rows on a laptop, and can be closed.
    const packets = page.locator('details.checkin-packets');
    if (width === 1280) {
      const tops = await packets.getByRole('listitem').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
      expect(tops).toHaveLength(30);
      expect(new Set(tops).size).toBeLessThanOrEqual(3);
    } else {
      await packets.locator('summary').click();
      await expect(packets.getByRole('listitem').first()).toBeHidden();
      await packets.locator('summary').click();
    }
    await packets.screenshot({ path: testInfo.outputPath('packets-' + width + '.png') });
    await page.screenshot({ path: testInfo.outputPath('teams-' + width + '.png') });
  }
  // The two smaller grids inside forms keep to three rows on a laptop too.
  const rowsOf = async (form: Locator) =>
    new Set(await form.locator('.packet-grid li').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))).size;
  await page.getByRole('button', { name: 'Add packet for Red-30' }).click();
  const editor = page.getByRole('form', { name: 'Packet for Red-30' });
  expect(await rowsOf(editor)).toBeLessThanOrEqual(3);
  await page.getByRole('checkbox', { name: 'Team leader' }).first().check();
  const adding = page.locator('form', { has: page.getByRole('button', { name: 'Check in', exact: true }) });
  expect(await rowsOf(adding)).toBeLessThanOrEqual(3);
  await page.screenshot({ path: testInfo.outputPath('pickers.png') });
  await page.getByRole('checkbox', { name: 'Team leader' }).first().uncheck();
  await editor.getByRole('button', { name: 'Cancel' }).click();

  // The keyboard scrolls it.
  await list.focus();
  await page.keyboard.press('End');
  await expect.poll(() => list.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2)).toBe(true);

  // Another device adds a team on top: what staff look at does not move.
  await list.evaluate((el) => el.scrollTo(0, 2000));
  const box = list.getByTestId('team-Red-26');
  await expect(box).toBeInViewport();
  const top = () => box.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const before = await top();
  await dbPut(ev(eventId, 'teams/t31'), { name: 'Red-31', color: 'red', teamNumber: 31, code: 'E2T131', leaderGuestId: null, createdAt: 5000 });
  await expect(boxes).toHaveCount(31);
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);

  // A team of this device comes into view.
  await page.getByRole('button', { name: 'Create new team in this color' }).click();
  await expect(boxes).toHaveCount(32);
  await expect(boxes.first()).toContainText('No members yet');
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);

  // The same for a team made by the check-in form.
  for (const n of [1, 2]) {
    await list.evaluate((el) => el.scrollTo(0, 1200));
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);
    await page.getByLabel('Full name', { exact: true }).fill('Fake Newcomer ' + n);
    await page.getByRole('radio', { name: /^New team/ }).check();
    await page.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(boxes).toHaveCount(32 + n);
    await expect(boxes.first()).toContainText('Fake Newcomer ' + n);
    await page.waitForTimeout(500);
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  }
  expect(errors).toEqual([]);
});

test('check-in: teams on the right, one tile for the numbers, compact packets (#301)', async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 8);
  const page = await openDevice(browser, eventId, '/checkin', { width: 1280, height: 800, errors });
  await staffSignIn(page);
  const place = async (at: Locator) => (await at.boundingBox())!;
  const detail = page.getByRole('region', { name: 'Check-in Detail' });
  const packets = page.locator('details.checkin-packets');
  const form = page.locator('form', { has: page.getByRole('button', { name: 'Check in', exact: true }) });
  const teams = page.getByRole('region', { name: 'Teams', exact: true });
  const qr = page.getByTestId('qr-panel');
  await expect(detail.locator('dd')).toHaveText(['8', '8', '8']);

  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 800 });
    // The early arrival message can still move the page between two measurements.
    await expect(async () => {
      const [d, p, f, t] = [await place(detail), await place(packets), await place(form), await place(teams)];
      expect(p.x).toBeGreaterThanOrEqual(d.x + d.width);
      expect(Math.abs(p.y - d.y)).toBeLessThanOrEqual(1);
      expect(p.width).toBeGreaterThan(d.width);
      expect(p.height).toBeLessThan(260);
      expect(t.x).toBeGreaterThanOrEqual(f.x + f.width);
      expect(Math.abs(t.y - f.y)).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 5000 });
    await page.screenshot({ path: testInfo.outputPath('checkin-' + width + '.png') });
  }

  // The button for lost pages is on the row of "Lock this device" (#304).
  const [lost, lock] = [
    await place(page.getByRole('button', { name: 'QR code for lost pages' })),
    await place(page.getByRole('button', { name: 'Lock this device' })),
  ];
  expect(Math.abs(lost.y - lock.y)).toBeLessThanOrEqual(1);
  expect(lock.x).toBeGreaterThanOrEqual(lost.x + lost.width);

  // The QR panel opens above the teams, in the same column.
  await page.setViewportSize({ width: 1280, height: 800 });
  await teams.getByTestId('team-' + team.name).first().getByRole('button', { name: /^Show QR for/ }).first().click();
  await expect(qr).toBeVisible();
  const [f, q, t] = [await place(form), await place(qr), await place(teams)];
  expect(Math.abs(q.y - f.y)).toBeLessThanOrEqual(1);
  expect(q.x).toBe(t.x);
  expect(t.x).toBeGreaterThanOrEqual(f.x + f.width);
  expect(t.y).toBeGreaterThanOrEqual(q.y + q.height);
  await page.screenshot({ path: testInfo.outputPath('checkin-qr.png'), fullPage: true });

  // A phone: one column, the packets closed until asked for.
  const phone = await openDevice(browser, eventId, '/checkin', { width: 360, height: 740, errors });
  await staffSignIn(phone);
  const phonePackets = phone.locator('details.checkin-packets');
  await expect(phonePackets.getByRole('listitem').first()).toBeHidden();
  await phone.screenshot({ path: testInfo.outputPath('checkin-360.png') });
  await phonePackets.locator('summary').click();
  await expect(phonePackets.getByRole('listitem').first()).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});
