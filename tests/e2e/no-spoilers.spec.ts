import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';
import { EMOJI, FEUD, anonymousToken, anonRead, denied, longTimers, pressUntil } from './part2-helpers';

type ScoreEntry = { teamId: string; points: number; activityId?: string; undone?: boolean };

test('no spoilers: before the reveal, a phone cannot see or read an answer or points', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 2);
  await longTimers(eventId);
  await dbPut(ev(eventId, 'content/emoji'), EMOJI);
  await dbPut(ev(eventId, 'content/feud'), Object.fromEntries(FEUD.map((q) => [q.id, q])));

  const emojiHost = await openDevice(browser, eventId, '/host/emoji', { errors });
  await staffSignIn(emojiHost);
  const feudHost = await openDevice(browser, eventId, '/host/family-feud', { errors });
  await staffSignIn(feudHost);
  const phones = [];
  for (const t of teams) phones.push(await openDevice(browser, eventId, '/t/' + t.code, { width: 360, height: 740, errors }));
  const phone = phones[0];
  const token = await anonymousToken();

  const questionPoints = async () => {
    const log = (await dbGet<Record<string, ScoreEntry>>(ev(eventId, 'scoreLog'))) ?? {};
    return Object.values(log).filter((e) => e.activityId !== 'early-arrival').length;
  };

  // ---- Emoji ----
  const emojiStatus = emojiHost.getByTestId('emoji-status');
  await expect(emojiStatus).toHaveText('closed');
  await emojiHost.getByTestId('emoji-main-button').click();
  await expect(emojiStatus).toHaveText('shown', { timeout: 20_000 });
  await emojiHost.getByTestId('emoji-main-button').click();
  await expect(emojiStatus).toHaveText('open');

  await phone.getByRole('button', { name: /^A Fake option A1/ }).click();
  await phone.getByRole('button', { name: 'Submit answer A', exact: true }).click();
  await expect(phone.getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');
  await phones[1].getByRole('button', { name: /^B Fake option B1/ }).click();
  await phones[1].getByRole('button', { name: 'Submit answer B', exact: true }).click();
  await expect(phones[1].getByTestId('emoji-panel-status')).toHaveText('Your answer is in.');

  await pressUntil(emojiHost, 'emoji-main-button', 'emoji-status', 'locked');

  // UI: the locked phone shows its own choice, not the correct answer, the result or points.
  for (const p of phones) {
    await expect(p.getByTestId('emoji-panel')).toHaveAttribute('data-phase', 'locked');
    await expect(p.getByTestId('emoji-panel-result')).toHaveCount(0);
    // Only the game panel: the score history may show earlier points, such as early arrival.
    const text = await p.getByTestId('emoji-panel').innerText();
    expect(text).not.toMatch(/Correct!|Wrong\.|Answer:|\+\d+ speed bonus|\+\d+ point/);
    expect(await p.locator('body').innerText()).not.toContain('Fake 1:1');
  }
  await expect(phone.getByTestId('emoji-panel-locked')).toContainText('Your answer: A');

  // Rules and client state: the answer key is staff only, and the public game state has no answer yet.
  const content = await anonRead(ev(eventId, 'content/emoji'), token);
  expect(denied(content), 'content/emoji must be refused for a phone').toBe(true);
  const contentAll = await anonRead(ev(eventId, 'content'), token);
  expect(denied(contentAll), 'content must be refused for a phone').toBe(true);
  const game = await anonRead(ev(eventId, 'games/emoji'), token);
  expect(game.status).toBe(200);
  const gameJson = JSON.stringify(game.body);
  expect(gameJson).not.toContain('"answer"');
  expect(gameJson).not.toContain('"reference"');
  expect(await questionPoints()).toBe(0);
  // What the phone itself downloaded and stored has no answer key either.
  const stored = await phone.evaluate(() => JSON.stringify({ ...window.localStorage, ...window.sessionStorage }));
  expect(stored).not.toContain('Fake 1:1');

  // Reveal: now the phone may see the answer and its points.
  await pressUntil(emojiHost, 'emoji-main-button', 'emoji-status', 'revealed');
  await expect(phone.getByTestId('emoji-panel-result')).toContainText('Answer: B');
  await expect(phones[1].getByTestId('emoji-panel-result')).toContainText('Correct!');
  const revealedGame = await anonRead(ev(eventId, 'games/emoji'), token);
  expect(JSON.stringify(revealedGame.body)).toContain('"answer":"B"');

  // ---- Family Feud ----
  const feudStatus = feudHost.getByTestId('feud-status');
  await expect(feudStatus).toHaveText('closed');
  await feudHost.getByTestId('feud-main-button').click();
  await expect(feudStatus).toHaveText('shown', { timeout: 20_000 });
  await feudHost.getByTestId('feud-main-button').click();
  await expect(feudStatus).toHaveText('open');

  await phone.getByLabel('Answer 1', { exact: true }).fill('fakeanswer1x1');
  await phone.getByLabel('Answer 1', { exact: true }).blur();
  await phone.getByRole('button', { name: 'Submit answers', exact: true }).click();
  await phone.getByRole('button', { name: 'Yes, submit', exact: true }).click();
  await expect(phone.getByTestId('feud-save-status')).toHaveText('Your answers are in.');

  await pressUntil(feudHost, 'feud-main-button', 'feud-status', 'locked');
  await expect(phone.getByTestId('feud-panel')).toHaveAttribute('data-phase', 'locked');

  // Before any reveal: no board answer is in the public game state a phone can read.
  const feudBefore = await anonRead(ev(eventId, 'games/family-feud'), token);
  expect(feudBefore.status).toBe(200);
  for (const a of ['fakeanswer1x1', 'fakeanswer1x2', 'fakeanswer1x3', 'fakeanswer1x4']) {
    expect(JSON.stringify(feudBefore.body)).not.toContain(a);
  }
  for (const p of phones) {
    const text = await p.locator('body').innerText();
    for (const a of ['fakeanswer1x1', 'fakeanswer1x2', 'fakeanswer1x3', 'fakeanswer1x4']) expect(text).not.toContain(a);
  }

  // Reveal one answer only: the phone still must not see the answers that are not revealed, results or points.
  const row = feudHost.getByTestId('feud-answer-row-2');
  for (let attempt = 0; attempt < 4; attempt++) {
    await feudHost.getByTestId('feud-reveal-btn-2').click();
    try {
      await expect(row).toHaveClass(/feud-reveal-row-shown/, { timeout: 1500 });
      break;
    } catch {
      if (attempt === 3) await expect(row).toHaveClass(/feud-reveal-row-shown/);
    }
  }
  await expect(feudStatus).toHaveText('locked');
  for (const p of phones) {
    await expect(p.getByTestId('feud-total')).toHaveCount(0);
    await expect(p.locator('[data-testid^="feud-row-result-"]')).toHaveCount(0);
    const text = await p.getByTestId('feud-panel').innerText();
    for (const a of ['fakeanswer1x2', 'fakeanswer1x3', 'fakeanswer1x4']) expect(text).not.toContain(a);
    expect(text).not.toMatch(/Team total|\+\d+ speed bonus|\d+ pt/);
  }
  const feudContent = await anonRead(ev(eventId, 'content/feud'), token);
  expect(denied(feudContent), 'content/feud must be refused for a phone').toBe(true);
  const feudGame = await anonRead(ev(eventId, 'games/family-feud'), token);
  expect(feudGame.status).toBe(200);
  const feudJson = JSON.stringify(feudGame.body);
  // Answer 2 was revealed by the host (it is on the big screen). The others must stay secret.
  for (const a of ['fakeanswer1x1', 'fakeanswer1x3', 'fakeanswer1x4']) expect(feudJson).not.toContain(a);
  const own = await anonRead(ev(eventId, 'submissions/family-feud/e2e-feud-1/' + teams[0].id), token);
  expect(own.status).toBe(200);
  expect(JSON.stringify(own.body)).not.toContain('"result"');
  const feudEntries = async () => {
    const log = (await dbGet<Record<string, ScoreEntry>>(ev(eventId, 'scoreLog'))) ?? {};
    return Object.keys(log).filter((id) => id.startsWith('feud-')).length;
  };
  expect(await feudEntries()).toBe(0);

  // Reveal the rest: the board answers and the team results appear on the phone.
  for (let attempt = 0; attempt < 4; attempt++) {
    await feudHost.getByTestId('feud-reveal-all').last().click();
    try {
      await expect(feudStatus).toHaveText('revealed', { timeout: 1500 });
      break;
    } catch {
      if (attempt === 3) await expect(feudStatus).toHaveText('revealed');
    }
  }
  await expect(phone.getByTestId('feud-total')).toBeVisible();
  expect(errors).toEqual([]);
});
