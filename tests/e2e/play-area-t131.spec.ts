import type { Page, TestInfo } from '@playwright/test';
import { test, expect, openDevice, seedTeams, dbPut, ev } from './helpers';
import { contrastProblems } from './contrast';

// T131 (#323): the play area stands out from the rest of the leader's page. Fake data only.
function gameData(id: string, practice: boolean, teamId: string): Record<string, unknown> {
  const now = Date.now();
  if (id === 'verse') return { status: 'open' };
  if (id === 'emoji') {
    return {
      status: 'open',
      practice,
      practiceRound: 1,
      currentQuestionId: 'q1',
      opensAt: now - 1000,
      endsAt: now + 120_000,
      // #331: the real game shows "Points in this game" and "Still to win" above the question.
      ...(practice ? {} : { points: { inGame: 120, stillToWin: 120 } }),
      question: {
        id: 'q1',
        level: 'easy',
        emojis: '🚢 🦁 🐘 🌈',
        options: { A: 'Fake option A', B: 'Fake option B', C: 'Fake option C', D: 'Fake option D' },
      },
    };
  }
  if (id === 'family-feud') {
    return {
      status: 'open',
      practice,
      practiceRound: 1,
      questionId: 'q1',
      questionText: 'Name a made-up thing',
      boxCount: 4,
      ...(practice ? {} : { points: { inGame: 120, stillToWin: 120 } }),
      opensAt: now - 1000,
      endsAt: now + 120_000,
    };
  }
  return {
    status: 'running',
    roundId: 'r1',
    practice,
    teamIds: { [teamId]: true },
    onScreen: true,
    opensAt: now - 1000,
    endsAt: now + 120_000,
    questions: [
      {
        question: 'Which made-up animal built a very large wooden boat before the heavy rain came to the whole land?',
        choices: { A: 'Fake option A', B: 'Fake option B', C: 'Fake option C', D: 'Fake option D' },
      },
    ],
  };
}

const GAMES = [
  { id: 'verse', label: 'Unscramble the verse', panel: 'verse-panel' },
  { id: 'emoji', label: 'Emoji Bible Puzzles', panel: 'emoji-panel' },
  { id: 'family-feud', label: 'Family Feud', panel: 'feud-panel' },
  { id: 'bonus', label: 'Bonus round', panel: 'bonus-panel' },
] as const;

type Theme = 'light' | 'dark';
const LOOK = {
  light: { background: 'rgb(239, 233, 253)', accent: 'rgb(106, 63, 201)', surface: 'rgb(255, 255, 255)', line: 'rgb(232, 230, 227)' },
  dark: { background: 'rgb(44, 37, 71)', accent: 'rgb(192, 166, 255)', surface: 'rgb(28, 32, 39)', line: 'rgb(50, 56, 67)' },
};

async function styles(phone: Page) {
  return phone.evaluate(() => {
    const pick = (selector: string) => {
      const el = document.querySelector(selector)!;
      const s = getComputedStyle(el);
      return {
        background: s.backgroundColor,
        border: s.borderTopColor,
        width: s.borderTopWidth,
        style: s.borderTopStyle,
        shadow: s.boxShadow,
      };
    };
    return { area: pick('.game-area'), other: pick('.team-members-section') };
  });
}

async function expectCalm(phone: Page, theme: Theme) {
  await expect(phone.locator('.game-area').getByText('No game is open right now.')).toBeVisible();
  await expect(phone.locator('.game-area')).not.toHaveClass(/game-area--playing/);
  await expect(phone.locator('.game-area .game-play-title')).toHaveCount(0);
  const s = await styles(phone);
  expect(s.area).toEqual(s.other);
  expect(s.area.background).toBe(LOOK[theme].surface);
}

