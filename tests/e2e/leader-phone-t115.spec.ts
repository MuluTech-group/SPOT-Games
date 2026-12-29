import { readFileSync } from 'node:fs';
import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev, DB_PORT, PROJECT_ID } from './helpers';
import { FEUD, anonymousToken } from './part2-helpers';

type LeaderPhone = { phone: string; guestId: string; at: number };

const signedOut = 'Another phone is now the leader phone of Red-1. If that is wrong, go to the check-in desk.';

async function setup(eventId: string) {
  await seedTeams(eventId, 1);
  const team = { id: 'team-1', code: 'E2EAXY', name: 'Red-1' };
  await dbPut(ev(eventId, 'guests/guest-2'), { fullName: 'Fake Member Two', teamId: team.id, isLeader: false, createdAt: 2000 });
  return team;
}

const record = (eventId: string) => dbGet<LeaderPhone | null>(ev(eventId, 'leaderPhones/team-1'));

async function openFeud(eventId: string) {
  const now = Date.now();
  await dbPut(ev(eventId, 'games/family-feud'), {
    status: 'open',
    questionId: FEUD[0].id,
    questionText: FEUD[0].text,
    boxCount: 4,
    opensAt: now - 1000,
    endsAt: now + 120000,
  });
}

test('two phones scan: the newest is leader, the first stays signed out after reload, back and history', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const team = await setup(eventId);
  const size = { width: 360, height: 740, errors };
  const first = await openDevice(browser, eventId, '/t/' + team.code, size);
  await expect(first.getByRole('heading', { name: 'Games' })).toBeVisible();
  await expect.poll(async () => (await record(eventId))?.guestId).toBe('guest-1');

  const staff = await openDevice(browser, eventId, '/checkin', { errors });
  await staffSignIn(staff);
  const status = staff.getByTestId('team-' + team.name).getByTestId('leader-phone-status');
  await expect(status).toHaveText('Leader phone connected');

  const initial = await record(eventId);
  await first.reload();
  await expect(first.getByRole('heading', { name: 'Games' })).toBeVisible();
  expect(await record(eventId)).toEqual(initial);

  const second = await openDevice(browser, eventId, '/t/' + team.code, size);
  await expect(second.getByRole('heading', { name: 'Games' })).toBeVisible();
  await expect(first.getByText(signedOut)).toBeVisible({ timeout: 2000 });
  await expect(first.getByText('Team members')).toHaveCount(0);
  await expect(first.locator('form')).toHaveCount(0);

  const current = await record(eventId);
  expect(current?.phone).toBe(await second.evaluate(() => localStorage.getItem('spot-games:phone-id')));
  await expect
    .poll(async () => (await dbGet<{ phone?: string } | null>(ev(eventId, 'presence/team-1')))?.phone)
    .toBe(current?.phone);

  await first.reload();
  await expect(first.getByText(signedOut)).toBeVisible();

  await first.goto('/?event=' + eventId);
  await first.goBack();
  await expect(first.getByText(signedOut)).toBeVisible();
  await first.goForward();
  await first.goBack();
  await expect(first.getByText(signedOut)).toBeVisible();
  expect(await record(eventId)).toEqual(current);

  // The signed out phone comes back only with the full name of the current leader.
  await first.getByRole('button', { name: "Type the current leader's full name" }).click();
  await first.getByPlaceholder('Full name').fill('Fake Member Two');
  await first.getByRole('button', { name: 'Become team leader' }).click();
  await expect(first.getByTestId('leadership-name-error')).toBeVisible();
  await first.getByPlaceholder('Full name').fill('Fake Leader 1');
  await first.getByRole('button', { name: 'Become team leader' }).click();
  await expect(first.getByRole('heading', { name: 'Games' })).toBeVisible();
  await expect(second.getByText(signedOut)).toBeVisible({ timeout: 2000 });
  await expect(status).toHaveText('Leader phone connected');

  // Only the current phone counts for check-in.
  await dbPut(ev(eventId, 'presence/team-1'), {
    at: Date.now(),
    phone: current!.phone,
    leaderPhoneAt: current!.at,
  });
  await expect(status).toHaveText('not connected');
  expect(await first.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('leader changed in check-in signs out the old phone', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const team = await setup(eventId);
  const first = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
  await expect(first.getByRole('heading', { name: 'Games' })).toBeVisible();

  const staff = await openDevice(browser, eventId, '/checkin', { errors });
  await staffSignIn(staff);
  await staff.getByTestId('guest-guest-2').getByRole('button', { name: 'Make leader' }).click();
  await expect(first.getByText(signedOut)).toBeVisible({ timeout: 2000 });
  const status = staff.getByTestId('team-' + team.name).getByTestId('leader-phone-status');
  await expect(status).toHaveText('not connected');

  await first.reload();
  await expect(first.getByText(signedOut)).toBeVisible();

  const second = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
  await expect(second.getByRole('heading', { name: 'Games' })).toBeVisible();
  await expect.poll(async () => (await record(eventId))?.guestId).toBe('guest-2');
  await expect(status).toHaveText('Leader phone connected');
  expect(errors).toEqual([]);
});

test('pass leadership signs out the old phone and moves typed and submitted answers to the new phone', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const team = await setup(eventId);
  await dbPut(ev(eventId, 'teams/team-1/packetNumber'), 1);
  await dbPut(ev(eventId, 'games/verse/status'), 'open');
  await openFeud(eventId);
  const now = Date.now();
  await dbPut(ev(eventId, 'games/emoji'), {
    status: 'open',
    currentQuestionId: 'e2e-emoji-1',
    opensAt: now - 1000,
    endsAt: now + 120000,
    question: {
      id: 'e2e-emoji-1',
      emojis: '1 2 3',
      level: 'easy',
      options: { A: 'Fake option A1', B: 'Fake option B1', C: 'Fake option C1', D: 'Fake option D1' },
    },
  });

  const size = { width: 360, height: 740, errors };
  const first = await openDevice(browser, eventId, '/t/' + team.code, size);
  await expect(first.getByRole('heading', { name: 'Games' })).toBeVisible();

  await first.getByRole('button', { name: /^B Fake option B1/ }).click();
  await first.getByRole('button', { name: 'Submit answer B', exact: true }).click();
  await expect(first.getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');

  await first.getByLabel('Book', { exact: true }).fill('Ruth');
  await first.getByLabel('Book', { exact: true }).blur();
  await first.getByLabel('Chapter', { exact: true }).selectOption('1');
  await expect
    .poll(async () => {
      const v = await dbGet<{ draft?: string } | null>(ev(eventId, 'submissions/verse/team-1'));
      return v?.draft ? JSON.parse(v.draft).chapter : null;
    })
    .toBe(1);

  await first.getByLabel('Answer 1', { exact: true }).fill('fake typed answer');
  await expect
    .poll(async () => JSON.stringify(await dbGet(ev(eventId, 'submissions/family-feud/e2e-feud-1/team-1'))))
    .toContain('fake typed answer');

  await first.getByTestId('pass-leadership-btn').click();
  await first.getByRole('radio', { name: 'Fake Member Two' }).check();
  await first.getByTestId('leadership-confirm-btn').click();
  await expect(first.getByTestId('leadership-qr-panel')).toBeVisible();

  const old = (await record(eventId))!;
  const second = await openDevice(browser, eventId, '/t/' + team.code, size);
  await second.getByPlaceholder('Full name').fill('Fake Member Two');
  await second.getByTestId('leadership-claim-submit').click();
  await expect(second.getByTestId('pass-leadership-btn')).toBeVisible();
  await expect(first.getByText(signedOut)).toBeVisible({ timeout: 2000 });
  await expect(first.getByTestId('feud-panel')).toHaveCount(0);
  await expect(first.getByTestId('emoji-panel')).toHaveCount(0);

  await expect(second.getByLabel('Answer 1', { exact: true })).toHaveValue('fake typed answer');
  await expect(second.getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');
  await expect(second.getByLabel('Book', { exact: true })).toHaveValue('Ruth');
  await expect(second.getByLabel('Chapter', { exact: true })).toHaveValue('1');

  await second.getByLabel('Answer 1', { exact: true }).fill('fake newer answer');
  const feudPath = ev(eventId, 'submissions/family-feud/e2e-feud-1/team-1');
  await expect.poll(async () => JSON.stringify(await dbGet(feudPath))).toContain('fake newer answer');

  // A late save from the old phone is refused by the database.
  const token = await anonymousToken();
  const late = await fetch(
    'http://127.0.0.1:' + DB_PORT + '/' + feudPath + '.json?ns=' + PROJECT_ID + '-default-rtdb&auth=' + token,
    {
      method: 'PUT',
      body: JSON.stringify({ boxes: ['fake late answer'], updatedAt: Date.now(), leaderPhoneAt: old.at }),
    },
  );
  expect(late.ok).toBe(false);
  expect(JSON.stringify(await dbGet(feudPath))).toContain('fake newer answer');

  await first.reload();
  await expect(first.getByText(signedOut)).toBeVisible();
  expect(errors).toEqual([]);
});

test('an offline answer from the old phone does not overwrite the new phone', async ({ browser, eventId }) => {
  const team = await setup(eventId);
  await openFeud(eventId);
  const first = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740 });
  await expect(first.getByRole('heading', { name: 'Games' })).toBeVisible();

  // Go offline only after the team's answer boxes have loaded.
  await expect(first.getByLabel('Answer 1', { exact: true })).toBeEnabled();
  await expect.poll(async () => (await record(eventId))?.guestId).toBe('guest-1');

  await first.context().setOffline(true);
  await expect(first.getByText('Offline - changes will sync').first()).toBeVisible();
  await first.getByLabel('Answer 1', { exact: true }).fill('fake offline answer');

  const second = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740 });
  await expect(second.getByRole('heading', { name: 'Games' })).toBeVisible();
  await second.getByLabel('Answer 1', { exact: true }).fill('fake answer of second phone');
  const feudPath = ev(eventId, 'submissions/family-feud/e2e-feud-1/team-1');
  await expect.poll(async () => JSON.stringify(await dbGet(feudPath))).toContain('fake answer of second phone');

  await first.context().setOffline(false);
  await expect(first.getByText(signedOut)).toBeVisible();
  await first.waitForTimeout(1000);
  expect(JSON.stringify(await dbGet(feudPath))).toContain('fake answer of second phone');
  await expect(second.getByLabel('Answer 1', { exact: true })).toHaveValue('fake answer of second phone');
});

