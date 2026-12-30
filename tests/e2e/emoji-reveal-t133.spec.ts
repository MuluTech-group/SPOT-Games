import type { Page } from '@playwright/test';
import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, ev } from './helpers';
import { contrastProblems } from './contrast';

// T133 (#337): after "Reveal answer" in Emoji Bible Puzzles on the big screen, the emojis and the
// choices move up and the answer stands on a slim green bar at the bottom, fully visible.
// Fake data only.

const SIZES = [
  { width: 1280, height: 720 },
  { width: 1512, height: 860 },
  { width: 1920, height: 1080 },
] as const;

function chars(n: number, tag: string) {
  const base = 'Fake choice ' + tag + ' with made up words for the layout test ';
  return (base + 'fake word '.repeat(30)).slice(0, n).trimEnd().padEnd(n, 'y');
}
function longWords(tag: string) {
  const words = ['madeupword', 'fakelongword', 'layoutword', 'sampleword', 'placeholder', 'testingword'];
  let out = 'Fake ' + tag;
  for (let i = 0; out.length < 110; i++) out += ' ' + words[i % words.length];
  return out.slice(0, 110).trimEnd();
}
const REF75 = ('Fake Book ' + 'chapter and verse '.repeat(6)).slice(0, 75).trimEnd().padEnd(75, 'x');

const QUESTIONS = [
  {
    name: 'short choices, reference of about 75 characters',
    id: 'q-short',
    level: 'easy',
    emojis: '🍎 🍌 🍇 🍉',
    options: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' },
    answer: 'B',
    reference: REF75,
    selected: true,
  },
  {
    name: 'medium choices',
    id: 'q-medium',
    level: 'medium',
    emojis: '🍎 🍌 🍇 🍉 🍒',
    options: { A: chars(45, 'A'), B: chars(45, 'B'), C: chars(45, 'C'), D: chars(45, 'D') },
    answer: 'C',
    reference: 'Fake 2:2',
    selected: true,
  },
  {
    // Review of #339: a medium choice of 60 characters, with the 75-character reference.
    name: 'medium choices of 60 characters',
    id: 'q-medium60',
    level: 'medium',
    emojis: '🍎 🍌 🍇 🍉 🍒 🥝',
    options: { A: chars(60, 'A'), B: chars(60, 'B'), C: chars(60, 'C'), D: chars(60, 'D') },
    answer: 'A',
    reference: REF75,
    selected: true,
  },
  {
    name: 'choices of 130 characters',
    id: 'q-long',
    level: 'hard',
    emojis: '🍎 🍌 🍇 🍉 🍒 🥝',
    options: { A: chars(130, 'A'), B: chars(130, 'B'), C: chars(130, 'C'), D: chars(130, 'D') },
    answer: 'B',
    reference: REF75,
    selected: true,
  },
  {
    // Review of #339: long fake words break the lines early, so a choice of about 110 characters takes 5 lines.
    name: 'choices of about 110 characters with long words',
    id: 'q-longwords',
    level: 'hard',
    emojis: '🍎 🍌 🍇 🍉 🍒 🥝',
    options: {
      A: longWords('A'),
      B: longWords('B'),
      C: longWords('C'),
      D: longWords('D'),
    },
    answer: 'C',
    reference: 'Fake 3:3',
    selected: true,
  },
  {
    name: 'choices of 130 characters and a very long reference',
    id: 'q-verylong',
    level: 'hard',
    emojis: '🍎 🍌 🍇 🍉 🍒 🥝',
    options: { A: chars(130, 'A'), B: chars(130, 'B'), C: chars(130, 'C'), D: chars(130, 'D') },
    answer: 'D',
    reference: REF75 + ' ' + REF75,
    selected: true,
  },
] as const;

type Q = (typeof QUESTIONS)[number];

