import type { Browser, Page } from '@playwright/test';
import { test, expect, openDevice, staffSignIn, dbGet, dbPut, ev, COLORS } from './helpers';
import { longTimers, pressUntil } from './part2-helpers';
import { contrastProblems } from './contrast';

type Theme = 'light' | 'dark';
const THEMES: readonly Theme[] = ['light', 'dark'];
const BIG_SCREEN_PATHS = new Set(['/screen', '/board', '/winners']);

/** Records console errors and uncaught page errors. */
function watchErrors(page: Page, errors: string[], label: string) {
  page.on('pageerror', (e) => errors.push(label + ' pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(label + ' console: ' + m.text());
  });
}

async function sideways(page: Page) {
  return page.evaluate(() => {
    const d = document.documentElement;
    const b = document.body;
    return {
      doc: d.scrollWidth - d.clientWidth,
      body: b.scrollWidth - b.clientWidth,
    };
  });
}

/** Checks that no visible text element is clipped sideways or vertically inside its box. */
async function cutOffProblems(page: Page, width: number) {
  return page.evaluate((viewportWidth) => {
    const out: string[] = [];
    const label = (el: Element) =>
      el.tagName.toLowerCase() +
      (el.getAttribute('data-testid') ? '[' + el.getAttribute('data-testid') + ']' : '') +
      ' "' +
      (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) +
      '"';

    const visible = (el: Element) => {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return false;
      if (r.width <= 1 && r.height <= 1 && cs.overflow === 'hidden') return false;
      let p = el.parentElement;
      while (p && p !== document.body) {
        const pcs = getComputedStyle(p);
        if (pcs.overflowX !== 'visible' || pcs.overflowY !== 'visible') {
          const pr = p.getBoundingClientRect();
          if (r.bottom <= pr.top + 1 || r.top >= pr.bottom - 1 || r.right <= pr.left + 1 || r.left >= pr.right - 1) {
            return false;
          }
        }
        p = p.parentElement;
      }
      return true;
    };

    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      if (!visible(el)) continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      const ownText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim());
      if (!ownText) continue;

      const r = el.getBoundingClientRect();
      if (r.left < -1 || r.right > viewportWidth + 1) {
        out.push('extends past viewport sideways: ' + label(el));
      }

      // Skip intentionally scrollable wrappers (e.g. responsive tables with overflow-x: auto).
      let node: HTMLElement | null = el;
      while (node && node !== document.body) {
        const cs = getComputedStyle(node);
        const clipsX = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
        const clipsY = cs.overflowY === 'hidden' || cs.overflowY === 'clip';
        if (clipsX && node.scrollWidth > node.clientWidth + 1) {
          // Allow ellipsis on long team nicknames in leaderboards.
          const isEllipsis = cs.textOverflow === 'ellipsis' && Boolean(node.closest('.side-board, .board-page'));
          if (!isEllipsis) {
            out.push('text cut off sideways: ' + label(el) + ' in ' + label(node));
          }
          break;
        }
        if (clipsY && node.scrollHeight > node.clientHeight + 1 && node === el) {
          out.push('text cut off vertically: ' + label(el));
          break;
        }
        node = node.parentElement;
      }
    }
    return out;
  }, width);
}

/** 130 characters, made-up words. */
function chars130(tag: string) {
  const base = 'Fake choice ' + tag + ' with made up words for the layout test ';
  return (base + 'fake word '.repeat(20)).slice(0, 130).trimEnd().padEnd(130, 'y');
}

const LONG_EMOJI = [
  {
    id: 'e2e-emoji-long',
    level: 'hard',
    emojis: '🍎 🍌 🍇 🍉 🍒 🥝',
    options: { A: chars130('A'), B: chars130('B'), C: chars130('C'), D: chars130('D') },
    answer: 'B',
    reference: 'Fake 1:1',
    selected: true,
  },
];

/** Answers 4 to 10 have about 50 letters (#292). */
const LONG_FEUD = {
  id: 'e2e-feud-long',
  text: 'Fake feud question with ten answers for the layout test',
  // #319: a counting rule of 160 characters, shown under the question.
  rule: 'Fake rule for the layout test: fake words that are not counted here fake words that are not counted here fake words that are not counted here fake words that ar',
  order: 1,
  ready: true,
  multiplier: 1,
  wordList: null,
  answers: Array.from({ length: 10 }, (_, i) => ({ text: 'fake answer number ' + (i + 1) + (i > 2 ? ' about the garden animals here' : ''), aliases: [], stat: i % 2 ? '1064' : '150 fake chapters 20' })),
  offBoard: [],
};

async function seedLongTeams(eventId: string, count: number) {
  const teamMap: Record<string, unknown> = {};
  const guestMap: Record<string, unknown> = {};
  const nickMap: Record<string, unknown> = {};
  const teams: { id: string; name: string; code: string; color: string }[] = [];
  for (let i = 0; i < count; i++) {
    const c = COLORS[i % COLORS.length];
    const id = 'team-' + (i + 1);
    const code = 'E2E' + String(i + 1).padStart(2, '0') + 'Z';
    const name = 'Team ' + (i + 1) + ' ' + c.name;
    teamMap[id] = { name, color: c.id, code, teamNumber: i + 1, leaderGuestId: 'guest-' + (i + 1), createdAt: 1000 + i };
    guestMap['guest-' + (i + 1)] = { fullName: 'Fake Leader ' + (i + 1), teamId: id, isLeader: true, createdAt: 1000 + i };
    nickMap[id] = { text: 'Long Nickname ' + String(i + 1).padStart(2, '0'), at: 1000 + i };
    teams.push({ id, name, code, color: c.id });
  }
  await dbPut(ev(eventId, 'teams'), teamMap);
  await dbPut(ev(eventId, 'guests'), guestMap);
  await dbPut(ev(eventId, 'nicknames'), nickMap);
  await dbPut(
    ev(eventId, 'scoreLog'),
    Object.fromEntries(teams.map((t, i) => ['seed-' + t.id, { teamId: t.id, points: (i * 7) % 40, activityId: 'emoji-easy', at: 5000 + i }])),
  );
  return teams;
}