test('when the database rules refuse the new record, the page works as before', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const team = await setup(eventId);
  const url = 'http://127.0.0.1:' + DB_PORT + '/.settings/rules.json?ns=' + PROJECT_ID + '-default-rtdb';

  // Act as if the new rules were not published, for this test's event only.
  const original = readFileSync(new URL('../../database.rules.json', import.meta.url), 'utf8');
  const rules = JSON.parse(original);
  const lp = rules.rules.events.$eventId.leaderPhones;
  const condition = "$eventId != '" + eventId + "'";
  lp['.read'] = lp['.read'] + ' && ' + condition;
  lp.$teamId['.write'] = '(' + lp.$teamId['.write'] + ') && ' + condition;

  const putRules = async (body: string) => {
    const r = await fetch(url, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body });
    if (!r.ok) throw new Error('rules failed ' + r.status);
  };
  try {
    await putRules(JSON.stringify(rules));
    const first = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
    await expect(first.getByRole('heading', { name: 'Games' })).toBeVisible();
    const second = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
    await expect(second.getByRole('heading', { name: 'Games' })).toBeVisible();
    await first.reload();
    await expect(first.getByRole('heading', { name: 'Games' })).toBeVisible();
    await expect(first.getByText('Team members')).toBeVisible();
    await expect(first.getByTestId('team-signed-out')).toHaveCount(0);
    expect(await record(eventId)).toBeNull();
    await expect.poll(async () => typeof (await dbGet(ev(eventId, 'presence/team-1')))).toBe('number');
    expect(errors).toEqual([]);
  } finally {
    await putRules(original);
  }
});