function game(q: Q, status: 'open' | 'locked' | 'revealed') {
  const opensAt = Date.now() - 5000;
  return {
    status,
    currentQuestionId: q.id,
    opensAt,
    endsAt: opensAt + 600_000,
    question: { id: q.id, level: q.level, emojis: q.emojis, options: q.options },
    // Review of #339: a host-run game writes "Points in this game" and "Still to win".
    points: { inGame: 120, stillToWin: 120 },
  };
}

interface Measured {
  vh: number;
  emojiTop: number;
  emojiLines: number;
  emojiTextTop: number;
  emojiTextLeft: number;
  emojiTextRight: number;
  aboveBottom: number;
  choicesTop: number;
  choicesBottom: number;
  choiceTextBottom: number;
  choiceFont: number;
  places: string;
  answer?: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    textTop: number;
    textBottom: number;
    textLeft: number;
    textRight: number;
    font: number;
    lines: number;
    color: string;
    background: string;
    image: string;
  };
  optionsLeft: number;
  optionsRight: number;
  fastest?: { left: number; top: number; right: number; bottom: number };
  scroll: number;
}

async function measure(page: Page): Promise<Measured> {
  return page.evaluate(() => {
    const rect = (el: Element) => el.getBoundingClientRect();
    const textRects = (el: Element) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    };
    const union = (rs: DOMRect[]) => ({
      top: Math.min(...rs.map((r) => r.top)),
      bottom: Math.max(...rs.map((r) => r.bottom)),
      left: Math.min(...rs.map((r) => r.left)),
      right: Math.max(...rs.map((r) => r.right)),
    });
    const lines = (rs: DOMRect[]) => {
      const tops: number[] = [];
      for (const r of rs) if (!tops.some((t) => Math.abs(t - r.top) < 4)) tops.push(r.top);
      return tops.length;
    };
    const emojis = document.querySelector('[data-testid="emoji-screen-emojis"]')!;
    const progress = document.querySelector('[data-testid="emoji-screen-progress"]')!;
    const choices = Array.from(document.querySelectorAll('.emoji-screen-options li'));
    const options = document.querySelector('.emoji-screen-options')!;
    const answer = document.querySelector<HTMLElement>('[data-testid="emoji-screen-answer"]');
    const fastest = document.querySelector('.fastest-teams');
    const emojiText = union(textRects(emojis));
    const choiceTexts = choices.map((li) => union(textRects(li.querySelector('.emoji-choice-text') ?? li)));
    const out: Measured = {
      vh: window.innerHeight,
      emojiTop: rect(emojis).top,
      emojiLines: lines(textRects(emojis)),
      emojiTextTop: emojiText.top,
      emojiTextLeft: emojiText.left,
      emojiTextRight: emojiText.right,
      aboveBottom: rect(progress).bottom,
      choicesTop: rect(options).top,
      choicesBottom: rect(options).bottom,
      choiceTextBottom: Math.max(...choiceTexts.map((t) => t.bottom)),
      choiceFont: parseFloat(getComputedStyle(options).fontSize),
      places: [emojis, ...choices].map((el) => [rect(el).top, rect(el).bottom].map(Math.round).join(',')).join(' | '),
      optionsLeft: rect(options).left,
      optionsRight: rect(options).right,
      scroll: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    };
    if (answer) {
      const t = union(textRects(answer));
      const cs = getComputedStyle(answer);
      out.answer = {
        top: rect(answer).top,
        bottom: rect(answer).bottom,
        left: rect(answer).left,
        right: rect(answer).right,
        textTop: t.top,
        textBottom: t.bottom,
        textLeft: t.left,
        textRight: t.right,
        font: parseFloat(cs.fontSize),
        lines: lines(textRects(answer)),
        color: cs.color,
        background: cs.backgroundColor,
        image: cs.backgroundImage,
      };
    }
    if (fastest) {
      const f = rect(fastest);
      out.fastest = { left: f.left, top: f.top, right: f.right, bottom: f.bottom };
    }
    return out;
  });
}