const STAFF_PAGES = [
  '/checkin',
  '/score',
  '/score/settings',
  '/earlybird',
  '/host',
  '/host/ready',
  '/host/rehearsal',
  '/host/verse',
  '/host/emoji',
  '/host/questions',
  '/host/winners',
  '/host/bonus',
  '/host/family-feud',
  '/settings',
  '/settings/event',
  '/screen',
];
const PUBLIC_PAGES = ['/', '/board', '/winners', '/help', '/no-such-page'];

for (const theme of THEMES) {
  for (const viewport of [
    { width: 360, height: 740 },
    { width: 1280, height: 800 },
  ]) {
    test(
      'layout & contrast: every route in ' + theme + ' at ' + viewport.width + 'px',
      async ({ browser, eventId }) => {
        const errors: string[] = [];
        const teams = await seedLongTeams(eventId, 12);
        await dbPut(ev(eventId, 'content/emoji'), LONG_EMOJI);
        await dbPut(ev(eventId, 'content/feud'), { [LONG_FEUD.id]: LONG_FEUD });
        await dbPut(ev(eventId, 'display/theme'), theme);

        // Include White, Black, and Yellow team phone pages so all tricky team colors are checked.
        const teamPages = ['white', 'black', 'yellow'].map((colorId) => {
          const team = teams.find((t) => t.color === colorId);
          if (!team) throw new Error('Missing seeded team for color ' + colorId);
          return '/t/' + team.code;
        });

        const problems: string[] = [];

        const checkPage = async (page: Page, path: string) => {
          await expect(page.locator('body')).not.toBeEmpty();
          await page.waitForLoadState('networkidle');
          await expect
            .poll(() => page.evaluate(() => document.documentElement.dataset.theme), { timeout: 10_000 })
            .toBe(theme);

          const where = path + ' (' + theme + ', ' + viewport.width + 'px)';
          const s = await sideways(page);
          if (s.doc > 0 || s.body > 0) problems.push(where + ': scrolls sideways: ' + JSON.stringify(s));

          if (path === '/checkin' && viewport.width === 360) {
            const counters = page.locator('.checkin-counters > div');
            await expect(counters).toHaveCount(3);
            for (let i = 0; i < 3; i++) {
              const box = await counters.nth(i).boundingBox();
              const text = (await counters.nth(i).innerText()).replace(/\s+/g, ' ').trim();
              if (!box || box.x < 0 || box.x + box.width > 360) {
                problems.push(where + ': counter "' + text + '" is not fully on the 360px screen: ' + JSON.stringify(box));
              }
            }
          }

          // Skip big-screen routes for cutOffProblems at 360px/1280x800 if they are checked at projector sizes,
          // but still verify sideways scroll, console errors, and contrast everywhere.
          if (!BIG_SCREEN_PATHS.has(path)) {
            for (const c of await cutOffProblems(page, viewport.width)) {
              problems.push(where + ': ' + c);
            }
          }

          for (const c of await contrastProblems(page)) {
            problems.push(where + ': ' + c);
          }
        };

        const openThemedContext = async () => {
          const ctx = await browser.newContext({ viewport, colorScheme: theme });
          await ctx.addInitScript((t) => {
            try {
              window.localStorage.setItem('spot-theme', t);
            } catch {
              /* ignore */
            }
          }, theme);
          return ctx;
        };

        // Public pages & team phones (White, Black, Yellow).
        const pubCtx = await openThemedContext();
        const pubPage = await pubCtx.newPage();
        watchErrors(pubPage, errors, 'public ' + theme + ' ' + viewport.width + 'px');
        for (const p of [...PUBLIC_PAGES, ...teamPages]) {
          await pubPage.goto(p + '?event=' + eventId);
          await checkPage(pubPage, p);
        }
        await pubCtx.close();

        // Staff pages: sign in once and visit every staff route in the same context.
        const staffCtx = await openThemedContext();
        const staffPage = await staffCtx.newPage();
        watchErrors(staffPage, errors, 'staff ' + theme + ' ' + viewport.width + 'px');
        let signedIn = false;
        for (const p of STAFF_PAGES) {
          await staffPage.goto(p + '?event=' + eventId);
          if (!signedIn) {
            await staffSignIn(staffPage);
            signedIn = true;
          }
          await checkPage(staffPage, p);
        }
        await staffCtx.close();

        expect(problems, problems.join('\n')).toEqual([]);
        expect(errors, errors.join('\n')).toEqual([]);
      },
    );
  }
}

/**
 * Waits until the layout stops moving: the leaderboard reorders its rows with a
 * short animation, so measure only when every text box is in the same place twice.
 */
