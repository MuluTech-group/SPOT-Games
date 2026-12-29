import { dbPut, ev, expect, openDevice, seedTeams, test } from './helpers';

test('a leader sees the whole calculation of the points, with 0, minus, undone and the bonus round apart (#310)', async ({ browser, eventId }, testInfo) => {
  const errors: string[] = [];
  const [team, other] = await seedTeams(eventId, 2);
  const entry = (points: number, at: number, activityId: string, reason: string, more = {}) => ({
    teamId: team.id, points, at, activityId, reason, categoryId: 'games', byRole: 'host', undone: false, ...more,
  });
  await dbPut(ev(eventId, 'scoreLog'), {
    ['early-' + team.id]: entry(5, 1, 'early-arrival', 'Early arrival: place 1'),
    ['early-' + other.id]: { ...entry(5, 1, 'early-arrival', 'Early arrival: place 2'), teamId: other.id },
    e1: entry(2, 10, 'emoji-easy', 'Emoji easy [emoji:q1]'),
    e2: { ...entry(5, 20, 'emoji-hard', 'Emoji hard [emoji:q2]'), teamId: other.id },
    ['feud-f1-' + team.id]: entry(40, 30, 'family-feud', 'Family Feud: Fake question [feud:f1]'),
    ['feud-f2-' + team.id]: entry(0, 40, 'family-feud', 'Family Feud: Fake question [feud:f2]'),
    m1: entry(9, 41, 'manual', 'Fake prize', { undone: true }),
    m2: entry(-4, 42, 'manual', 'Fake reason'),
  });
  await dbPut(ev(eventId, 'games/emoji/playedAt'), { q1: 10, q2: 20, q3: 25 });
  await dbPut(ev(eventId, 'games/verse'), { status: 'locked', scored: true });
  await dbPut(ev(eventId, 'games/bonus'), { status: 'done', roundId: 'r1', teamIds: { [team.id]: true }, scores: { roundId: 'r1', teams: { [team.id]: { right: 4, wrong: 2, score: 10 } } } });
  await dbPut(ev(eventId, 'submissions/emoji/q2/' + team.id), { choice: 'A', at: 15 });
  await dbPut(ev(eventId, 'submissions/family-feud/f1/' + team.id), {
    boxes: ['a', 'b', 'c'], updatedAt: 29, result: { rows: [20, 14, 6].map((points, box) => ({ box, result: 'match', points, rank: box + 1 })), total: 40, bonus: 0, scoredAt: 30 },
  });
  const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 740, errors });
  const history = phone.getByRole('region', { name: 'Score history' });
  for (const [group, points] of [['early-arrival', '+5'], ['verse', '0'], ['emoji', '+2'], ['family-feud', '+40'], ['other', '\u22124']]) {
    const box = history.getByTestId('score-group-' + group);
    await expect(box.locator('summary')).toContainText(points, { timeout: 5000 });
    if (!(await box.getByRole('listitem').first().isVisible())) await box.locator('summary').click();
    await expect(box.getByRole('listitem').first()).toBeVisible();
  }
  await expect(history.getByTestId('score-group-emoji').getByRole('listitem')).toHaveText(['Question 1Correct +2+2', 'Question 2Wrong answer0', 'Question 3No answer0']);
  await expect(history.getByTestId('score-group-family-feud').getByRole('listitem')).toHaveText(['Question 120 + 14 + 6+40', 'Question 2No answer0']);
  await expect(history.getByTestId('score-history-total')).toHaveText('Total43');
  await expect(phone.getByTestId('team-score')).toHaveText('43');
  await expect(history.getByTestId('score-group-bonus')).toContainText('+10');
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await history.screenshot({ path: testInfo.outputPath('score-history.png') });
  // A closed game stays closed when new points come in.
  await history.getByTestId('score-group-other').locator('summary').click();
  await dbPut(ev(eventId, 'scoreLog/m3'), entry(1, 50, 'manual', 'Fake point'));
  await expect(history.getByTestId('score-history-total')).toHaveText('Total44');
  await expect(history.getByTestId('score-group-other').getByRole('listitem').first()).toBeHidden();
  expect(errors).toEqual([]);
});
