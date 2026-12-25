import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';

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

test('emoji: start, countdown, shown, answers, Submit, lock, reveal, points, next question', async ({ browser, eventId }) => {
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
  await expect(host.getByTestId('emoji-status')).toHaveText('shown', { timeout: 20_000 });
  await main.click(); // Start answers
  await expect(host.getByTestId('emoji-status')).toHaveText('open');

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

  // Early arrival (T56): both teams have their leader but are not full, so each gets 1 point when Game 1 starts.
  await expect
    .poll(async () => {
      const log = (await dbGet<Record<string, ScoreEntry>>(ev(eventId, 'scoreLog'))) ?? {};
      return Object.entries(log)
        .filter(([, e]) => !e.undone && e.activityId === 'early-arrival')
        .map(([id, e]) => ({ id, teamId: e.teamId, points: e.points }))
        .sort((a, b) => a.teamId.localeCompare(b.teamId));
    })
    .toEqual([
      { id: 'early-' + teams[0].id, teamId: teams[0].id, points: 1 },
      { id: 'early-' + teams[1].id, teamId: teams[1].id, points: 1 },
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
  // Totals include the 1 early arrival point of each team: 1 + 3 + 1 = 5, and 0 + 1 = 1.
  await expect(phones[0].getByTestId('team-score')).toHaveText('5');
  await expect(phones[1].getByTestId('team-score')).toHaveText('1');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[0].id}"]`).getByTestId('board-points')).toHaveText('5');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[1].id}"]`).getByTestId('board-points')).toHaveText('1');

  await expect(main).toHaveText('Next question');
  await main.click(); // Next question -> shown. The host ignores a press within 700 ms of the last one.
  try {
    await expect(host.getByTestId('emoji-status')).toHaveText('shown', { timeout: 2000 });
  } catch {
    await main.click();
  }
  await expect(host.getByTestId('emoji-status')).toHaveText('shown', { timeout: 20_000 });
  await expect(host.getByText('Question 2 of 2')).toBeVisible();
  await expect(screen.locator('body')).toBeVisible();
  expect(errors).toEqual([]);
});