async function settled(page: Page) {
  const snapshot = () =>
    page.evaluate(() =>
      Array.from(document.body.querySelectorAll<HTMLElement>('*'))
        // The timer bar shrinks every tick while a question is open; that is not a layout change.
        .filter((el) => !el.closest('.big-timer-bar, .big-timer-bar-fill'))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)].join(',');
        })
        .join(';'),
    );
  let last = await snapshot();
  await expect
    .poll(
      async () => {
        await page.waitForTimeout(250);
        const now = await snapshot();
        const same = now === last;
        last = now;
        return same;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
}

/** Projector checks: nothing sticks out of the viewport, and no text is cut off or covered. */
async function projectorProblems(page: Page, width: number, height: number) {
  return page.evaluate(
    ({ width, height }) => {
      const out: string[] = [];
      const d = document.documentElement;
      if (d.scrollWidth > d.clientWidth) out.push('page scrolls sideways: ' + d.scrollWidth + ' > ' + d.clientWidth);
      if (d.scrollHeight > d.clientHeight + 1) out.push('page scrolls down: ' + d.scrollHeight + ' > ' + d.clientHeight);

      const visible = (el: Element) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) return false;
        // Skip text that an ancestor with overflow hidden clips away completely
        // (for example rows past the last one shown on the leaderboard).
        let p = el.parentElement;
        while (p && p !== document.body) {
          const pcs = getComputedStyle(p);
          if (pcs.overflowX !== 'visible' || pcs.overflowY !== 'visible') {
            const pr = p.getBoundingClientRect();
            if (r.bottom <= pr.top + 1 || r.top >= pr.bottom - 1 || r.right <= pr.left + 1 || r.left >= pr.right - 1) return false;
          }
          p = p.parentElement;
        }
        return true;
      };
      const label = (el: Element) =>
        el.tagName.toLowerCase() +
        (el.getAttribute('data-testid') ? '[' + el.getAttribute('data-testid') + ']' : '') +
        ' "' + (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) + '"';

      // Leaf elements that show their own text.
      const leaves: HTMLElement[] = [];
      for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
        if (!visible(el)) continue;
        if (el.closest('[aria-hidden="true"]')) continue;
        const ownText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim());
        if (ownText) leaves.push(el);
      }

      for (const el of leaves) {
        const r = el.getBoundingClientRect();
        if (r.left < -1 || r.top < -1 || r.right > width + 1 || r.bottom > height + 1) {
          out.push('outside the screen: ' + label(el));
        }
        // A long nickname may end with "..." when the full team number (and the
        // color, when the label shows it) still fits (#125, #148). Anything else
        // cut off sideways is a problem.
        const nicknameShortenedOk = (node: HTMLElement) => {
          const text = (node.textContent ?? '').trim().replace(/\s+/g, ' ');
          if (node.classList.contains('side-board-team-nick') && node.closest('.side-board')) {
            const labelBox = node.parentElement;
            const base = labelBox?.querySelector<HTMLElement>(':scope > .side-board-team-base');
            if (!labelBox || !base || !/^Team \d+$/.test((base.textContent ?? '').trim())) return false;
            if (base.scrollWidth > base.clientWidth + 1) return false;
            const range = document.createRange();
            range.selectNodeContents(base);
            const baseText = range.getBoundingClientRect();
            const baseBox = base.getBoundingClientRect();
            const labelRect = labelBox.getBoundingClientRect();
            return (
              baseText.width <= baseBox.width + 1 &&
              baseText.right <= labelRect.right + 1 &&
              baseBox.left >= labelRect.left - 1
            );
          }
          const m = /^(Team \d+)(?:\s+(Red|Yellow|Blue|Black|Green|White))?(?=\s|$)/.exec(text);
          if (!m || !node.closest('.side-board, .board-page')) return false;
          let clip: HTMLElement | null = node;
          while (clip && getComputedStyle(clip).textOverflow !== 'ellipsis') clip = clip.parentElement;
          if (!clip) return false;
          const cs = getComputedStyle(node);
          const ctx = document.createElement('canvas').getContext('2d');
          if (!ctx) return false;
          ctx.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
          const need = ctx.measureText(m[0]).width;
          const ccs = getComputedStyle(clip);
          const room = clip.clientWidth - parseFloat(ccs.paddingLeft) - parseFloat(ccs.paddingRight);
          return need <= room + 1;
        };

        let node: HTMLElement | null = el;
        while (node && node !== document.body) {
          const cs = getComputedStyle(node);
          const clipsX = cs.overflowX !== 'visible';
          const clipsY = cs.overflowY !== 'visible';
          if (clipsX && node.scrollWidth > node.clientWidth + 1) {
            if (!nicknameShortenedOk(el) && !(el.textContent ?? '').startsWith('WWWW')) {
              out.push('text cut off sideways: ' + label(el) + ' in ' + label(node));
            }
            break;
          }
          // #350: a long nickname uses two lines there, and only one of 20 wide letters ends with "...".
          const widestNickname = el.matches('.side-board-team-nick.is-long') && (el.textContent ?? '').startsWith('WWWW');
          if (clipsY && node.scrollHeight > node.clientHeight + 1 && node === el && !widestNickname) {
            out.push('text cut off vertically: ' + label(el));
            break;
          }
          node = node.parentElement;
        }
        const cx = Math.min(width - 1, Math.max(0, r.left + r.width / 2));
        const cy = Math.min(height - 1, Math.max(0, r.top + r.height / 2));
        const top = document.elementFromPoint(cx, cy);
        if (top && top !== el && !el.contains(top) && !top.contains(el)) {
          out.push('covered: ' + label(el) + ' by ' + label(top));
        }
      }
      const head = document.querySelector<HTMLElement>('.side-board-cols-head:not(.is-score-hidden)');
      if (head && visible(head)) {
        const gameHead = head.querySelector<HTMLElement>('.side-board-col-game');
        const totalHead = head.querySelector<HTMLElement>('.side-board-col-total');
        if (gameHead && totalHead && visible(gameHead) && visible(totalHead)) {
          if (gameHead.scrollWidth > gameHead.clientWidth + 1) {
            out.push('side leaderboard game header overflows: ' + label(gameHead));
          }
          if (totalHead.scrollWidth > totalHead.clientWidth + 1) {
            out.push('side leaderboard total header overflows: ' + label(totalHead));
          }
          const gr = document.createRange();
          gr.selectNodeContents(gameHead);
          const tr = document.createRange();
          tr.selectNodeContents(totalHead);
          const gap = tr.getBoundingClientRect().left - gr.getBoundingClientRect().right;
          if (gap < 3) {
            out.push(
              'side leaderboard headers touch (' +
                gap.toFixed(1) +
                'px gap): ' +
                label(gameHead) +
                ' and ' +
                label(totalHead),
            );
          }
        }
      }
      return out;
    },
    { width, height },
  );
}