async function choiceTextSpill(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const li of Array.from(document.querySelectorAll('.emoji-screen-options li'))) {
      const box = li.getBoundingClientRect();
      for (const part of Array.from(li.querySelectorAll('.emoji-choice-text, .emoji-choice-letter'))) {
        for (const r of [part.getBoundingClientRect()]) {
          if (r.width > 0 && (r.bottom > box.bottom + 1 || r.top < box.top - 1 || r.right > box.right + 1 || r.left < box.left - 1)) {
            out.push('choice text sticks out of its card: ' + (li.textContent ?? '').slice(0, 12) + ' ' + part.className + ' d=' + [r.top - box.top, box.bottom - r.bottom, r.left - box.left, box.right - r.right].map((v) => v.toFixed(1)).join('/') + ' fs=' + getComputedStyle(part).fontSize);
            break;
          }
        }
      }
    }
    return out;
  });
}

/** Choice rows whose texts overlap each other (a choice in the top row and one in the bottom row). */
async function choiceRowOverlaps(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    const lis = Array.from(document.querySelectorAll('.emoji-screen-options li'));
    const texts = lis.map((li) =>
      Array.from(li.querySelectorAll('.emoji-choice-text, .emoji-choice-letter'))
        .map((part) => part.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0),
    );
    for (let i = 0; i < lis.length; i++) {
      for (let j = i + 1; j < lis.length; j++) {
        const a = lis[i].getBoundingClientRect();
        const b = lis[j].getBoundingClientRect();
        if (a.top < b.bottom - 1 && b.top < a.bottom - 1) continue;
        const hit = texts[i].some((ra) =>
          texts[j].some((rb) => ra.top < rb.bottom - 0.5 && rb.top < ra.bottom - 0.5 && ra.left < rb.right - 0.5 && rb.left < ra.right - 0.5),
        );
        if (hit) out.push('choice rows overlap: ' + (lis[i].textContent ?? '').slice(0, 12) + ' / ' + (lis[j].textContent ?? '').slice(0, 12));
      }
    }
    return out;
  });
}

/** The size of the answer before this change: min(2.8cqi, 3.8vh), or min(2cqi, 2.6vh) with long choices. */
async function answerFloor(page: Page) {
  return page.evaluate(() => {
    const answer = document.querySelector('[data-testid="emoji-screen-answer"]')!;
    const long = document.querySelector('.emoji-screen-options')?.getAttribute('data-choice-size') === 'long';
    const [a, b] = long ? [2, 2.6] : [2.8, 3.8];
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;width:' + a + 'cqi;height:' + b + 'vh';
    answer.parentElement!.appendChild(probe);
    const r = probe.getBoundingClientRect();
    probe.remove();
    return Math.min(r.width, r.height);
  });
}

async function pointsBoxes(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('.game-points-box')).map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }),
  );
}

