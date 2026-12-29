import type { Page } from '@playwright/test';
import { test, expect, openDevice, staffSignIn, seedTeams, fakeSettings, dbPut, dbGet, ev } from './helpers';

// T129 (#321): the verse result hides while another game is open. Fake data only.
async function expectOnlyBonus(phone: Page) {
  const area = phone.getByRole('region', { name: 'Games', exact: true });
  await expect(area.getByTestId('bonus-panel')).toBeVisible();
  await expect(area.getByRole('heading', { name: 'Games', exact: true })).toHaveCount(1);
  await expect(area.locator('.game-slot')).toHaveCount(1);
  await expect(area.locator('.game-slot')).toHaveAttribute('data-game-id', 'bonus');
  await expect(phone.getByTestId('verse-result')).toHaveCount(0);
  await expect(area.getByText('No game is open right now.')).toHaveCount(0);
}

test('the verse result hides during bonus round practice and comes back when it ends (T129)', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 2);
  for (const t of teams) await dbPut(ev(eventId, 'teams/' + t.id + '/packetNumber'), 1);
  await dbPut(ev(eventId, 'content/verse'), [
    { number: 1, book: 'Ruth', chapter: 1, verse: 1, text: 'fake verse words for the e2e test only' },
  ]);
  const { timers } = fakeSettings().timers;
  await dbPut(ev(eventId, 'settings/timers'), { timers: [...timers, { id: 'bonus', name: 'Bonus round', seconds: 8 }] });

  const host = await openDevice(browser, eventId, '/host/verse', { errors });
  await staffSignIn(host);
  const phone = await openDevice(browser, eventId, '/t/' + teams[0].code, { width: 360, height: 740, errors });
  const other = await openDevice(browser, eventId, '/t/' + teams[1].code, { width: 360, height: 740, errors });
  const area = phone.getByRole('region', { name: 'Games', exact: true });

  await host.getByRole('button', { name: 'Open the verse', exact: true }).click();
  await expect(host.getByTestId('verse-game-status')).toContainText('Open');
  await phone.getByLabel('Book', { exact: true }).fill('Ruth');
  await phone.getByLabel('Book', { exact: true }).blur();
  await phone.getByLabel('Chapter', { exact: true }).selectOption('1');
  await phone.getByLabel('Verse', { exact: true }).selectOption('3');
  await phone.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(phone.getByTestId('verse-status')).toHaveText('Saved. You can still edit until Game 1 starts.');

  await host.getByRole('button', { name: 'Lock and score now', exact: true }).click();
  await host.getByRole('button', { name: 'Yes, lock it', exact: true }).click();
  await expect(host.getByTestId('verse-game-status')).toHaveText('Locked and scored.');

  const card = area.getByTestId('verse-result');
  await expect(card.getByTestId('verse-result-word')).toHaveText('Close!');
  await expect(phone.getByTestId('verse-your-reference')).toHaveText('Ruth 1:3');
  await expect(other.getByTestId('verse-result-word')).toHaveText('No answer');
  await expect(area.getByText('No game is open right now.')).toHaveCount(0);
  const before = await card.innerHTML();
  const logBefore = await dbGet(ev(eventId, 'scoreLog'));

  // Start practice from the host; both phones change by themselves.
  await host.goto('/host/bonus?event=' + eventId);
  const practice = host.getByTestId('bonus-practice');
  await practice.locator('summary').click();
  for (const box of await practice.getByRole('checkbox').all()) await box.check();
  await practice.getByRole('button', { name: 'Start practice with 2 teams' }).click();

  await expectOnlyBonus(phone);
  await expectOnlyBonus(other);
  await expect(phone.getByTestId('bonus-panel')).toContainText('Practice, no points');

  // Score history keeps the result during the game.
  const history = phone.getByRole('region', { name: 'Score history' }).getByTestId('score-group-verse');
  await expect(history).toContainText('Your answer: Ruth 1:3');
  await expect(history.locator('summary')).toContainText('+7');
  await expect(
    other.getByRole('region', { name: 'Score history' }).getByTestId('score-group-verse'),
  ).toContainText('No answer');

  // A reload during the game must not flash the card or the empty message.
  await other.addInitScript(() => {
    const w = window as unknown as { gameAreaFlashes: string[] };
    w.gameAreaFlashes = [];
    new MutationObserver(() => {
      const a = document.querySelector('.game-area');
      if (!a) return;
      if (a.querySelector('[data-testid="verse-result"]')) w.gameAreaFlashes.push('verse result');
      if (a.textContent?.includes('No game is open right now.')) w.gameAreaFlashes.push('empty message');
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await other.reload();
  await expectOnlyBonus(other);

  // The finished practice round stays until the host ends it.
  const end = host.getByRole('button', { name: 'End practice', exact: true });
  await expect(end).toBeVisible({ timeout: 40_000 });
  await expect(phone.getByTestId('bonus-panel-result')).toBeVisible();
  await expectOnlyBonus(phone);
  await expectOnlyBonus(other);
  expect(await other.evaluate(() => (window as unknown as { gameAreaFlashes: string[] }).gameAreaFlashes)).toEqual([]);

  await end.click();
  await expect(card).toBeVisible();
  expect(await card.innerHTML()).toBe(before);
  await expect(other.getByTestId('verse-result-word')).toHaveText('No answer');
  for (const p of [phone, other]) {
    const games = p.getByRole('region', { name: 'Games', exact: true });
    await expect(games.locator('.game-slot')).toHaveCount(0);
    await expect(games.getByText('No game is open right now.')).toHaveCount(0);
  }
  expect(await dbGet(ev(eventId, 'scoreLog'))).toEqual(logBefore);
  expect(errors, errors.join('\n')).toEqual([]);
});