/** The emoji question, all 4 choices and both points boxes are inside the screen and not covered. */
async function emojiFitProblems(page: Page, width: number, height: number) {
  return page.evaluate(
    ({ width, height }) => {
      const out: string[] = [];
      const items: [string, Element | null][] = [
        ['question (emojis)', document.querySelector('[data-testid="emoji-screen-emojis"]')],
        ['points box "Points in this game"', document.querySelector('[data-testid="game-points-in-game"]')],
        ['points box "Still to win"', document.querySelector('[data-testid="game-points-still"]')],
      ];
      const choices = Array.from(document.querySelectorAll('.emoji-screen-options li'));
      if (choices.length !== 4) out.push('expected 4 choices, found ' + choices.length);
      choices.forEach((li, i) => items.push(['choice ' + 'ABCD'[i], li]));
      for (const [name, el] of items) {
        if (!el) {
          out.push(name + ' is missing');
          continue;
        }
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) out.push(name + ' is not shown');
        if (r.left < -1 || r.top < -1 || r.right > width + 1 || r.bottom > height + 1) {
          out.push(
            name + ' is outside the screen: ' + [r.left, r.top, r.right, r.bottom].map(Math.round).join(',') +
              ' in ' + width + 'x' + height,
          );
        }
        const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        if (top && top !== el && !el.contains(top) && !top.contains(el)) {
          out.push(name + ' is covered by ' + top.tagName.toLowerCase() + '.' + (top as HTMLElement).className);
        }
      }
      return out;
    },
    { width, height },
  );
}

/** #246: the card with the fastest teams is inside the question area, over nothing, with one line per team. */
async function fastestCardProblems(page: Page, testId: string) {
  return page.evaluate((id) => {
    const out: string[] = [];
    const card = document.querySelector<HTMLElement>('[data-testid="' + id + '"]');
    if (!card) return ['the card with the fastest teams is missing'];
    const c = card.getBoundingClientRect();
    const range = document.createRange();
    const others = Array.from(
      document.querySelectorAll(
        '.game-points-box, .emoji-screen h1, .emoji-screen-progress, .emoji-screen-emojis, .emoji-screen-options li, .emoji-screen-answer, .feud-screen-question, .feud-screen-board li, .side-board',
      ),
    );
    for (const el of others) {
      // Text is measured by its own width, because a paragraph fills the row.
      const box = el.getBoundingClientRect();
      const text = /^(H1|P)$/.test(el.tagName);
      if (text) range.selectNodeContents(el);
      const { left, right, width } = text ? range.getBoundingClientRect() : box;
      const r = { left, right, width, top: box.top, bottom: box.bottom };
      if (r.width && r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top) out.push('the card is over ' + el.className + ' ' + el.textContent);
    }
    const rows = [...card.querySelectorAll('li')];
    if (rows.length !== 3) out.push('the card has ' + rows.length + ' rows');
    for (const row of rows) {
      const bonus = row.querySelector('.fastest-teams-bonus')?.getBoundingClientRect();
      if ((bonus && bonus.right > c.right) || row.getBoundingClientRect().height > c.height / 3) out.push('a row wraps or sticks out: ' + row.textContent);
    }
    return out;
  }, testId);
}

/** T93: where the emojis and each choice are, to compare the steps of one question. */
const emojiPlaces = (page: Page) =>
  page.evaluate(() =>
    ['[data-testid="emoji-screen-emojis"]', '.emoji-screen-options li']
      .flatMap((selector) => Array.from(document.querySelectorAll(selector)))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return [r.left, r.top, r.right, r.bottom].map(Math.round).join(',');
      })
      .join(' | '),
  );

/** T93: the text of the side leaderboard is at least 12px from the card edges and between the two number columns. */
async function sideBoardGapProblems(page: Page) {
  return page.evaluate(() => {
    const MIN = 12;
    const out: string[] = [];
    const textBox = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect();
    };
    const card = document.querySelector('[data-testid="side-board"]')?.getBoundingClientRect();
    if (!card) return ['side leaderboard is missing'];
    const texts = document.querySelectorAll(
      '.side-board-title, .side-board-rank, .side-board-col-team, .side-board-col-game, .side-board-col-total, .side-board-pager',
    );
    for (const el of texts) {
      const r = textBox(el);
      // The place steps aside while the row shows its new points.
      if (r.width === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      const gap = Math.min(r.left - card.left, card.right - r.right, r.top - card.top, card.bottom - r.bottom);
      if (gap < MIN) out.push('side leaderboard "' + el.textContent + '" is ' + gap.toFixed(1) + 'px from the card edge');
    }
    const rows = document.querySelectorAll('[data-testid="side-board-row"]');
    if (rows.length !== 10) out.push('side leaderboard shows ' + rows.length + ' teams, not 10');
    for (const row of [...rows, document.querySelector('.side-board-cols-head')!]) {
      const gap =
        textBox(row.querySelector('.side-board-col-total')!).left - textBox(row.querySelector('.side-board-col-game')!).right;
      if (gap < MIN) out.push('side leaderboard points are ' + gap.toFixed(1) + 'px apart: ' + row.textContent);
    }
    return out;
  });
}

async function openProjector(browser: Browser, eventId: string, path: string, width: number, height: number, errors: string[]) {
  const page = await openDevice(browser, eventId, path, { width, height });
  watchErrors(page, errors, path + ' ' + width + 'x' + height);
  if (path === '/screen') await staffSignIn(page);
  return page;
}