async function expectCommon(phone: Page, theme: Theme, label: string) {
  const area = phone.locator('.game-area');
  await expect(area).toHaveClass(/game-area--playing/);
  await expect(phone.locator('html')).toHaveAttribute('data-theme', theme);
  await phone.evaluate(() => document.fonts.ready);

  const s = await styles(phone);
  expect(s.area.background).toBe(LOOK[theme].background);
  expect(s.area.border).toBe(LOOK[theme].accent);
  expect(s.area.width).toBe('2px');
  expect(s.area.background).not.toBe(s.other.background);
  expect(s.area.border).not.toBe(s.other.border);
  expect(s.other.background).toBe(LOOK[theme].surface);

  const header = area.locator('.game-play-title');
  await expect(header).toHaveCount(1);
  await expect(header).toBeVisible();
  await expect(header).toHaveText(label);
  await expect(area.getByRole('heading', { name: label, exact: true })).toHaveCount(1);

  const problems = await phone.evaluate(() => {
    const out: string[] = [];
    const area = document.querySelector<HTMLElement>('.game-area')!;
    const a = area.getBoundingClientRect();
    if (a.left < 0 || a.right > 360) out.push('play area is outside the screen');
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('page scrolls sideways');
    if (area.scrollWidth > area.clientWidth) out.push('play area content is wider than the play area');
    if (getComputedStyle(area).backgroundColor === getComputedStyle(document.querySelector('.team-banner')!).backgroundColor) {
      out.push('play area uses the team color');
    }
    for (const el of [area, ...Array.from(area.querySelectorAll<HTMLElement>('*'))]) {
      const cs = getComputedStyle(el);
      // The timer bar shrinks as time runs out; nothing else may move.
      if (el.classList.contains('emoji-panel-bar-fill')) continue;
      if (cs.animationName !== 'none') out.push('animation on ' + el.className);
      if (cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0) && !el.matches('button')) {
        out.push('transition on ' + el.className);
      }
      if (el.closest('.game-slot') && (el.matches('button, input, select, h3, p') || el.classList.contains('game-waiting'))) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.left < a.left - 1 || r.right > a.right + 1)) out.push('cut off sideways: ' + (el.textContent || el.tagName));
      }
    }
    return out;
  });
  expect(problems).toEqual([]);
  expect(await contrastProblems(phone)).toEqual([]);
}

/** The whole play area is on the 360x640 screen without scrolling. */
async function expectFits(phone: Page) {
  const fit = await phone.evaluate(() => {
    const area = document.querySelector('.game-area')!;
    const r = area.getBoundingClientRect();
    const header = document.querySelector('.app-header')?.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, scrollY: window.scrollY, headerBottom: header?.bottom ?? 0 };
  });
  expect(fit.scrollY).toBe(0);
  expect(fit.top).toBeGreaterThanOrEqual(fit.headerBottom - 1);
  expect(fit.bottom).toBeLessThanOrEqual(640);
}

async function shot(phone: Page, info: TestInfo, name: string) {
  const path = info.outputPath(name + '.png');
  await phone.screenshot({ path });
}

