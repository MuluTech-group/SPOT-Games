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

const LONG_NICKNAME = 'TwentyLetterNickname'; // 20 letters, the longest nickname allowed.

/** Checks every name in a winners table is shown in full (wrapped, not cut with "..."). */
async function checkNamesShownInFull(page: import('@playwright/test').Page, table: string) {
  return page.evaluate((tableSel) => {
    const doc = document.documentElement;
    const names = Array.from(document.querySelectorAll<HTMLElement>(tableSel + ' .winners-table-name-text')).map((el) => {
      const cs = getComputedStyle(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      const rects = Array.from(range.getClientRects());
      const box = el.getBoundingClientRect();
      // Every piece of the text must sit inside the element's box (nothing clipped).
      const inside = rects.every(
        (r) => r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1,
      );
      const cell = el.closest('td')!.getBoundingClientRect();
      const inCell = box.top >= cell.top - 1 && box.bottom <= cell.bottom + 1;
      return {
        text: el.textContent?.trim() ?? '',
        whiteSpace: cs.whiteSpace,
        overflowWrap: cs.overflowWrap,
        textOverflow: cs.textOverflow,
        clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
        inside,
        inCell,
        lines: new Set(rects.map((r) => Math.round(r.top))).size,
      };
    });
    return { docOverflow: doc.scrollWidth > doc.clientWidth, names };
  }, table);
}

test('long names wrap in full at 360px and 320px, and confetti stays behind the text', async ({ browser, eventId }) => {
  const errors: string[] = [];
  expect(LONG_NICKNAME).toHaveLength(20);
  const teams = await seedTeams(eventId, 12);
  // Made-up names: team 1 is "White-12"; teams 2 and 3 have 20 letter nicknames.
  await dbPut(ev(eventId, 'teams/' + teams[0].id + '/name'), 'White-12');
  await dbPut(ev(eventId, 'nicknames/' + teams[1].id), { text: LONG_NICKNAME, at: 2000 });
  await dbPut(ev(eventId, 'nicknames/' + teams[2].id), { text: 'Abcdefghijklmnopqrst', at: 2000 });
  await dbPut(
    ev(eventId, 'scoreLog'),
    Object.fromEntries(
      teams.map((t, i) => [
        'seed-' + t.id,
        { teamId: t.id, points: 40 - i * 2, activityId: 'emoji-easy', reason: 'Fake e2e score', at: 5000 + i },
      ]),
    ),
  );

  const winnersHost = await openDevice(browser, eventId, '/host/winners', { width: 360, height: 740, errors });
  await staffSignIn(winnersHost);
  const winners = await openDevice(browser, eventId, '/winners', { width: 1280, height: 720, errors });

  await winnersHost.getByRole('button', { name: 'Prepare', exact: true }).click();
  const next = winnersHost.getByTestId('winners-next');
  const step = async () => (await dbGet<{ step?: string } | null>(ev(eventId, 'games/winners')))?.step;
  for (const want of ['third', 'second', 'first', 'top10']) {
    if ((await step()) === 'top10') break;
    await expect(next).toBeEnabled();
    await next.click();
    await expect.poll(step).not.toBe(want === 'third' ? 'prepared' : undefined);
  }
  await expect.poll(step).toBe('top10');
  await expect(winners.getByTestId('winners-top10')).toBeVisible();

  // Big screen (1280px): names stay on one line, as before.
  const big = await winners.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.winners-top10 .winners-table-name-text')).map(
      (el) => getComputedStyle(el).whiteSpace,
    ),
  );
  expect(big.length).toBe(10);
  for (const ws of big) expect(ws).toBe('nowrap');

  // Confetti is behind the title and the table.
  await expect(winners.getByTestId('winners-confetti')).toHaveCount(1);
  const layer = await winners.evaluate(() => {
    const confetti = document.querySelector<HTMLElement>('.winners-confetti')!;
    const title = document.querySelector<HTMLElement>('.winners-top10-title')!;
    const table = document.querySelector<HTMLElement>('[data-testid="winners-top10"]')!;
    const saved = confetti.style.pointerEvents;
    confetti.style.pointerEvents = 'auto'; // elementsFromPoint skips pointer-events: none elements.
    const onTopAt = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const stack = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const ci = stack.indexOf(confetti);
      const ei = stack.findIndex((s) => el === s || el.contains(s));
      return { found: ei >= 0, confettiAbove: ci >= 0 && ei >= 0 && ci < ei };
    };
    const result = {
      title: onTopAt(title),
      name: onTopAt(table.querySelector<HTMLElement>('.winners-table-name-text')!),
      confettiZ: getComputedStyle(confetti).zIndex,
    };
    confetti.style.pointerEvents = saved;
    return result;
  });
  expect(layer.title.found).toBe(true);
  expect(layer.title.confettiAbove).toBe(false);
  expect(layer.name.found).toBe(true);
  expect(layer.name.confettiAbove).toBe(false);

  for (const width of [360, 320]) {
    // /winners Top 10 on a phone.
    await winners.setViewportSize({ width, height: 740 });
    await expect(winners.getByTestId('winners-top10')).toBeVisible();
    const top10 = await checkNamesShownInFull(winners, '.winners-top10');
    expect(top10.docOverflow, 'no horizontal overflow at ' + width).toBe(false);
    expect(top10.names.length).toBe(10);
    const texts = top10.names.map((n) => n.text);
    expect(texts).toContain('White-12');
    expect(texts.some((t) => t.includes(LONG_NICKNAME))).toBe(true);
    for (const n of top10.names) {
      expect(n.whiteSpace, n.text).toBe('normal');
      expect(n.overflowWrap, n.text).toBe('anywhere');
      expect(n.clipped, n.text + ' clipped at ' + width).toBe(false);
      expect(n.inside, n.text + ' drawn outside its box at ' + width).toBe(true);
      expect(n.inCell, n.text + ' outside its cell at ' + width).toBe(true);
    }
    const long = top10.names.find((n) => n.text.includes(LONG_NICKNAME))!;
    expect(long.lines, 'long nickname wraps onto more than one line at ' + width).toBeGreaterThan(1);
    // Every row, including the last, can be reached (the phone may scroll).
    const lastVisible = await winners.evaluate(() => {
      const screen = document.querySelector<HTMLElement>('.winners-screen')!;
      screen.scrollTop = screen.scrollHeight;
      const rows = document.querySelectorAll('.winners-top10 tbody tr');
      const last = rows[rows.length - 1].getBoundingClientRect();
      const sr = screen.getBoundingClientRect();
      screen.scrollTop = 0;
      return last.bottom <= sr.bottom + 1 && last.top >= sr.top - 1;
    });
    expect(lastVisible, 'last row reachable at ' + width).toBe(true);

    // /host/winners preview on a phone.
    await winnersHost.setViewportSize({ width, height: 740 });
    await expect(winnersHost.getByTestId('winners-preview')).toBeVisible();
    const preview = await checkNamesShownInFull(winnersHost, '.winners-preview');
    expect(preview.docOverflow, 'host preview no horizontal overflow at ' + width).toBe(false);
    expect(preview.names.length).toBe(3);
    const ptexts = preview.names.map((n) => n.text);
    expect(ptexts).toContain('White-12');
    expect(ptexts.some((t) => t.includes(LONG_NICKNAME))).toBe(true);
    for (const n of preview.names) {
      expect(n.whiteSpace, n.text).toBe('normal');
      expect(n.overflowWrap, n.text).toBe('anywhere');
      expect(n.clipped, n.text + ' clipped in preview at ' + width).toBe(false);
      expect(n.inside, n.text + ' drawn outside its box in preview at ' + width).toBe(true);
    }
  }

  expect(errors).toEqual([]);
});