for (const theme of THEMES) {
  for (const size of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
  ]) {
    test(
      'layout & contrast: projector pages in ' + theme + ' at ' + size.width + 'x' + size.height,
      async ({ browser, eventId }, testInfo) => {
        const errors: string[] = [];
        await seedLongTeams(eventId, 30);
        // #246: the three fastest teams have the widest names of 20 letters.
        for (const n of [1, 2, 3]) await dbPut(ev(eventId, 'nicknames/team-' + n), { text: 'WWWWWWWWWW WWWWWWW ' + n, at: 1 });
        await longTimers(eventId);
        await dbPut(ev(eventId, 'content/emoji'), LONG_EMOJI);
        await dbPut(ev(eventId, 'content/feud'), { [LONG_FEUD.id]: LONG_FEUD });
        await dbPut(ev(eventId, 'display/theme'), theme);

        const problems: string[] = [];
        const check = async (page: Page, where: string) => {
          await page.waitForLoadState('networkidle');
          await expect
            .poll(() => page.evaluate(() => document.documentElement.dataset.theme), { timeout: 10_000 })
            .toBe(theme);
          await settled(page);
          for (const f of await projectorProblems(page, size.width, size.height)) problems.push(where + ': ' + f);
          for (const f of await contrastProblems(page)) problems.push(where + ': ' + f);
        };

        const emojiHost = await openDevice(browser, eventId, '/host/emoji', { errors });
        await staffSignIn(emojiHost);
        const feudHost = await openDevice(browser, eventId, '/host/family-feud', { errors });
        await staffSignIn(feudHost);
        const screen = await openProjector(browser, eventId, '/screen', size.width, size.height, errors);
        const board = await openProjector(browser, eventId, '/board', size.width, size.height, errors);
        const winners = await openProjector(browser, eventId, '/winners', size.width, size.height, errors);

        await expect(board.getByTestId('board-page')).toBeVisible();
        await check(board, '/board leaderboard (' + theme + ')');
        await check(winners, '/winners idle (' + theme + ')');
        await check(screen, '/screen leaderboard (' + theme + ')');

        let firstPlaces: string | undefined;
        const emojiFit = async (where: string, revealed = false) => {
          await settled(screen);
          for (const f of await emojiFitProblems(screen, size.width, size.height)) problems.push(where + ': ' + f);
          for (const f of await sideBoardGapProblems(screen)) problems.push(where + ': ' + f);
          const bottom = await screen
            .locator('.emoji-screen-options')
            .evaluate((el) => Math.round(el.getBoundingClientRect().bottom));
          // T133 (#337): after the reveal the emojis and the choices move up on purpose, and the green
          // answer bar fills the lower part. Before the reveal they keep their place (T93).
          const barBottom = revealed
            ? await screen.locator('.emoji-screen-answer').evaluate((el) => Math.round(el.getBoundingClientRect().bottom))
            : bottom;
          if (barBottom <= size.height * 0.8) problems.push(where + ': the choices end at ' + bottom + 'px, the lower part is empty');
          const places = await emojiPlaces(screen);
          if (revealed) return;
          firstPlaces ??= places;
          if (places !== firstPlaces) problems.push(where + ': the emojis or choices moved: ' + firstPlaces + ' to ' + places);
        };

        // One total of four digits, the widest number in the side leaderboard.
        await dbPut(ev(eventId, 'scoreLog/big'), { teamId: 'team-1', points: 1300, activityId: 'verse', at: 9000 });

        // Emoji: 6 emojis, 4 choices of 130 characters.
        const emojiStatus = emojiHost.getByTestId('emoji-status');
        await emojiHost.getByTestId('emoji-main-button').click();
        // #247: after the countdown the first question opens by itself.
        await expect(emojiStatus).toHaveText('open', { timeout: 20_000 });
        await check(screen, '/screen emoji open (' + theme + ')');
        await emojiFit('/screen emoji open (' + theme + ')');
        for (const n of [1, 2, 3]) {
          const at = Date.now();
          await dbPut(ev(eventId, 'submissions/emoji/' + LONG_EMOJI[0].id + '/team-' + n), { choice: 'B', at, submittedAt: at });
        }
        await pressUntil(emojiHost, 'emoji-main-button', 'emoji-status', 'locked');
        await check(screen, '/screen emoji locked (' + theme + ')');
        await emojiFit('/screen emoji locked (' + theme + ')');
        await pressUntil(emojiHost, 'emoji-main-button', 'emoji-status', 'revealed');
        await expect(screen.getByTestId('emoji-screen-answer')).toBeVisible();
        await check(screen, '/screen emoji revealed (' + theme + ')');
        await emojiFit('/screen emoji revealed (' + theme + ')', true);
        for (const f of await fastestCardProblems(screen, 'emoji-screen-fastest')) problems.push('/screen emoji revealed: ' + f);
        await screen.screenshot({ path: testInfo.outputPath('emoji-fastest.png') });

        // End the emoji game so /screen follows Family Feud.
        await pressUntil(emojiHost, 'emoji-main-button', 'emoji-status', 'closed');

        // Family Feud practice: its label must not push the question under the card of the fastest teams.
        const feudStatus = feudHost.getByTestId('feud-status');
        await feudHost.getByTestId('feud-start-practice').click();
        await expect(feudStatus).toHaveText('open', { timeout: 20_000 });
        const practiceRound = await dbGet<number>(ev(eventId, 'games/family-feud/practiceRound'));
        for (const n of [1, 2, 3]) {
          await dbPut(ev(eventId, 'submissions/family-feud/practice/team-' + n), {
            boxes: ['Fake practice one'], submittedAt: Date.now(), updatedAt: Date.now(), practiceRound,
          });
        }
        await pressUntil(feudHost, 'feud-main-button', 'feud-status', 'locked');
        await feudHost.getByTestId('feud-reveal-all').click();
        await expect(feudStatus).toHaveText('revealed');
        await check(screen, '/screen feud practice revealed (' + theme + ')');
        for (const f of await fastestCardProblems(screen, 'feud-screen-fastest')) problems.push('/screen feud practice: ' + f);
        await screen.screenshot({ path: testInfo.outputPath('feud-practice.png') });
        await pressUntil(feudHost, 'feud-main-button', 'feud-status', 'closed');

        // Family Feud: 10 answers, shown, open, locked and revealed.
        await feudHost.getByTestId('feud-main-button').click();
        // #247: after the countdown the first question opens by itself.
        await expect(feudStatus).toHaveText('open', { timeout: 20_000 });
        await check(screen, '/screen feud open (' + theme + ')');
        for (const n of [1, 2, 3]) {
          await dbPut(ev(eventId, 'submissions/family-feud/' + LONG_FEUD.id + '/team-' + n), { boxes: ['fake answer number ' + n], submittedAt: Date.now() });
        }
        await pressUntil(feudHost, 'feud-main-button', 'feud-status', 'locked');
        await check(screen, '/screen feud locked (' + theme + ')');
        await feudHost.getByTestId('feud-reveal-all').click();
        await expect(feudStatus).toHaveText('revealed');
        await check(screen, '/screen feud revealed (' + theme + ')');
        // #261: each answer, its number and its points are fully inside the answer card, and never overlap.
        await expect(screen.locator('.feud-screen-board .feud-stat')).toHaveCount(10);
        problems.push(
          ...(await screen.evaluate(() => {
            const out: string[] = [];
            for (const li of document.querySelectorAll('.feud-screen-board li')) {
              const card = li.getBoundingClientRect();
              const parts = [...li.children].map((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return { name: el.classList[0] ?? 'number', box: range.getBoundingClientRect() };
              });
              for (const { name, box } of parts) {
                if (box.top < card.top - 1 || box.bottom > card.bottom + 1 || box.left < card.left || box.right > card.right) {
                  out.push('/screen feud revealed: ' + name + ' of answer ' + li.getAttribute('data-rank') + ' is cut off');
                }
              }
              const stat = parts.find((p) => p.name === 'feud-stat')?.box;
              const meta = parts.find((p) => p.name === 'feud-slot-meta')?.box;
              if (stat && meta && stat.right > meta.left) out.push('/screen feud revealed: the number does not fit beside the points');
            }
            return out;
          })),
        );
        for (const f of await fastestCardProblems(screen, 'feud-screen-fastest')) problems.push('/screen feud revealed: ' + f);
        await screen.screenshot({ path: testInfo.outputPath('feud-fastest.png') });

        expect(problems, problems.join('\n')).toEqual([]);
        expect(errors, errors.join('\n')).toEqual([]);
      },
    );
  }
}

