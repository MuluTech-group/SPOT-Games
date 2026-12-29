import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';

type ScoreEntry = { teamId: string; points: number; activityId?: string; undone?: boolean };

const FEUD = [
  {
    id: 'e2e-feud-1',
    text: 'Fake feud question 1',
    order: 1,
    ready: true,
    multiplier: 1,
    wordList: null,
    answers: [1, 2, 3, 4].map((i) => ({ text: 'fakeanswer1x' + i, aliases: [] })),
    offBoard: [],
  },
  {
    id: 'e2e-feud-2',
    text: 'Fake feud question 2',
    order: 2,
    ready: true,
    multiplier: 1,
    wordList: null,
    answers: [1, 2, 3].map((i) => ({ text: 'fakeanswer2x' + i, aliases: [] })),
    offBoard: [],
  },
];

test('family feud: start, countdown, answers open by themselves, Submit, lock, mixed-order reveal, points, next question', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 2);
  await dbPut(ev(eventId, 'content/feud'), Object.fromEntries(FEUD.map((q) => [q.id, q])));

  const host = await openDevice(browser, eventId, '/host/family-feud', { errors });
  await staffSignIn(host);
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  await staffSignIn(screen);
  const board = await openDevice(browser, eventId, '/board', { width: 1280, height: 720, errors });
  const phones = [];
  for (const t of teams) phones.push(await openDevice(browser, eventId, '/t/' + t.code, { width: 360, height: 740, errors }));

  const main = host.getByTestId('feud-main-button');
  const status = host.getByTestId('feud-status');
  await expect(status).toHaveText('closed');
  await main.click();
  // #247: after the countdown the first question opens by itself, and a phone can answer.
  await expect(status).toHaveText('open', { timeout: 20_000 });
  await expect(phones[0].getByLabel('Answer 1', { exact: true })).toBeEnabled();

  const fill = async (phone: (typeof phones)[number], words: string[]) => {
    for (let i = 0; i < words.length; i++) await phone.getByLabel('Answer ' + (i + 1), { exact: true }).fill(words[i]);
    await phone.getByLabel('Answer ' + words.length, { exact: true }).blur();
  };
  const submittedAt = async (teamId: string) => {
    const s = await dbGet<{ submittedAt?: number } | null>(ev(eventId, 'submissions/family-feud/e2e-feud-1/' + teamId));
    return typeof s?.submittedAt === 'number';
  };
  // Submit asks once, then locks the boxes.
  const submit = async (phone: (typeof phones)[number], teamId: string) => {
    await phone.getByRole('button', { name: 'Submit answers', exact: true }).click();
    await expect(phone.getByRole('group', { name: 'Submit your answers?' })).toBeVisible();
    await phone.getByRole('button', { name: 'Yes, submit', exact: true }).click();
    await expect(phone.getByTestId('feud-save-status')).toHaveText('Your answers are in.');
    await expect(phone.getByRole('button', { name: 'Submitted', exact: true })).toBeDisabled();
    await expect(phone.getByLabel('Answer 1', { exact: true })).toBeDisabled();
    await expect.poll(() => submittedAt(teamId)).toBe(true);
  };

  await fill(phones[0], ['fakeanswer1x1', 'fakeanswer1x3']);
  await expect.poll(async () => Object.keys((await dbGet<Record<string, unknown>>(ev(eventId, 'submissions/family-feud/e2e-feud-1'))) ?? {}).length).toBe(1);
  await submit(phones[0], teams[0].id); // Team 1 submits first.
  await fill(phones[1], ['fakeanswer1x2', 'notaboardword']);
  await expect.poll(async () => Object.keys((await dbGet<Record<string, unknown>>(ev(eventId, 'submissions/family-feud/e2e-feud-1'))) ?? {}).length).toBe(2);
  await submit(phones[1], teams[1].id); // Team 2 submits second.

  // The short timer may lock the question by itself before the host ends it early.
  if ((await status.innerText()) === 'open') await main.click();
  await expect(status).toHaveText('locked');

  // Reveal in a mixed order: 3, then 1, then 2.
  for (const rank of [3, 1, 2]) {
    const row = host.getByTestId('feud-answer-row-' + rank);
    // Reveal buttons ignore a press within their cooldown, so press again if the row did not change.
    for (let attempt = 0; attempt < 4; attempt++) {
      await host.getByTestId('feud-reveal-btn-' + rank).click();
      try {
        await expect(row).toHaveClass(/feud-reveal-row-shown/, { timeout: 1500 });
        break;
      } catch {
        if (attempt === 3) await expect(row).toHaveClass(/feud-reveal-row-shown/);
      }
    }
  }
  await expect(screen.getByText('fakeanswer1x3').first()).toBeVisible();
  const last = host.getByTestId('feud-answer-row-4');
  for (let attempt = 0; attempt < 4; attempt++) {
    await host.getByTestId('feud-reveal-all').last().click();
    try {
      await expect(last).toHaveClass(/feud-reveal-row-shown/, { timeout: 1500 });
      break;
    } catch {
      if (attempt === 3) await expect(last).toHaveClass(/feud-reveal-row-shown/);
    }
  }
  await expect(status).toHaveText('revealed');

  // Rank points default to [20, 16, 14, 12, ...]: team 1 matched ranks 1 & 3 (34), team 2 matched rank 2 (16).
  // Both have a right answer and submitted, so the first Submit gets +3 and the second +2 speed bonus.
  await expect(phones[0].getByTestId('feud-total')).toBeVisible();
  await expect(phones[0].getByTestId('feud-total')).toContainText('34 point');
  await expect(phones[0].getByTestId('feud-total')).toContainText('+3 speed bonus');
  await expect(phones[1].getByTestId('feud-total')).toContainText('16 point');
  await expect(phones[1].getByTestId('feud-total')).toContainText('+2 speed bonus');
  await expect
    .poll(async () => {
      const log = (await dbGet<Record<string, ScoreEntry>>(ev(eventId, 'scoreLog'))) ?? {};
      return Object.values(log)
        .filter((e) => !e.undone)
        .map((e) => ({ teamId: e.teamId, points: e.points, speed: e.activityId === 'family-feud-speed' }))
        .sort((a, b) => a.teamId.localeCompare(b.teamId) || a.points - b.points);
    })
    .toEqual(
      [
        { teamId: teams[0].id, points: 3, speed: true },
        { teamId: teams[0].id, points: 34, speed: false },
        { teamId: teams[1].id, points: 2, speed: true },
        { teamId: teams[1].id, points: 16, speed: false },
      ].sort((a, b) => a.teamId.localeCompare(b.teamId) || a.points - b.points),
    );
  await expect(phones[0].getByTestId('team-score')).toHaveText('37');
  await expect(phones[1].getByTestId('team-score')).toHaveText('18');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[0].id}"]`).getByTestId('board-points')).toHaveText('37');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[1].id}"]`).getByTestId('board-points')).toHaveText('18');

  await expect(main).toHaveText('Next question');
  // #247: one press of Next question opens question 2 at once, on the big screen and on every phone.
  await main.click();
  await expect(status).toHaveText('open', { timeout: 20_000 });
  await expect(host.getByTestId('feud-current-question')).toContainText('Fake feud question 2');
  await expect(main).toHaveText('End time early');
  for (const phone of phones) {
    await expect(phone.getByTestId('feud-question')).toContainText('Fake feud question 2');
    await expect(phone.getByTestId('feud-panel-look')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('family feud: a phone with the same answer in two boxes can not submit until it is fixed (#259)', async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 1);
  const opensAt = Date.now();
  await dbPut(ev(eventId, 'games/family-feud'), {
    status: 'open', questionId: 'q1', questionText: 'Fake question', boxCount: 3, opensAt, endsAt: opensAt + 600_000,
  });
  const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
  const box = (n: number) => phone.getByLabel('Answer ' + n, { exact: true });
  await box(1).fill('Fake one');
  await box(3).fill('fake ONE.');
  await box(3).blur();
  await expect(phone.getByText('You already wrote this in box 1.')).toBeVisible();
  await phone.getByRole('button', { name: 'Submit answers', exact: true }).click();
  await expect(phone.getByTestId('feud-repeats')).toContainText('Boxes 1 and 3 have the same answer.');
  await expect(phone.getByRole('button', { name: 'Yes, submit', exact: true })).toHaveCount(0);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await phone.screenshot({ path: testInfo.outputPath('repeat.png'), fullPage: true });
  await box(3).fill('Fake two');
  await phone.getByRole('button', { name: 'Submit answers', exact: true }).click();
  await phone.getByRole('button', { name: 'Yes, submit', exact: true }).click();
  await expect(phone.getByTestId('feud-save-status')).toHaveText('Your answers are in.');
  await expect
    .poll(async () => (await dbGet<{ boxes?: string[]; submittedAt?: number } | null>(ev(eventId, 'submissions/family-feud/q1/' + team.id)))?.boxes)
    .toEqual(['Fake one', '', 'Fake two']);
  expect(errors, errors.join('\n')).toEqual([]);
});

test('family feud: a suggestion list closes when the phone leaves its box (#290)', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 1);
  const opensAt = Date.now();
  await dbPut(ev(eventId, 'wordLists/fake-list'), {
    label: 'Fake list',
    words: ['Fake apple', 'Fake apricot', 'Fake banana', 'Fake berry'],
  });
  await dbPut(ev(eventId, 'games/family-feud'), {
    status: 'open', questionId: 'q1', questionText: 'Fake question', boxCount: 3, opensAt, endsAt: opensAt + 600_000,
    wordList: 'fake-list',
  });
  const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
  const box = (n: number) => phone.getByLabel('Answer ' + n, { exact: true });
  const lists = phone.getByRole('listbox', { name: 'Suggestions' });

  await box(1).fill('Fake a');
  await expect(phone.getByRole('option', { name: 'Fake apple' })).toBeVisible();

  await box(2).click();
  await expect(lists).toHaveCount(0);
  await box(2).fill('Fake b');
  await expect(phone.getByRole('option', { name: 'Fake banana' })).toBeVisible();
  await expect(lists).toHaveCount(1);

  await phone.getByTestId('feud-question').click();
  await expect(lists).toHaveCount(0);
  await expect(box(1)).toHaveValue('Fake a');
  await expect(box(2)).toHaveValue('Fake b');

  await box(1).click();
  await phone.getByRole('option', { name: 'Fake apricot' }).click();
  await expect(box(1)).toHaveValue('Fake apricot');
  await expect(lists).toHaveCount(0);
  expect(errors, errors.join('\n')).toEqual([]);
});
test('family feud: a held press on Submit opens the confirmation while suggestions are open (#290)', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 1);
  const opensAt = Date.now();
  await dbPut(ev(eventId, 'wordLists/fake-list'), {
    label: 'Fake list',
    words: ['Fake apple', 'Fake apricot', 'Fake banana', 'Fake berry'],
  });
  await dbPut(ev(eventId, 'games/family-feud'), {
    status: 'open', questionId: 'q1', questionText: 'Fake question', boxCount: 3, opensAt, endsAt: opensAt + 600_000,
    wordList: 'fake-list',
  });
  const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 900, errors });
  const box = (n: number) => phone.getByLabel('Answer ' + n, { exact: true });
  const lists = phone.getByRole('listbox', { name: 'Suggestions' });

  await box(1).fill('Fake banana');
  await box(1).press('Escape');
  await box(3).fill('Fake a');
  await expect(phone.getByRole('option', { name: 'Fake apple' })).toBeVisible();

  const submit = phone.getByRole('button', { name: 'Submit answers', exact: true });
  await expect(submit).toBeEnabled();
  await submit.scrollIntoViewIfNeeded();
  const bounds = await submit.boundingBox();
  if (!bounds) throw new Error('Submit answers is not visible');
  await phone.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await phone.mouse.down();
  await phone.waitForTimeout(80);
  await phone.mouse.up();

  await expect(phone.getByRole('group', { name: 'Submit your answers?' })).toBeVisible();
  await expect(phone.getByText("Submit? You can't change your answers after this.")).toBeVisible();
  await expect(lists).toHaveCount(0);
  expect(errors, errors.join('\n')).toEqual([]);
});

test('family feud: a held touch on another box focuses it and closes the previous suggestions (#290)', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const [team] = await seedTeams(eventId, 1);
  const opensAt = Date.now();
  await dbPut(ev(eventId, 'wordLists/fake-list'), {
    label: 'Fake list',
    words: ['Fake apple', 'Fake apricot', 'Fake banana', 'Fake berry'],
  });
  await dbPut(ev(eventId, 'games/family-feud'), {
    status: 'open', questionId: 'q1', questionText: 'Fake question', boxCount: 3, opensAt, endsAt: opensAt + 600_000,
    wordList: 'fake-list',
  });
  const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 900, errors });
  const box = (n: number) => phone.getByLabel('Answer ' + n, { exact: true });
  const lists = phone.getByRole('listbox', { name: 'Suggestions' });
  const cdp = await phone.context().newCDPSession(phone);
  try {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await box(1).fill('Fake a');
    await expect(phone.getByRole('option', { name: 'Fake apple' })).toBeVisible();
    await expect(box(1)).toBeFocused();

    await box(2).scrollIntoViewIfNeeded();
    const bounds = await box(2).boundingBox();
    if (!bounds) throw new Error('Answer 2 is not visible');
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }],
    });
    await phone.waitForTimeout(80);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await expect(box(2)).toBeFocused();
    await expect(box(1)).toHaveAttribute('aria-expanded', 'false');
    await expect(lists).toHaveCount(0);
    await expect(box(1)).toHaveValue('Fake a');
    expect(errors, errors.join('\n')).toEqual([]);
  } finally {
    await cdp.detach();
  }
});

for (const theme of ['light', 'dark'] as const) {
  test('family feud: answer numbers stay beside their boxes while suggestions are open, ' + theme + ' theme (#297)', async ({ browser, eventId }, testInfo) => {
    const errors: string[] = [];
    const [team] = await seedTeams(eventId, 1);
    const opensAt = Date.now();
    await dbPut(ev(eventId, 'wordLists/fake-list'), {
      label: 'Fake list',
      words: ['Fake apple', 'Fake apricot', 'Fake avocado', 'Fake almond', 'Fake banana'],
    });
    await dbPut(ev(eventId, 'games/family-feud'), {
      status: 'open', questionId: 'q1', questionText: 'Fake question', boxCount: 3, opensAt, endsAt: opensAt + 600_000,
      wordList: 'fake-list',
    });
    const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
    await phone.emulateMedia({ colorScheme: theme });
    await expect(phone.locator('html')).toHaveAttribute('data-theme', theme);
    const lists = phone.getByRole('listbox', { name: 'Suggestions' });

    for (const n of [1, 2]) {
      const input = phone.getByLabel('Answer ' + n, { exact: true });
      const row = phone.locator('.feud-panel .feud-box').nth(n - 1);
      const number = row.locator('label');

      const expectAligned = async (state: string) => {
        await expect(number).toHaveText(n + '.');
        await expect(number).toBeVisible();
        await expect.poll(async () => {
          const labelBox = await number.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const r = range.getBoundingClientRect();
            return { top: r.top, height: r.height, right: r.right };
          });
          const inputBox = await input.boundingBox();
          if (!inputBox) throw new Error('Answer ' + n + ' is not visible');
          return Math.abs(labelBox.top + labelBox.height / 2 - (inputBox.y + inputBox.height / 2));
        }, { message: 'Answer ' + n + ' number should be centered on its input while suggestions are ' + state }).toBeLessThanOrEqual(3);
        const labelBounds = await number.boundingBox();
        const inputBounds = await input.boundingBox();
        if (!labelBounds || !inputBounds) throw new Error('Answer row is not visible');
        expect(labelBounds.x + labelBounds.width).toBeLessThanOrEqual(inputBounds.x);
      };

      await expect(input).toBeVisible();
      await expectAligned('closed before typing');
      await input.fill('Fake a');
      await expect(lists).toBeVisible();
      await expect(row.getByRole('option')).toHaveCount(4);
      await expectAligned('open');
      await phone.screenshot({ path: testInfo.outputPath('suggestions-' + theme + '-' + n + '.png') });

      await input.press('Escape');
      await expect(lists).toHaveCount(0);
      await expectAligned('closed after Escape');
    }
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(errors, errors.join('\n')).toEqual([]);
  });
}