for (const theme of ['light', 'dark'] as const) {
  test('T133 (#337): emoji reveal on the big screen, green answer bar, ' + theme, async ({ browser, eventId }, testInfo) => {
    test.setTimeout(300_000);
    const errors: string[] = [];
    const teams = await seedTeams(eventId, 4);
    await dbPut(ev(eventId, 'display/theme'), theme);
    for (const n of [1, 2, 3]) await dbPut(ev(eventId, 'nicknames/team-' + n), { text: 'WWWWWWWWWW WWWWWWW ' + n, at: 1 });
    await dbPut(ev(eventId, 'content/emoji'), QUESTIONS.map(({ name, ...q }) => (void name, q)));
    await dbPut(ev(eventId, 'games/emoji'), game(QUESTIONS[0], 'open'));
    const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
    await staffSignIn(screen);
    await expect(screen.getByTestId('emoji-screen-emojis')).toBeVisible();
    const problems: string[] = [];

    for (const size of SIZES) {
      await screen.setViewportSize(size);
      for (const side of [true, false]) {
        await dbPut(ev(eventId, 'display/sideBoard'), side);
        await expect(screen.getByTestId('side-board')).toHaveCount(side ? 1 : 0);
        for (const fastest of [false, true]) {
          for (const q of QUESTIONS) {
            const tag = [size.width + 'x' + size.height, 'side=' + side, 'fastest=' + fastest, q.name].join(' ');
            const bad = (m: string) => problems.push(tag + ': ' + m);
            await dbPut(ev(eventId, 'submissions/emoji/' + q.id), null);
            if (fastest) {
              for (const [i, t] of teams.slice(0, 3).entries()) {
                const at = Date.now() - 3000 + i * 100;
                await dbPut(ev(eventId, 'submissions/emoji/' + q.id + '/' + t.id), { choice: q.answer, at, submittedAt: at });
              }
            }
            await dbPut(ev(eventId, 'games/emoji'), game(q, 'open'));
            await expect(screen.getByTestId('emoji-screen')).toHaveAttribute('data-phase', 'open');
            await expect(screen.getByTestId('emoji-screen-emojis')).toHaveText(q.emojis, { useInnerText: true });
            await expect(screen.getByTestId('emoji-screen-answer')).toHaveCount(0);
            const open = await measure(screen);
            await dbPut(ev(eventId, 'games/emoji'), game(q, 'locked'));
            await expect(screen.getByTestId('emoji-screen')).toHaveAttribute('data-phase', 'locked');
            const locked = await measure(screen);
            if (locked.places !== open.places) bad('the emojis or choices moved between open and locked');

            await dbPut(ev(eventId, 'games/emoji'), game(q, 'revealed'));
            await expect(screen.getByTestId('emoji-screen-answer')).toBeVisible();
            await expect(screen.getByTestId('game-points-in-game')).toBeVisible();
            await expect(screen.getByTestId('game-points-still')).toBeVisible();
            if (fastest) await expect(screen.getByTestId('emoji-screen-fastest')).toBeVisible();
            await expect.poll(async () => (await measure(screen)).answer?.lines ?? 0).toBeGreaterThan(0);
            const r = await measure(screen);
            const a = r.answer!;
            const vh = r.vh / 100;

            // The full answer text is below the choices, with a gap of at least 1vh, and inside the window.
            const lowestChoice = Math.max(r.choicesBottom, r.choiceTextBottom);
            if (a.textTop < lowestChoice + vh - 0.5) bad('gap between choices and answer text is ' + (a.textTop - lowestChoice).toFixed(1) + 'px');
            if (a.top < lowestChoice - 0.5) bad('the green bar overlaps the choices');
            if (a.textBottom > size.height - 0.5 || a.bottom > size.height - 0.5) bad('the answer is cut off at the bottom');
            if (a.textLeft < a.left - 0.5 || a.textRight > a.right + 0.5) bad('the answer text sticks out of the bar');
            if (r.scroll > 0) bad('the page scrolls');

            // The emojis move up, close under the question number, and stay on one line; the choices follow below them.
            if (r.emojiTop >= open.emojiTop - 1) bad('the emojis did not move up: ' + open.emojiTop.toFixed(1) + ' to ' + r.emojiTop.toFixed(1));
            if (r.choicesTop >= open.choicesTop - 1) bad('the choices did not move up');
            if (r.emojiLines !== 1) bad('the emojis are on ' + r.emojiLines + ' lines');
            if (r.emojiTop < r.aboveBottom - 1) bad('the emojis overlap the question number');
            if (r.choicesTop < r.emojiTop) bad('the choices overlap the emojis');
            // Each choice text stays inside its own card.
            for (const m of await choiceTextSpill(screen)) bad(m);
            for (const m of await choiceRowOverlaps(screen)) bad(m);
            // The answer on the green bar is not smaller than before this change.
            const floor = await answerFloor(screen);
            if (a.font < floor - 0.1) bad('the answer is ' + a.font.toFixed(1) + 'px, smaller than before (' + floor.toFixed(1) + 'px)');
            if (a.textTop < a.top - 0.5 || a.textBottom > a.bottom + 0.5) bad('the answer text is cut off in the bar');
            if (r.fastest) {
              const pts = await pointsBoxes(screen);
              const f = r.fastest;
              for (const b of pts) if (b.left < f.right && b.right > f.left && b.top < f.bottom && b.bottom > f.top) bad('the fastest teams overlap a points box');
            }
            if (r.fastest) {
              const f = r.fastest;
              const overlapX = r.emojiTextRight > f.left && r.emojiTextLeft < f.right;
              if (overlapX && r.emojiTextTop < f.bottom) bad('the emojis overlap the fastest teams');
            }

            // The green bar is as wide as the choices, white text on green.
            if (Math.abs(a.left - r.optionsLeft) > 1.5 || Math.abs(a.right - r.optionsRight) > 1.5) bad('the bar is not as wide as the choices');
            if (a.color !== 'rgb(255, 255, 255)') bad('the answer text is ' + a.color);
            if (a.background !== 'rgb(21, 128, 61)' && !a.image.includes('rgb(21, 128, 61)') && !a.image.includes('rgb(23, 133, 63)')) {
              bad('the bar is not green: ' + a.background + ' ' + a.image);
            }
            for (const c of await contrastProblems(screen)) if (/answer/i.test(c)) bad(c);

            if (size.width === 1280 && side && fastest && q.id !== 'q-medium') {
              await screen.screenshot({ path: testInfo.outputPath(theme + '-' + q.id + '.png') });
            }
          }
        }
      }
    }
    expect(problems, problems.join('\n')).toEqual([]);
    expect(errors, errors.join('\n')).toEqual([]);
  });
}