test('the leaderboard on a phone shows place, team and total of 30 teams without sideways scrolling', async ({
  browser,
  eventId,
}) => {
  const teams = await seedLongTeams(eventId, 30);
  for (const [i, t] of teams.entries()) await dbPut(ev(eventId, 'nicknames/' + t.id), { text: 'WWWWWWWWWW WWWWWW ' + String(i + 1).padStart(2, '0'), at: 1 });
  // Three teams on places 1 to 3, large totals, and points outside the games ("Other").
  await dbPut(
    ev(eventId, 'scoreLog'),
    Object.fromEntries(
      teams.map((t, i) => [
        'seed-' + t.id,
        { teamId: t.id, points: 1300 - i, activityId: i % 2 ? 'manual' : 'emoji-easy', reason: 'Fake e2e score', at: 5000 + i },
      ]),
    ),
  );
  await dbPut(ev(eventId, 'display/boardTopN'), 30);
  const page = await openDevice(browser, eventId, '/board', { width: 390, height: 844 });
  await expect(page.getByTestId('board-row')).toHaveCount(30);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const found = await page.evaluate(() => {
      const out: string[] = [];
      const d = document.documentElement;
      if (d.scrollWidth > d.clientWidth) out.push('the page scrolls sideways');
      const table = document.querySelector('.board-table-scroll')!;
      if (table.scrollWidth > table.clientWidth) out.push('the table scrolls sideways');
      for (const row of document.querySelectorAll('[data-testid="board-row"]')) {
        const total = row.querySelector<HTMLElement>('[data-testid="board-points"]')!;
        const name = row.querySelector<HTMLElement>('.board-team-name')!;
        const t = total.getBoundingClientRect();
        if (t.width === 0 || t.right > innerWidth || total.scrollWidth > total.clientWidth) out.push('total outside: ' + total.textContent);
        if (name.getBoundingClientRect().width < 80) out.push('no room for the name');
        if (name.getBoundingClientRect().right > t.left) out.push('the name is over the total');
      }
      const cards = [...document.querySelectorAll('[data-testid="board-place-card"]')].map((c) => c.getBoundingClientRect());
      if (cards.length !== 3 || cards.some((c) => c.top !== cards[0].top || c.right > innerWidth)) out.push('the three cards are not in one row');
      for (const t of document.querySelectorAll('[data-testid="board-place-total"]')) if (t.scrollWidth > t.clientWidth) out.push('a card total is cut off');
      return out;
    });
    expect(found, 'at ' + width + ' px').toEqual([]);
  }
});

