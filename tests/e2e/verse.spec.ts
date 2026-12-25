import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';

type ScoreEntry = { teamId: string; points: number; undone?: boolean };

test('scrambled verse: open, submit, approve, points once', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 2);
  await dbPut(ev(eventId, 'content/verse'), { reference: 'Test 1:1', text: 'fake verse words for the e2e test only' });

  const host = await openDevice(browser, eventId, '/host/verse', { errors });
  await staffSignIn(host);
  const board = await openDevice(browser, eventId, '/board', { width: 1280, height: 720, errors });
  const phones = [];
  for (const t of teams) phones.push(await openDevice(browser, eventId, '/t/' + t.code, { width: 360, height: 740, errors }));

  const main = host.getByTestId('verse-main-button');
  await expect(host.getByTestId('verse-game-status')).toHaveText('Closed');
  await main.click();
  await expect(host.getByTestId('verse-game-status')).toHaveText('Open', { timeout: 20_000 });

  await phones[0].getByLabel('Verse reference').fill('Test 1:1');
  await phones[0].getByLabel('Verse in order').fill('fake verse words for the e2e test only');
  await phones[0].getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(phones[0].getByTestId('verse-pending')).toBeVisible();

  const row = host.getByTestId('verse-submission').first();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /^Approve/ }).click();
  await expect(host.getByText('No submissions waiting.')).toBeVisible();
  await expect(phones[0].getByTestId('verse-result')).toBeVisible();

  const activeEntries = async () => {
    const log = (await dbGet<Record<string, ScoreEntry>>(ev(eventId, 'scoreLog'))) ?? {};
    return Object.values(log)
      .filter((e) => !e.undone)
      .map((e) => ({ teamId: e.teamId, points: e.points }));
  };
  await expect.poll(activeEntries).toEqual([{ teamId: teams[0].id, points: 10 }]);
  await expect(phones[0].getByTestId('team-score')).toHaveText('10');
  await expect(phones[1].getByTestId('team-score')).toHaveText('0');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[0].id}"]`).getByTestId('board-points')).toHaveText('10');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[1].id}"]`).getByTestId('board-points')).toHaveText('0');

  // Approving again is not possible: the submission left the queue, so points stay at one entry.
  await expect(host.getByTestId('verse-submission')).toHaveCount(0);
  expect(await activeEntries()).toEqual([{ teamId: teams[0].id, points: 10 }]);
  expect(errors).toEqual([]);
});
