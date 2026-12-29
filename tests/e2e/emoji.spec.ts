import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';
import { longTimers } from './part2-helpers';

type ScoreEntry = { teamId: string; points: number; activityId?: string; undone?: boolean };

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
  {
    id: 'e2e-emoji-2',
    level: 'medium',
    emojis: '4 5 6',
    options: { A: 'Fake option A2', B: 'Fake option B2', C: 'Fake option C2', D: 'Fake option D2' },
    answer: 'C',
    reference: 'Fake 2:1',
    selected: true,
  },
];

test('emoji: start, countdown, answers open by themselves, Submit, lock, reveal, points, next question', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 2);
  await dbPut(ev(eventId, 'content/emoji'), EMOJI);

  const host = await openDevice(browser, eventId, '/host/emoji', { errors });
  await staffSignIn(host);
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  const board = await openDevice(browser, eventId, '/board', { width: 1280, height: 720, errors });
  const phones = [];
  for (const t of teams) phones.push(await openDevice(browser, eventId, '/t/' + t.code, { width: 360, height: 740, errors }));

  const main = host.getByTestId('emoji-main-button');
  await expect(host.getByTestId('emoji-status')).toHaveText('closed');
  await main.click(); // Start game -> countdown
  // #247: after the countdown the first question opens by itself, and a phone can answer.
  await expect(host.getByTestId('emoji-status')).toHaveText('open', { timeout: 20_000 });
  await expect(phones[0].getByRole('button', { name: /^B Fake option B1/ })).toBeEnabled();

  // A tap only saves the choice. It counts for the speed bonus only after Submit.
  await phones[0].getByRole('button', { name: /^B Fake option B1/ }).click();
  await expect(phones[0].getByTestId('emoji-panel-status')).toHaveText('Saved. You can change it until you submit.');
  await phones[0].getByRole('button', { name: 'Submit answer B', exact: true }).click();
  await expect(phones[0].getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');
  await expect(phones[0].getByRole('button', { name: 'Submitted: B', exact: true })).toBeDisabled();
  await expect(phones[0].getByRole('button', { name: /^A Fake option A1/ })).toBeDisabled();

  await phones[1].getByRole('button', { name: /^A Fake option A1/ }).click();
  await phones[1].getByRole('button', { name: 'Submit answer A', exact: true }).click();
  await expect(phones[1].getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');

  const submitted = async () => {
    const answers = (await dbGet<Record<string, { choice: string; submittedAt?: number }>>(ev(eventId, 'submissions/emoji/e2e-emoji-1'))) ?? {};
    return Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, typeof a.submittedAt === 'number']));
  };
  await expect.poll(submitted).toEqual({ [teams[0].id]: true, [teams[1].id]: true });

  await main.click(); // End time early
  await expect(host.getByTestId('emoji-status')).toHaveText('locked');
  await main.click(); // Reveal answer
  await expect(host.getByTestId('emoji-status')).toHaveText('revealed');

  // Early arrival (T56): both teams have a member but no place yet, so they get places 1 and 2 when Game 1 starts.
  await expect
    .poll(async () => {
      const log = (await dbGet<Record<string, ScoreEntry>>(ev(eventId, 'scoreLog'))) ?? {};
      return Object.entries(log)
        .filter(([, e]) => !e.undone && e.activityId === 'early-arrival')
        .map(([id, e]) => ({ id, teamId: e.teamId, points: e.points }))
        .sort((a, b) => a.teamId.localeCompare(b.teamId));
    })
    .toEqual([
      { id: 'early-' + teams[0].id, teamId: teams[0].id, points: 5 },
      { id: 'early-' + teams[1].id, teamId: teams[1].id, points: 5 },
    ]);

  // Easy is 1 point. Team 1 is the only correct team that submitted, so it also gets the first speed bonus (3).
  await expect
    .poll(async () => {
      const log = (await dbGet<Record<string, ScoreEntry>>(ev(eventId, 'scoreLog'))) ?? {};
      return Object.values(log)
        .filter((e) => !e.undone && e.activityId !== 'early-arrival')
        .map((e) => ({ teamId: e.teamId, points: e.points, speed: e.activityId === 'emoji-speed' }))
        .sort((a, b) => a.points - b.points);
    })
    .toEqual([
      { teamId: teams[0].id, points: 1, speed: false },
      { teamId: teams[0].id, points: 3, speed: true },
    ]);
  await expect(phones[0].getByTestId('emoji-panel-result')).toContainText('Correct! +1 point, +3 speed bonus');
  await expect(phones[1].getByTestId('emoji-panel-result')).toContainText('Wrong. You answered A.');
  // Totals include the 5 early arrival points of each team: 1 + 3 + 5 = 9, and 0 + 5 = 5.
  await expect(phones[0].getByTestId('team-score')).toHaveText('9');
  await expect(phones[1].getByTestId('team-score')).toHaveText('5');
  // The score history explains both totals, also the 0 of the wrong answer (#310).
  await expect(phones[0].getByTestId('score-group-emoji').getByRole('listitem')).toHaveText('Question 1Correct +1, speed bonus +3+4');
  await expect(phones[1].getByTestId('score-group-emoji').getByRole('listitem')).toHaveText('Question 1Wrong answer0');
  await expect(phones[0].getByTestId('score-history-total')).toHaveText('Total9');
  await expect(phones[1].getByTestId('score-history-total')).toHaveText('Total5');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[0].id}"]`).getByTestId('board-points')).toHaveText('9');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[1].id}"]`).getByTestId('board-points')).toHaveText('5');

  await expect(main).toHaveText('Next question');
  // #247: one press of Next question opens question 2 at once, on the big screen and on every phone.
  await main.click();
  await expect(host.getByTestId('emoji-status')).toHaveText('open', { timeout: 20_000 });
  await expect(host.getByText('Question 2 of 2')).toBeVisible();
  await expect(host.getByTestId('emoji-main-button')).toHaveText('End time early');
  for (const phone of phones) {
    await expect(phone.getByTestId('emoji-panel-emojis')).toBeVisible();
    await expect(phone.getByTestId('emoji-panel-look')).toHaveCount(0);
  }
  const q2 = await dbGet<{ opensAt: number; endsAt: number; currentQuestionId: string }>(ev(eventId, 'games/emoji'));
  expect(q2.currentQuestionId).toBe('e2e-emoji-2');
  expect(q2.endsAt - q2.opensAt).toBe(6_000); // the e2e emoji timer is 6 seconds
  await expect(screen.locator('body')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const [width, height] of [
  [360, 740],
  [390, 780],
]) {
  test('layout: a game that opens never leaves the team name under the top bar, at ' + width + 'x' + height, async ({ browser, eventId }) => {
    const errors: string[] = [];
    const [team] = await seedTeams(eventId, 1);
    await longTimers(eventId);
    await dbPut(ev(eventId, 'content/emoji'), EMOJI);
    // Enough members to make the page longer than the phone.
    for (let i = 2; i <= 10; i++) {
      await dbPut(ev(eventId, 'guests/guest-' + i), { fullName: 'Fake Member ' + i, teamId: team.id, isLeader: false, createdAt: 1000 + i });
    }
    const host = await openDevice(browser, eventId, '/host/emoji', { errors });
    await staffSignIn(host);
    const phone = await openDevice(browser, eventId, '/t/' + team.code, { width, height, errors });
    await expect(phone.getByText('Fake Member 10')).toBeAttached();

    // The team name is half under the top bar when the game opens.
    await phone.evaluate(() => window.scrollTo(0, 40));
    await host.getByTestId('emoji-main-button').click();
    await expect(phone.locator('.team-page')).toHaveAttribute('data-game-open', 'true');
    // #247: the question opens by itself after the countdown.
    await expect(host.getByTestId('emoji-status')).toHaveText('open', { timeout: 20_000 });
    const submit = phone.locator('.emoji-submit');
    await expect(submit).toBeVisible();
    const box = await phone.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      return { bar: rect('.app-top').bottom, banner: rect('.team-banner').top, name: rect('.team-name').top };
    });
    expect(box.banner, JSON.stringify(box)).toBeGreaterThanOrEqual(box.bar);
    expect(box.name, JSON.stringify(box)).toBeGreaterThanOrEqual(box.bar);
    // The four choices and Submit fit without scrolling.
    const end = (await submit.boundingBox())!;
    expect(end.y + end.height).toBeLessThanOrEqual(height);
    await phone.screenshot({ path: test.info().outputPath('phone.png') });
    expect(errors, errors.join('\n')).toEqual([]);
  });
}