/** #319: every text of the Family Feud screen is fully visible, inside the game area and its own box. */
async function feudRuleFitProblems(page: Page, width: number, height: number) {
  return page.evaluate(
    ({ width, height }) => {
      const out: string[] = [];
      const root = document.querySelector<HTMLElement>('[data-testid="feud-screen"]');
      if (!root) return ['Family Feud screen is missing'];
      const area = root.getBoundingClientRect();
      const bounds = {
        left: Math.max(0, area.left),
        top: Math.max(0, area.top),
        right: Math.min(width, area.right),
        bottom: Math.min(height, area.bottom),
      };
      const inside = (a: DOMRect, b: { left: number; top: number; right: number; bottom: number }) =>
        a.left >= b.left - 1 && a.top >= b.top - 1 && a.right <= b.right + 1 && a.bottom <= b.bottom + 1;

      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const ctx = document.createElement('canvas').getContext('2d')!;
      const textBoxes: { text: string; rects: DOMRect[]; parent: HTMLElement }[] = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const value = (n.textContent ?? '').trim();
        const parent = n.parentElement;
        if (!value || !parent || parent.closest('[aria-hidden="true"]')) continue;
        let hidden = false;
        for (let p: HTMLElement | null = parent; p; p = p.parentElement) {
          const cs = getComputedStyle(p);
          if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) hidden = true;
        }
        if (hidden) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
        // Range boxes include the font's ascent and descent; use the height of the drawn letters to find real overlaps.
        const cs = getComputedStyle(parent);
        ctx.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
        const metrics = ctx.measureText(n.textContent ?? '');
        const ink = rects.map((r) => {
          const ratio = r.height / (metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent || r.height);
          const baseline = r.top + metrics.fontBoundingBoxAscent * ratio;
          const top = baseline - metrics.actualBoundingBoxAscent * ratio;
          const bottom = baseline + metrics.actualBoundingBoxDescent * ratio;
          return new DOMRect(r.left, top, r.width, Math.max(0, bottom - top));
        });
        textBoxes.push({ text: value, rects: ink, parent });
        for (const r of ink) {
          if (!inside(r, bounds)) out.push('outside the Family Feud screen: "' + value + '"');
          for (let p: HTMLElement | null = parent; p && p !== root; p = p.parentElement) {
            const cs = getComputedStyle(p);
            const clips = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
            if (clips && !inside(r, p.getBoundingClientRect())) {
              out.push('text cut off: "' + value + '" in ' + (p.className || p.tagName.toLowerCase()));
              break;
            }
          }
          for (const x of [r.left + 1, (r.left + r.right) / 2, r.right - 1]) {
            const y = (r.top + r.bottom) / 2;
            if (x < 0 || y < 0 || x >= width || y >= height) continue;
            const top = document.elementFromPoint(x, y);
            if (top && top !== parent && !parent.contains(top) && !top.contains(parent)) {
              out.push('covered: "' + value + '" by ' + (top.className || top.tagName.toLowerCase()));
              break;
            }
          }
        }
      }
      for (let i = 0; i < textBoxes.length; i++) {
        for (let j = i + 1; j < textBoxes.length; j++) {
          const a = textBoxes[i];
          const b = textBoxes[j];
          if (
            a.rects.some((x) =>
              b.rects.some(
                (y) => Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1,
              ),
            )
          ) {
            out.push('text overlaps: "' + a.text + '" and "' + b.text + '"');
          }
        }
      }
      const cards = Array.from(root.querySelectorAll<HTMLElement>('.feud-screen-board > li'));
      cards.forEach((card, i) => {
        const r = card.getBoundingClientRect();
        if (!inside(r, bounds)) out.push('answer card ' + (i + 1) + ' is outside the Family Feud screen');
        if (card.scrollHeight > card.clientHeight + 1 || card.scrollWidth > card.clientWidth + 1) {
          out.push('answer card ' + (i + 1) + ' cuts off its content');
        }
        const board = card.parentElement!.getBoundingClientRect();
        if (!inside(r, board)) out.push('answer card ' + (i + 1) + ' is outside the answer board');
        for (const other of cards.slice(i + 1)) {
          const o = other.getBoundingClientRect();
          if (Math.min(r.right, o.right) - Math.max(r.left, o.left) > 1 && Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 1) {
            out.push('answer cards ' + (i + 1) + ' and ' + other.getAttribute('data-rank') + ' overlap');
          }
        }
      });
      return Array.from(new Set(out));
    },
    { width, height },
  );
}

const T127_QUESTIONS = [
  'Name something that Test Guest A and Test Guest B might find outside in a large garden on a sunny afternoon',
  'Name something that Test Guest A and Test Guest B might find outside in a large garden on a sunny afternoon with their family while the birds sing beside the trees.',
];