test('T133 (#337): the answer on the green bar is larger than before the change', async ({ browser, eventId }) => {
  // Old sizes at the reveal: min(2.8cqi, 3.8vh), and min(2cqi, 2.6vh) with long choices.
  const teams = await seedTeams(eventId, 2);
  void teams;
  await dbPut(ev(eventId, 'content/emoji'), QUESTIONS.map(({ name, ...q }) => (void name, q)));
  await dbPut(ev(eventId, 'games/emoji'), game(QUESTIONS[0], 'revealed'));
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720 });
  await staffSignIn(screen);
  for (const size of SIZES) {
    await screen.setViewportSize(size);
    for (const side of [true, false]) {
      await dbPut(ev(eventId, 'display/sideBoard'), side);
      await expect(screen.getByTestId('side-board')).toHaveCount(side ? 1 : 0);
      for (const q of QUESTIONS.filter((x) => x.id === 'q-short' || x.id === 'q-long')) {
        await dbPut(ev(eventId, 'games/emoji'), game(q, 'revealed'));
        await expect(screen.getByTestId('emoji-screen-emojis')).toHaveText(q.emojis, { useInnerText: true });
        const fonts = await screen.evaluate(() => {
          const answer = document.querySelector('[data-testid="emoji-screen-answer"]')!;
          const probe = document.createElement('div');
          probe.style.cssText = 'position:absolute;visibility:hidden;width:2cqi;height:2.6vh';
          answer.parentElement!.appendChild(probe);
          const cqi = probe.getBoundingClientRect().width / 2;
          const vh = probe.getBoundingClientRect().height / 2.6;
          probe.remove();
          return { now: parseFloat(getComputedStyle(answer).fontSize), cqi, vh };
        });
        const old = q.id === 'q-long' ? Math.min(2 * fonts.cqi, 2.6 * fonts.vh) : Math.min(2.8 * fonts.cqi, 3.8 * fonts.vh);
        expect(fonts.now, size.width + ' side=' + side + ' ' + q.id + ': ' + fonts.now + ' vs old ' + old).toBeGreaterThan(old + 0.5);
      }
    }
  }
});
