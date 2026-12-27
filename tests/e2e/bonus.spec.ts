import type { Page } from '@playwright/test';
import { test, expect, openDevice, staffSignIn, seedTeams, fakeSettings, dbPut, dbGet, ev } from './helpers';
import { FEUD, pressUntil } from './part2-helpers';

// Bonus round (T79 to T83, #208 to #212). Made-up questions only: the right answers are A, B, C, D, A, ...
const QUESTIONS = Array.from({ length: 20 }, (_, i) => ({
  id: 'e2e-bonus-' + (i + 1),
  question: 'Made-up question ' + (i + 1) + '?',
  choices: { A: 'Pick A', B: 'Pick B', C: 'Pick C', D: 'Pick D' },
  answer: 'ABCD'[i % 4],
}));

/** Seeds team totals through the score log. */
async function seedTotals(eventId: string, points: Record<string, number>) {
  const entries = Object.entries(points).map(([teamId, p], i) => [
    'seed-' + teamId,
    { teamId, points: p, activityId: 'manual', reason: 'Fake e2e score', at: 5000 + i },
  ]);
  await dbPut(ev(eventId, 'scoreLog'), Object.fromEntries(entries));
}

async function setBonusSeconds(eventId: string, seconds: number) {
  const { timers } = fakeSettings().timers;
  await dbPut(ev(eventId, 'settings/timers'), { timers: [...timers, { id: 'bonus', name: 'Bonus round', seconds }] });
}

/** Team ids on the big screen from the top row to the bottom row. */
const raceRows = (screen: Page) =>
  screen
    .getByTestId('bonus-race-row')
    .evaluateAll((rows) =>
      rows
        .map((r) => r as HTMLElement)
        .sort((a, b) => Number(a.dataset.position) - Number(b.dataset.position))
        .map((r) => r.dataset.team),
    );