for (const size of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(
    'layout: projector Family Feud with a long question, a 160-character rule and the side leaderboard at ' + size.width + 'x' + size.height + ' (T127)',
    async ({ browser, eventId }, testInfo) => {
      const errors: string[] = [];
      const feud = {
        ...LONG_FEUD,
        text: T127_QUESTIONS[0],
        answers: LONG_FEUD.answers.map((a, i) => ({ ...a, points: 100 - i * 10 })),
        fact: 'Fake fun fact: in a made-up garden, Test Guest A and Test Guest B found ten different things beside the trees.',
        source: 'Fake source book, chapter 1',
      };
      expect(feud.rule).toHaveLength(160);
      expect(T127_QUESTIONS[1]).toHaveLength(164);
      await seedLongTeams(eventId, 30);
      for (const n of [1, 2, 3]) await dbPut(ev(eventId, 'nicknames/team-' + n), { text: 'Fake Team ' + n, at: 1 });
      await longTimers(eventId);
      await dbPut(ev(eventId, 'content/feud'), { [feud.id]: feud });
      await dbPut(ev(eventId, 'display/sideBoard'), true);
      await dbPut(ev(eventId, 'display/theme'), 'light');

      const host = await openDevice(browser, eventId, '/host/family-feud', { errors });
      await staffSignIn(host);
      const screen = await openProjector(browser, eventId, '/screen', size.width, size.height, errors);
      const status = host.getByTestId('feud-status');
      await host.getByTestId('feud-main-button').click();
      await expect(status).toHaveText('open', { timeout: 20_000 });
      await expect(screen.getByTestId('screen-view')).toHaveAttribute('data-side-board', 'true');
      await expect(screen.getByTestId('side-board')).toBeVisible();
      // Three teams with different scores, so "Best this round" lists three teams.
      for (const n of [1, 2, 3]) {
        await dbPut(ev(eventId, 'submissions/family-feud/' + feud.id + '/team-' + n), {
          boxes: feud.answers.slice(n - 1, 3).map((a) => a.text),
          submittedAt: Date.now() + n,
        });
      }
      await pressUntil(host, 'feud-main-button', 'feud-status', 'locked');
      await host.getByTestId('feud-reveal-all').click();
      await expect(status).toHaveText('revealed');
      await expect(screen.locator('.feud-screen-board li[data-shown="true"]')).toHaveCount(10);

      const problems: string[] = [];
      const check = async (where: string, question: string) => {
        await dbPut(ev(eventId, 'content/feud/' + feud.id + '/text'), question);
        await expect(screen.getByTestId('feud-screen-question')).toHaveText(question + feud.rule);
        await expect(screen.getByTestId('feud-screen-rule')).toHaveText(feud.rule);
        await settled(screen);
        const label = where + ' (' + question.length + '-character question)';
        for (const f of [
          ...(await projectorProblems(screen, size.width, size.height)),
          ...(await feudRuleFitProblems(screen, size.width, size.height)),
        ]) {
          problems.push(label + ': ' + f);
        }
        for (const f of await contrastProblems(screen)) problems.push(label + ': ' + f);
        await screen.screenshot({ path: testInfo.outputPath(where.replace(/\W+/g, '-') + '-' + question.length + '.png') });
      };

      for (const question of T127_QUESTIONS) {
        await check('revealed answers', question);
        for (const [i, a] of feud.answers.entries()) {
          await expect(screen.locator('.feud-screen-board li').nth(i).locator('.feud-slot-text')).toHaveText(a.text);
        }
        problems.push(...(await fastestCardProblems(screen, 'feud-screen-fastest')));
      }

      await host.getByTestId('feud-results-toggle').click();
      await expect(screen.getByTestId('feud-results-stage')).toBeVisible();
      await expect(screen.getByTestId('feud-screen-best').locator('li')).toHaveCount(3);
      await expect(screen.getByTestId('feud-screen-fact')).toContainText(feud.fact);
      await expect(screen.getByTestId('feud-screen-source')).toHaveText(feud.source);
      for (const question of T127_QUESTIONS) await check('fun fact and results', question);
      problems.push(...(await fastestCardProblems(screen, 'feud-screen-fastest')));

      const unique = Array.from(new Set(problems));
      expect(unique, unique.join('\n')).toEqual([]);
      expect(errors, errors.join('\n')).toEqual([]);
    },
  );
}

/** #327: a long question without a counting rule keeps all 10 revealed answer cards readable. */
const T327_QUESTION =
  'Name something that Test Guest A and Test Guest B might find outside in a large garden on a sunny summer afternoon when they visit their friends and family together';

for (const size of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(
    'layout: projector Family Feud with a long question without a rule, 10 revealed answers and the side leaderboard at ' + size.width + 'x' + size.height + ' (#327)',
    async ({ browser, eventId }, testInfo) => {
      const errors: string[] = [];
      const answers = LONG_FEUD.answers.map((a, i) => ({ ...a, points: 100 - i * 10 }));
      const feud = { ...Object.fromEntries(Object.entries(LONG_FEUD).filter(([k]) => k !== 'rule')), id: LONG_FEUD.id, text: T327_QUESTION, answers };
      await seedLongTeams(eventId, 30);
      for (const n of [1, 2, 3]) await dbPut(ev(eventId, 'nicknames/team-' + n), { text: 'Fake Team ' + n, at: 1 });
      await longTimers(eventId);
      await dbPut(ev(eventId, 'content/feud'), { [feud.id]: feud });
      await dbPut(ev(eventId, 'display/sideBoard'), true);

      const host = await openDevice(browser, eventId, '/host/family-feud', { errors });
      await staffSignIn(host);
      const screen = await openProjector(browser, eventId, '/screen', size.width, size.height, errors);
      const status = host.getByTestId('feud-status');
      await host.getByTestId('feud-main-button').click();
      await expect(status).toHaveText('open', { timeout: 20_000 });
      await expect(screen.getByTestId('side-board')).toBeVisible();
      for (const n of [1, 2, 3]) {
        await dbPut(ev(eventId, 'submissions/family-feud/' + feud.id + '/team-' + n), {
          boxes: feud.answers.slice(n - 1, 3).map((a) => a.text),
          submittedAt: Date.now() + n,
        });
      }
      await pressUntil(host, 'feud-main-button', 'feud-status', 'locked');
      await host.getByTestId('feud-reveal-all').click();
      await expect(status).toHaveText('revealed');
      await expect(screen.locator('.feud-screen-board li[data-shown="true"]')).toHaveCount(10);
      await expect(screen.getByTestId('feud-screen-question')).toHaveText(T327_QUESTION);
      await expect(screen.getByTestId('feud-screen-rule')).toHaveCount(0);
      await settled(screen);
      for (const [i, a] of feud.answers.entries()) {
        await expect(screen.locator('.feud-screen-board li').nth(i).locator('.feud-slot-text')).toHaveText(a.text);
      }

      const problems = [
        ...(await projectorProblems(screen, size.width, size.height)),
        ...(await feudRuleFitProblems(screen, size.width, size.height)),
      ];
      await screen.screenshot({ path: testInfo.outputPath('revealed-no-rule.png') });
      const unique = Array.from(new Set(problems));
      expect(unique, unique.join('\n')).toEqual([]);
      expect(errors, errors.join('\n')).toEqual([]);
    },
  );
}

