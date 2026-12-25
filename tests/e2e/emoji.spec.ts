import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';

type ScoreEntry = { teamId: string; points: number; undone?: boolean };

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

test('emoji: start, countdown, shown, answers, lock, reveal, points, next question', async ({ browser, eventId }) => {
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

  await phones[0].getByRole('button', { name: /^B Fake option B1/ }).click();
  await expect(phones[0].getByText('Answer locked in')).toBeVisible();
  await phones[1].getByRole('button', { name: /^A Fake option A1/ }).click();
  await expect(phones[1].getByText('Answer locked in')).toBeVisible();

  await main.click(); // End time early
  await expect(host.getByTestId('emoji-status')).toHaveText('locked');
  await main.click(); // Reveal answer
  await expect(host.getByTestId('emoji-status')).toHaveText('revealed');

  await expect
    .poll(async () => {
      const log = (await dbGet<Record<string, ScoreEntry>>(ev(eventId, 'scoreLog'))) ?? {};
      return Object.values(log)
        .filter((e) => !e.undone)
        .map((e) => ({ teamId: e.teamId, points: e.points }));
    })
    .toEqual([{ teamId: teams[0].id, points: 1 }]);
  await expect(phones[0].getByText(/correct/i).first()).toBeVisible();
  await expect(phones[0].getByTestId('team-score')).toHaveText('1');
  await expect(phones[1].getByTestId('team-score')).toHaveText('0');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[0].id}"]`).getByTestId('board-points')).toHaveText('1');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[1].id}"]`).getByTestId('board-points')).toHaveText('0');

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
