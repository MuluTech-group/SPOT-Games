import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';
import { anonymousToken, anonRead, denied } from './part2-helpers';

test('scores hidden, then winners revealed', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 3);
  // Made-up scores: team 2 has 30, team 1 has 20, team 3 has 10.
  const points = [20, 30, 10];
  await dbPut(
    ev(eventId, 'scoreLog'),
    Object.fromEntries(
      teams.map((t, i) => [
        'seed-' + t.id,
        { teamId: t.id, points: points[i], activityId: 'emoji-easy', reason: 'Fake e2e score', at: 5000 + i },
      ]),
    ),
  );

  const host = await openDevice(browser, eventId, '/host', { errors });
  await staffSignIn(host);
  const winnersHost = await openDevice(browser, eventId, '/host/winners', { errors });
  await staffSignIn(winnersHost);
  const board = await openDevice(browser, eventId, '/board', { width: 1280, height: 720, errors });
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  await staffSignIn(screen);
  const winners = await openDevice(browser, eventId, '/winners', { width: 1280, height: 720, errors });

  // Scores shown first.
  await expect(board.getByTestId('board-table')).toBeVisible();
  await expect(board.locator('[data-testid="board-row"][data-team="' + teams[1].id + '"]').getByTestId('board-points')).toHaveText('30');
  await expect(board.getByTestId('board-hidden')).toHaveCount(0);

  // Hide scores on the board.
  await host.getByTestId('host-hide-toggle').click();
  await expect(host.getByTestId('host-board-state')).toContainText('scores hidden');
  await expect(board.getByTestId('board-hidden')).toBeVisible();
  await expect(board.getByTestId('board-hidden')).toContainText('Scores are hidden until the winners are announced');
  await expect(board.getByTestId('board-points')).toHaveCount(0);
  await expect(board.getByTestId('board-table')).toHaveCount(0);
  await expect(board.locator('.board-rank')).toHaveCount(0);

  // Show them again, then hide them with Prepare on the winners page.
  await host.getByTestId('host-hide-toggle').click();
  await expect(host.getByTestId('host-board-state')).toContainText('scores shown');
  await expect(board.getByTestId('board-table')).toBeVisible();

  await expect(winners.getByTestId('winners-screen')).toHaveAttribute('data-step', 'idle');
  await winnersHost.getByRole('button', { name: 'Prepare', exact: true }).click();
  await expect(winnersHost.getByTestId('winners-step')).toContainText(/prepared/i);
  await expect(board.getByTestId('board-hidden')).toBeVisible();
  await expect(board.getByTestId('board-points')).toHaveCount(0);
  await expect(winners.getByTestId('winners-screen')).toHaveAttribute('data-step', 'prepared');
  await expect(winners.getByText('And the winners are…')).toBeVisible();
  await expect(winners.locator('[data-testid^="winners-place-"]')).toHaveCount(0);

  // A phone cannot read the frozen results before they are revealed.
  const token = await anonymousToken();
  expect(denied(await anonRead(ev(eventId, 'content/winners'), token))).toBe(true);
  const prepared = await anonRead(ev(eventId, 'games/winners'), token);
  expect(prepared.status).toBe(200);
  for (const t of teams) expect(JSON.stringify(prepared.body)).not.toContain(t.name);

  const next = winnersHost.getByTestId('winners-next');
  const step = async () => (await dbGet<{ step?: string } | null>(ev(eventId, 'games/winners')))?.step;

  // 3rd place.
  await next.click();
  await expect.poll(step).toBe('third');
  await expect(winners.getByTestId('winners-place-3')).toContainText(teams[2].name);
  await expect(winners.getByTestId('winners-place-2')).toHaveCount(0);
  await expect(winners.getByTestId('winners-place-1')).toHaveCount(0);
  let pub = JSON.stringify((await anonRead(ev(eventId, 'games/winners'), token)).body);
  expect(pub).toContain(teams[2].name);
  expect(pub).not.toContain(teams[1].name);
  expect(pub).not.toContain(teams[0].name);

  // 2nd place.
  await next.click();
  await expect.poll(step).toBe('second');
  await expect(winners.getByTestId('winners-place-2')).toContainText(teams[0].name);
  await expect(winners.getByTestId('winners-place-3')).toContainText(teams[2].name);
  await expect(winners.getByTestId('winners-place-1')).toHaveCount(0);
  pub = JSON.stringify((await anonRead(ev(eventId, 'games/winners'), token)).body);
  expect(pub).not.toContain(teams[1].name);

  // 1st place.
  await next.click();
  await expect.poll(step).toBe('first');
  await expect(winners.getByTestId('winners-place-1')).toContainText(teams[1].name);
  await expect(winners.getByTestId('winners-place-1')).toContainText('30 points');
  await expect(winners.getByTestId('winners-place-2')).toBeVisible();
  await expect(winners.getByTestId('winners-place-3')).toBeVisible();

  // Top 10.
  await next.click();
  await expect.poll(step).toBe('top10');
  await expect(winners.getByTestId('winners-top10')).toBeVisible();
  await expect(winners.getByTestId('winners-top10').locator('tbody tr')).toHaveCount(3);

  // At 360px phone width, Top 10 team names remain readable on one line without truncating short names.
  const winnersPhone = await openDevice(browser, eventId, '/winners', { width: 360, height: 740, errors });
  await expect(winnersPhone.getByTestId('winners-top10')).toBeVisible();
  const phoneCheck = await winnersPhone.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    const names = Array.from(document.querySelectorAll<HTMLElement>('.winners-top10 .winners-table-name-text')).map((el) => ({
      text: el.textContent?.trim() ?? '',
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      height: el.getBoundingClientRect().height,
    }));
    const cells = Array.from(document.querySelectorAll<HTMLElement>('.winners-top10 .winners-table-place, .winners-top10 .winners-table-points')).map((el) => ({
      text: el.textContent?.trim() ?? '',
      overflow: el.scrollWidth > el.clientWidth + 1,
    }));
    return { docOverflow, names, cells };
  });
  expect(phoneCheck.docOverflow).toBe(false);
  expect(phoneCheck.names.length).toBe(3);
  for (const n of phoneCheck.names) {
    expect(n.scrollWidth).toBeLessThanOrEqual(n.clientWidth + 1);
  }
  for (const c of phoneCheck.cells) {
    expect(c.overflow).toBe(false);
  }

  expect(errors).toEqual([]);
});
