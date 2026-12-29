import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';

type ScoreEntry = { teamId: string; points: number; activityId?: string; undone?: boolean };

// Two fake verses. Packet 1 has verse 1, packet 2 has verse 2.
const VERSES = [
  { number: 1, book: 'Ruth', chapter: 1, verse: 1, text: 'fake verse words for the e2e test only' },
  { number: 2, book: '1 Thessalonians', chapter: 2, verse: 12, text: 'other fake verse words for the e2e test only' },
];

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
];

test('scrambled verse: open, submit with book, chapter and verse, locked and scored when Game 1 starts, points once', async ({ browser, eventId }) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 3);
  await dbPut(ev(eventId, 'teams/' + teams[0].id + '/packetNumber'), 1);
  await dbPut(ev(eventId, 'teams/' + teams[1].id + '/packetNumber'), 2);
  await dbPut(ev(eventId, 'teams/' + teams[2].id + '/packetNumber'), 3);
  await dbPut(ev(eventId, 'content/verse'), VERSES);
  await dbPut(ev(eventId, 'content/emoji'), EMOJI);

  const host = await openDevice(browser, eventId, '/host/verse', { errors });
  await staffSignIn(host);
  const emojiHost = await openDevice(browser, eventId, '/host/emoji', { errors });
  await staffSignIn(emojiHost);
  const board = await openDevice(browser, eventId, '/board', { width: 1280, height: 720, errors });
  const phones = [];
  for (const t of teams) phones.push(await openDevice(browser, eventId, '/t/' + t.code, { width: 360, height: 740, errors }));

  await dbPut(ev(eventId, 'nicknames/' + teams[1].id), { text: 'Twenty Letters Names', at: 1 });
  // The laptop shows a reference only while the eye is held.
  const packets = host.getByTestId('verse-packets');
  await expect(packets.getByRole('row')).not.toHaveCount(0);
  await expect(packets).not.toContainText('Ruth');
  for (const size of [{ width: 360, height: 740 }, { width: 1280, height: 800 }]) {
    await host.setViewportSize(size);
    await expect(packets).toContainText('Twenty Letters Names');
    const eye = packets.getByRole('button', { name: 'Hold to show the reference of packet 2', exact: true });
    await eye.hover();
    const before = await eye.boundingBox();
    await host.mouse.down();
    await expect(packets.getByText('1 Thessalonians 2:12')).toHaveCount(1);
    // Nothing moves, so the button stays under the finger, also when the mouse moves a little.
    expect(await eye.boundingBox()).toEqual(before);
    await host.mouse.move(before!.x + before!.width / 2 + 2, before!.y + before!.height / 2 + 2);
    await expect(packets.getByText('1 Thessalonians 2:12')).toHaveCount(1);
    await host.mouse.up();
    await expect(packets).not.toContainText('Thess');
    // On a phone the table scrolls in its own box, and the page does not.
    const box = packets.locator('..');
    expect(await box.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(size.width === 360);
    expect(await host.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    // Headings stay whole.
    const heights = await packets.getByRole('columnheader').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(Math.max(...heights), String(size.width)).toBeLessThan(45);
  }
  await expect(packets).not.toContainText('Ruth');

  const status = host.getByTestId('verse-game-status');
  await expect(status).toHaveText('Closed. Open it early in the evening.');
  await host.getByRole('button', { name: 'Open the verse', exact: true }).click();
  await expect(status).toHaveText('Open. It locks by itself when Game 1 starts.');

  const fillVerse = async (phone: (typeof phones)[number], verse: number) => {
    await phone.getByLabel('Book', { exact: true }).fill('Ruth');
    await phone.getByLabel('Book', { exact: true }).blur();
    await phone.getByLabel('Chapter', { exact: true }).selectOption('1');
    await phone.getByLabel('Verse', { exact: true }).selectOption(String(verse));
    await expect(phone.getByTestId('verse-your-answer')).toContainText('Ruth 1:' + verse);
    await phone.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(phone.getByTestId('verse-status')).toHaveText('Saved. You can still edit until Game 1 starts.');
  };
  await fillVerse(phones[0], 1); // Team 1: the right reference.
  await fillVerse(phones[1], 9); // Team 2: submitted, but wrong.
  await fillVerse(phones[2], 6); // Team 3: packet 3 has verse 1 again, so 6 is close.

  const stored = async () => Object.keys((await dbGet<Record<string, unknown>>(ev(eventId, 'submissions/verse'))) ?? {}).sort();
  await expect.poll(stored).toEqual(teams.map((t) => t.id).sort());

  const activeEntries = async () => {
    const log = (await dbGet<Record<string, ScoreEntry>>(ev(eventId, 'scoreLog'))) ?? {};
    return Object.entries(log)
      .filter(([, e]) => !e.undone)
      .map(([id, e]) => ({ id, teamId: e.teamId, points: e.points, activityId: e.activityId }))
      .sort((a, b) => a.teamId.localeCompare(b.teamId) || a.id.localeCompare(b.id));
  };
  // Nothing is scored while the verse is open.
  expect(await activeEntries()).toEqual([]);

  // Game 1 starts: the verse locks and is scored by itself.
  await emojiHost.getByTestId('emoji-main-button').click();
  await expect(status).toHaveText('Locked and scored.');
  await expect(phones[0].getByTestId('verse-panel')).toHaveCount(0);

  // Correct: 10. Close: 7. Submitted but wrong: 2. One fixed entry per team.
  // Early arrival (T56): the teams have their leader but are not full, so each also gets 1 point when Game 1 starts.
  const expected = [
    { id: 'verse-' + teams[0].id, teamId: teams[0].id, points: 10, activityId: 'verse-correct' },
    { id: 'verse-' + teams[1].id, teamId: teams[1].id, points: 2, activityId: 'verse-tried' },
    { id: 'verse-' + teams[2].id, teamId: teams[2].id, points: 7, activityId: 'verse-close' },
    { id: 'early-' + teams[2].id, teamId: teams[2].id, points: 1, activityId: 'early-arrival' },
    { id: 'early-' + teams[0].id, teamId: teams[0].id, points: 1, activityId: 'early-arrival' },
    { id: 'early-' + teams[1].id, teamId: teams[1].id, points: 1, activityId: 'early-arrival' },
  ].sort((a, b) => a.teamId.localeCompare(b.teamId) || a.id.localeCompare(b.id));
  await expect.poll(activeEntries).toEqual(expected);
  await expect(phones[0].getByTestId('verse-result')).toContainText('Correct! +10 points');
  await expect(phones[1].getByTestId('verse-result')).toContainText('Not correct, but you tried: +2 points');
  await expect(phones[2].getByTestId('verse-result')).toContainText('Close! +7 points');
  await expect(phones[2].getByTestId('verse-result')).toContainText('The verse is Ruth 1:1.');
  // Totals include the 1 early arrival point of each team: 10 + 1 = 11, and 2 + 1 = 3.
  await expect(phones[0].getByTestId('team-score')).toHaveText('11');
  await expect(phones[1].getByTestId('team-score')).toHaveText('3');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[0].id}"]`).getByTestId('board-points')).toHaveText('11');
  await expect(board.locator(`[data-testid="board-row"][data-team="${teams[1].id}"]`).getByTestId('board-points')).toHaveText('3');

  // Points once: the verse stays locked through the emoji question, and each team keeps its one entry.
  await expect(emojiHost.getByTestId('emoji-status')).toHaveText('shown', { timeout: 20_000 });
  await emojiHost.getByTestId('emoji-main-button').click(); // Start answers
  await expect(emojiHost.getByTestId('emoji-status')).toHaveText('open');
  await expect(status).toHaveText('Locked and scored.');
  expect(await activeEntries()).toEqual(expected);
  expect(errors).toEqual([]);
});