test('bonus round: a tie after Family Feud, two phones play, the big screen moves, the winners have the new order', async ({
  browser,
  eventId,
}) => {
  const errors: string[] = [];
  const teams = await seedTeams(eventId, 3);
  await seedTotals(eventId, { [teams[0].id]: 77, [teams[1].id]: 77, [teams[2].id]: 55 });
  await setBonusSeconds(eventId, 15);
  await dbPut(ev(eventId, 'content/feud'), Object.fromEntries(FEUD.map((q) => [q.id, q])));
  await dbPut(ev(eventId, 'content/bonus/questions'), QUESTIONS);

  const host = await openDevice(browser, eventId, '/host/family-feud', { errors });
  await staffSignIn(host);
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  await staffSignIn(screen);
  const phones: Page[] = [];
  for (const t of teams) phones.push(await openDevice(browser, eventId, '/t/' + t.code, { width: 360, height: 640, errors }));

  // Play the only Family Feud question. Nobody answers, so the tie stays.
  const main = host.getByTestId('feud-main-button');
  await main.click();
  await expect(host.getByTestId('feud-status')).toHaveText('shown', { timeout: 20_000 });
  await main.click();
  await expect(host.getByTestId('feud-status')).toHaveText('open');
  await expect(host.getByTestId('feud-status')).toHaveText('locked', { timeout: 20_000 });
  await pressUntil(host, 'feud-main-button', 'feud-status', 'revealed');
  await expect(phones[0].getByTestId('bonus-panel')).toHaveCount(0);
  await main.click(); // End game.
  await expect(host.getByTestId('feud-status')).toHaveText('closed');

  // The tied teams are called by themselves, without the place.
  await expect(phones[0].getByTestId('bonus-panel-offered')).toContainText('Your team is tied for a top 3 place!');
  await expect(phones[1].getByTestId('bonus-panel-offered')).toBeVisible();
  await expect(phones[2].getByText('Bonus round: watch the big screen!')).toBeVisible();
  await expect(phones[0].getByTestId('team-rank')).toHaveCount(0);
  // The big screen does not give the tie away either (#221).
  await expect(screen.getByTestId('board-hidden')).toBeVisible();
  await expect(screen.getByTestId('board-row')).toHaveCount(0);
  await phones[0].getByRole('button', { name: "We're ready" }).click();

  await host.goto('/host/bonus?event=' + eventId);
  await expect(host.getByTestId('bonus-ties')).toContainText('1st place, 77 points');
  await expect(host.getByTestId('bonus-status')).toContainText('1 of 2 teams are ready');
  const logBefore = await dbGet(ev(eventId, 'scoreLog'));
  await host.getByTestId('bonus-start').click();
  await expect(screen.getByTestId('bonus-race')).toHaveAttribute('data-phase', 'countdown');
  await expect(screen.getByTestId('bonus-race-row')).toHaveCount(2);

  // Team 1: one right, one wrong. Team 2: three right.
  const tap = async (phone: Page, n: number, choice: string) => {
    await expect(phone.getByTestId('bonus-panel-question')).toHaveText('Made-up question ' + n + '?');
    await phone.waitForTimeout(400); // A tap right after the last one counts as a double tap.
    await phone.locator('[data-choice="' + choice + '"]').click();
  };
  await expect(phones[0].getByTestId('bonus-panel-question')).toBeVisible({ timeout: 15_000 });
  await tap(phones[0], 1, 'A');
  await expect.poll(() => raceRows(screen)).toEqual([teams[0].id, teams[1].id]);
  await expect(screen.locator('[data-team="' + teams[0].id + '"]').getByTestId('bonus-race-score')).toHaveText('3');
  await tap(phones[0], 2, 'A');
  for (const [i, choice] of ['A', 'B', 'C'].entries()) await tap(phones[1], i + 1, choice);
  await expect.poll(() => raceRows(screen)).toEqual([teams[1].id, teams[0].id]);

  // No question, tied place or total on the big screen, and no right or wrong on the phone.
  const shown = await screen.getByTestId('bonus-race').innerText();
  expect(shown).not.toMatch(/Made-up|Pick|1st|77/);
  expect(await phones[0].getByTestId('bonus-panel').innerText()).not.toMatch(/right|wrong/i);

  await expect(screen.getByTestId('bonus-race-time-up')).toBeVisible({ timeout: 20_000 });
  await expect(phones[0].getByTestId('bonus-panel-time')).toContainText('Time!');
  await expect(screen.getByTestId('bonus-race')).toHaveAttribute('data-phase', 'done', { timeout: 20_000 });
  await expect(phones[0].getByTestId('bonus-panel-result')).toContainText('1 right, 1 wrong');
  await expect(host.getByTestId('bonus-scores').locator('[data-team="' + teams[1].id + '"]')).toContainText('9');
  expect(await dbGet(ev(eventId, 'scoreLog'))).toEqual(logBefore);

  // Winners: team 2 is 1st and team 1 is 2nd, with the same points.
  await host.goto('/host/winners?event=' + eventId);
  await expect(host.getByText('tie breaker').first()).toBeVisible();
  await host.getByRole('button', { name: 'Prepare', exact: true }).click();
  await expect(host.getByTestId('winners-step')).toContainText(/prepared/i);
  const frozen = await dbGet<{ teams: { teamId: string; rank: number; points: number }[] }>(ev(eventId, 'content/winners'));
  expect(frozen.teams.map((t) => [t.teamId, t.rank, t.points])).toEqual([
    [teams[1].id, 1, 77],
    [teams[0].id, 2, 77],
    [teams[2].id, 3, 55],
  ]);

  // Phones show the rank from 1st place on, also after End and a reload (#220).
  const nextStep = async (label: RegExp) => {
    await host.getByTestId('winners-next').click();
    await expect(host.getByTestId('winners-step')).toContainText(label);
  };
  await nextStep(/3rd place/);
  await nextStep(/2nd place/);
  await expect(phones[0].getByTestId('team-rank-hidden')).toBeVisible();
  await nextStep(/1st place/);
  await expect(phones[0].getByTestId('team-rank')).toHaveText('2 of 3');
  await expect(phones[1].getByTestId('team-rank')).toHaveText('1 of 3');
  await nextStep(/top 10/i);
  await host.getByRole('button', { name: 'End', exact: true }).click();
  await expect(host.getByTestId('winners-step')).toContainText('Not started');
  await expect(screen.getByTestId('board-row')).toHaveCount(3);
  await expect(screen.getByTestId('bonus-race')).toHaveCount(0);
  await phones[0].reload();
  await expect(phones[0].getByTestId('team-rank')).toHaveText('2 of 3');
  expect(errors).toEqual([]);
});