for (const theme of ['light', 'dark'] as const) {
  const color = theme === 'light' ? 'white' : 'black';
  test('play area for all four games at 360x640, ' + theme + ' (T131)', async ({ browser, eventId }, info) => {
    const errors: string[] = [];
    const teams = await seedTeams(eventId, 6);
    const team = teams.find((t) => t.color === color)!;
    await dbPut(ev(eventId, 'teams/' + team.id + '/packetNumber'), 1);
    const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 640, errors });
    await phone.emulateMedia({ colorScheme: theme });
    await expect(phone.locator('html')).toHaveAttribute('data-theme', theme);
    await expectCalm(phone, theme);

    const area = phone.locator('.game-area');
    for (const practice of [false, true]) {
      for (const game of GAMES) {
        if (practice && game.id === 'verse') continue;
        const name = game.id + (practice ? '-practice' : '') + '-' + theme;
        await dbPut(ev(eventId, 'games'), { [game.id]: gameData(game.id, practice, team.id) });
        await expect(area.getByRole('heading', { name: game.label, exact: true })).toBeVisible();
        await expect(area.getByTestId(game.panel)).not.toContainText('Loading…');
        if (practice) await expect(area.getByText('Practice, no points', { exact: true })).toBeVisible();
        if (!practice && (game.id === 'emoji' || game.id === 'family-feud')) await expect(area.getByTestId('game-points')).toBeVisible();

        await expectCommon(phone, theme, game.label);

        const controls = await area.evaluate((el) =>
          Array.from(el.querySelectorAll<HTMLElement>('.emoji-choice, .bonus-choice, .emoji-submit, .emoji-panel-timer, .bonus-panel-timer, .feud-timer, .feud-box input, .verse-form input, .verse-form select, .verse-form button[type="submit"], .feud-submit')).map((c) => {
            const r = c.getBoundingClientRect();
            return { cls: c.className || c.tagName, width: r.width, height: r.height, font: parseFloat(getComputedStyle(c).fontSize) };
          }),
        );
        expect(controls.length).toBeGreaterThan(0);
        for (const c of controls) {
          const timer = c.cls.includes('timer');
          if (timer) {
            expect(c.font, c.cls).toBeGreaterThanOrEqual(22);
            expect(c.height, c.cls).toBeGreaterThanOrEqual(33);
          } else if (c.cls.includes('emoji-choice')) {
            expect(c.height, c.cls).toBeGreaterThanOrEqual(54);
            expect(c.font, c.cls).toBeGreaterThanOrEqual(17);
          } else if (c.cls.includes('bonus-choice')) {
            expect(c.height, c.cls).toBeGreaterThanOrEqual(56);
            expect(c.font, c.cls).toBeGreaterThanOrEqual(17);
          } else if (c.cls.includes('emoji-submit')) {
            expect(c.height, c.cls).toBeGreaterThanOrEqual(52);
            expect(c.font, c.cls).toBeGreaterThanOrEqual(17);
          } else if (c.cls.includes('feud-submit')) {
            expect(c.height, c.cls).toBeGreaterThanOrEqual(44);
            expect(c.font, c.cls).toBeGreaterThanOrEqual(16);
          } else {
            expect(c.height, c.cls).toBeGreaterThanOrEqual(44);
            expect(c.font, c.cls).toBeGreaterThanOrEqual(16);
          }
        }

        if (game.id === 'emoji' || game.id === 'bonus') await expectFits(phone);
        if (game.id === 'emoji') {
          // #331: Submit also stays on the screen with the 34px demo mode banner above the page.
          const submit = await area.locator('.emoji-submit').boundingBox();
          expect(submit!.y + submit!.height, 'Submit bottom').toBeLessThanOrEqual(640 - 34);
        }
        await shot(phone, info, name);

        // Changing the team color does not change the play area.
        const other = color === 'white' ? 'black' : 'white';
        await dbPut(ev(eventId, 'teams/' + team.id + '/color'), other);
        await expect(phone.getByTestId('team-banner')).toHaveAttribute('data-color', other);
        const changed = await styles(phone);
        expect(changed.area.background).toBe(LOOK[theme].background);
        expect(changed.area.border).toBe(LOOK[theme].accent);
        await dbPut(ev(eventId, 'teams/' + team.id + '/color'), color);
        await expect(phone.getByTestId('team-banner')).toHaveAttribute('data-color', color);

        await dbPut(ev(eventId, 'games'), null);
        await expectCalm(phone, theme);
      }
    }
    await shot(phone, info, 'idle-' + theme);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('waiting messages are centered cards at 360x640, ' + theme + ' (T131)', async ({ browser, eventId }, info) => {
    const errors: string[] = [];
    const teams = await seedTeams(eventId, 6);
    const team = teams.find((t) => t.color === color)!;
    const phone = await openDevice(browser, eventId, '/t/' + team.code, { width: 360, height: 640, errors });
    await phone.emulateMedia({ colorScheme: theme });

    for (const practice of [false, true]) {
      for (const game of GAMES.filter((g) => g.id !== 'verse')) {
        const cases: { data: Record<string, unknown>; message: string; icon: string }[] =
          game.id === 'bonus'
            ? [
                {
                  data: { status: 'offered', practice },
                  message: 'Bonus round: watch the big screen!',
                  icon: 'screen',
                },
              ]
            : [
                { data: { status: { open: true }, practice }, message: 'Waiting for the next question…', icon: 'clock' },
                {
                  data: { ...(gameData(game.id, practice, team.id) as Record<string, unknown>), status: { status: 'shown', state: 'open' } },
                  message: 'Look at the big screen',
                  icon: 'screen',
                },
              ];
        for (const c of cases) {
          await dbPut(ev(eventId, 'games'), { [game.id]: c.data });
          const card = phone.locator('.game-area .game-waiting');
          await expect(card).toHaveText(c.message);
          await expect(card.locator('svg[data-icon="' + c.icon + '"]')).toBeVisible();
          await expectCommon(phone, theme, game.label);
          await expectFits(phone);
          const layout = await card.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const svg = el.querySelector('svg')!.getBoundingClientRect();
            const text = el.querySelector('span')!.getBoundingClientRect();
            const s = getComputedStyle(el);
            const area = el.closest('.game-area')!;
            return {
              textAlign: s.textAlign,
              background: s.backgroundColor,
              border: s.borderTopStyle,
              iconBottom: svg.bottom,
              textTop: text.top,
              iconOffset: Math.abs(svg.left + svg.width / 2 - (r.left + r.width / 2)),
              textOffset: Math.abs(text.left + text.width / 2 - (r.left + r.width / 2)),
              areaBackground: getComputedStyle(area).backgroundColor,
            };
          });
          expect(layout.textAlign).toBe('center');
          expect(layout.border).toBe('solid');
          expect(layout.background).toBe(LOOK[theme].surface);
          expect(layout.background).not.toBe(layout.areaBackground);
          expect(layout.iconBottom).toBeLessThanOrEqual(layout.textTop);
          expect(layout.iconOffset).toBeLessThanOrEqual(1);
          expect(layout.textOffset).toBeLessThanOrEqual(1);
          if (!practice) await shot(phone, info, 'waiting-' + game.id + '-' + c.icon + '-' + theme);
        }
      }
    }
    await dbPut(ev(eventId, 'games'), null);
    await expectCalm(phone, theme);
    expect(errors, errors.join('\n')).toEqual([]);
  });
}