/** Seeds a round that is running, without a host. */
async function seedRunning(eventId: string, teamIds: string[], questions = QUESTIONS) {
  const now = Date.now();
  await dbPut(ev(eventId, 'games/bonus'), {
    status: 'running',
    roundId: 'r1',
    teamIds: Object.fromEntries(teamIds.map((id) => [id, true])),
    onScreen: true,
    opensAt: now - 1000,
    endsAt: now + 80_000,
    questions: questions.map(({ question, choices }) => ({ question, choices })),
    scores: {
      roundId: 'r1',
      teams: Object.fromEntries(teamIds.map((id, i) => [id, { right: i, wrong: 1, score: i * 3 - 1, lastRightAt: now }])),
    },
  });
}

test('bonus round on the big screen fits 2, 5 and 12 teams with long nicknames', async ({ browser, eventId }) => {
  const teams = await seedTeams(eventId, 12);
  const letters = 'ABCDEFGHIJKL';
  for (const [i, t] of teams.entries()) await dbPut(ev(eventId, 'nicknames/' + t.id), { text: 'WWWWWWWWWW WWWWWWWW' + letters[i], at: 1 });
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720 });
  await staffSignIn(screen);
  for (const [count, status] of [
    [2, 'running'],
    [5, 'running'],
    [12, 'running'],
    [12, 'done'],
  ] as const) {
    await seedRunning(eventId, teams.slice(0, count).map((t) => t.id));
    await dbPut(ev(eventId, 'games/bonus/status'), status);
    await expect(screen.getByTestId('bonus-race')).toHaveAttribute('data-phase', status === 'done' ? 'done' : 'open');
    await expect(screen.getByTestId('bonus-race-row')).toHaveCount(count);
    await expect(screen.getByText('WWWWWWWWWW WWWWWWWWA').first()).toBeVisible();
    for (const [width, height] of [
      [1280, 720],
      [1280, 800],
      [1920, 1080],
    ]) {
      await screen.setViewportSize({ width, height });
      await screen.waitForTimeout(400); // The rows slide for 300 ms.
      const problems = await screen.evaluate(() => {
        const out: string[] = [];
        const d = document.documentElement;
        if (d.scrollHeight > d.clientHeight || d.scrollWidth > d.clientWidth) out.push('the page scrolls');
        const boxes = [...document.querySelectorAll('[data-testid="bonus-race-row"]')].map((r) => r.getBoundingClientRect());
        for (const [i, b] of boxes.entries()) {
          if (b.top < 0 || b.left < 0 || b.bottom > innerHeight || b.right > innerWidth) out.push('row ' + i + ' is outside the screen');
          for (const o of boxes.slice(i + 1)) {
            if (b.top < o.bottom - 1 && o.top < b.bottom - 1 && b.left < o.right - 1 && o.left < b.right - 1) out.push('rows overlap');
          }
        }
        for (const n of document.querySelectorAll<HTMLElement>('.bonus-race-name')) if (n.scrollWidth > n.clientWidth) out.push('a name is cut off');
        return out;
      });
      expect(problems, count + ' teams, ' + status + ', at ' + width + 'x' + height).toEqual([]);
    }
  }
});

test('the longest bonus question fits a small phone without scrolling', async ({ browser, eventId }) => {
  const teams = await seedTeams(eventId, 2);
  // 90 letters, with choices of 30.
  const long = {
    id: 'long',
    question: 'Which of these made-up places in this made-up story was visited first by the travellers??',
    choices: { A: 'The village beside a long river', B: 'A mountain with a white temple', C: 'The market of the old harbour', D: 'A garden behind the city wall' },
    answer: 'A',
  };
  for (const c of 'ABCD' as const) long.choices[c as 'A'] = long.choices[c as 'A'].slice(0, 30);
  await seedRunning(eventId, teams.map((t) => t.id), [long]);
  for (const theme of ['light', 'dark'] as const) {
    const phone = await openDevice(browser, eventId, '/t/' + teams[0].code, { width: 360, height: 640 });
    await phone.emulateMedia({ colorScheme: theme });
    await expect(phone.getByTestId('bonus-panel-question')).toBeVisible();
    // Everything the leader needs is on one screen: timer, question and the four choices.
    // Whole pixels: positions can be a small part of a pixel off.
    const box = async (selector: string) => (await phone.locator(selector).boundingBox())!;
    const timer = await box('[data-testid="bonus-panel-timer"]');
    const last = await box('[data-choice="D"]');
    expect(Math.round(timer.y)).toBeGreaterThanOrEqual(0);
    expect(Math.round(last.y + last.height)).toBeLessThanOrEqual(640);
  }
});
