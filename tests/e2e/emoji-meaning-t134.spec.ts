import type { Page } from '@playwright/test';
import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, ev } from './helpers';
import { contrastProblems } from './contrast';

// T134 (#338): after the reveal, the green bar on the big screen says what each emoji stands for.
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

const MEANING = '🍎 Apple tree beside water + 🚢 Wooden boat on a river + 🌈 Rainbow over hills + 🕊️ Dove!';

const BASE = {
  id: 'q-meaning',
  level: 'hard',
  emojis: '🍎 🚢 🌈 🕊️',
  options: { A: chars(130, 'A'), B: chars(130, 'B'), C: chars(130, 'C'), D: chars(130, 'D') },
  answer: 'D',
  reference: 'Fake 9:9',
  meaning: MEANING,
  selected: true,
};

function game(q: typeof BASE, status: 'open' | 'locked' | 'revealed') {
  const opensAt = Date.now() - 5000;
  return {
    status,
    currentQuestionId: q.id,
    opensAt,
    endsAt: opensAt + 600_000,
    question: { id: q.id, level: q.level, emojis: q.emojis, options: q.options },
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
  emojiTextBottom: number;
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
      emojiTextBottom: emojiText.bottom,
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

const PARTS = MEANING.split(' + ');
const SPANS = PARTS.map((p, i) => (i === 0 ? 'Answer D - ' : '') + p + (i < PARTS.length - 1 ? ' +' : ''));

async function spanPlaces(page: Page) {
  return page.getByTestId('emoji-screen-answer').evaluate((el) =>
    Array.from(el.querySelectorAll(':scope > span')).map((span) => {
      const range = document.createRange();
      range.selectNodeContents(span);
      const rs = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
      return {
        text: span.textContent ?? '',
        tops: Array.from(new Set(rs.map((r) => Math.round(r.top)))),
        top: Math.min(...rs.map((r) => r.top)),
        left: Math.min(...rs.map((r) => r.left)),
        right: Math.max(...rs.map((r) => r.right)),
      };
    }),
  );
}

for (const theme of ['light', 'dark'] as const) {
  test('T134 (#338): long choices and a 90-character meaning in several parts, ' + theme, async ({ browser, eventId }, testInfo) => {
    test.setTimeout(180_000);
    expect(MEANING).toHaveLength(90);
    for (const c of Object.values(BASE.options)) expect(c).toHaveLength(130);
    const errors: string[] = [];
    const teams = await seedTeams(eventId, 4);
    await dbPut(ev(eventId, 'display/theme'), theme);
    await dbPut(ev(eventId, 'content/emoji'), [BASE]);
    await dbPut(ev(eventId, 'games/emoji'), game(BASE, 'open'));
    const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
    await staffSignIn(screen);
    await expect(screen.getByTestId('emoji-screen-emojis')).toBeVisible();
    const problems: string[] = [];
    let wrapped = 0;

    for (const size of SIZES) {
      await screen.setViewportSize(size);
      for (const side of [true, false]) {
        await dbPut(ev(eventId, 'display/sideBoard'), side);
        await expect(screen.getByTestId('side-board')).toHaveCount(side ? 1 : 0);
        for (const fastest of [false, true]) {
          const q = BASE;
          const tag = [theme, size.width + 'x' + size.height, 'side=' + side, 'fastest=' + fastest].join(' ');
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
          await expect(screen.getByTestId('emoji-screen-answer')).toHaveCount(0);
          await expect(screen.locator('body')).not.toContainText('Apple tree beside water');

          await dbPut(ev(eventId, 'games/emoji'), game(q, 'revealed'));
          const bar = screen.getByTestId('emoji-screen-answer');
          await expect(bar).toBeVisible();
          await expect(bar).toHaveText(SPANS.join(' '));
          await expect(screen.getByTestId('game-points-in-game')).toBeVisible();
          if (fastest) await expect(screen.getByTestId('emoji-screen-fastest')).toBeVisible();
          else await expect(screen.getByTestId('emoji-screen-fastest')).toHaveCount(0);
          await expect.poll(async () => (await measure(screen)).answer?.lines ?? 0).toBeGreaterThan(0);
          // Let the side leaderboard transition (0.25 s) and the fonts finish before measuring.
          await screen.evaluate(async () => {
            await document.fonts.ready;
            await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          });

          const r = await measure(screen);
          const a = r.answer!;
          const lowestChoice = Math.max(r.choicesBottom, r.choiceTextBottom);
          if (a.top < lowestChoice - 0.5) bad('the green bar overlaps the choices');
          if (a.textBottom > size.height - 0.5 || a.bottom > size.height - 0.5) bad('the answer is cut off at the bottom');
          if (a.textLeft < a.left - 0.5 || a.textRight > a.right + 0.5) bad('the answer text sticks out of the bar');
          if (a.textTop < a.top - 0.5 || a.textBottom > a.bottom + 0.5) bad('the answer text is cut off in the bar');
          if (r.scroll > 0) bad('the page scrolls');
          if (r.emojiTextBottom > r.choicesTop + 0.5) bad('the emojis overlap the choices');
          for (const m of await choiceTextSpill(screen)) bad(m);
          for (const m of await choiceRowOverlaps(screen)) bad(m);
          for (const c of await contrastProblems(screen)) if (/answer/i.test(c)) bad(c);
          const floor = await answerFloor(screen);
          if (a.font < floor - 0.1) bad('the answer is ' + a.font.toFixed(1) + 'px, smaller than the smallest size (' + floor.toFixed(1) + 'px)');

          // Each part stays on one line. Where a new line starts, the part before it ends with "+".
          const parts = await spanPlaces(screen);
          if (parts.map((p) => p.text).join('|') !== SPANS.join('|')) bad('unexpected parts: ' + parts.map((p) => p.text).join('|'));
          const lineTops: number[] = [];
          for (const [i, p] of parts.entries()) {
            if (p.tops.length === 0 || p.tops.some((t) => Math.abs(t - p.top) > 4)) {
              bad('part ' + (i + 1) + ' breaks inside itself');
            }
            if (!lineTops.some((t) => Math.abs(t - p.top) < 4)) lineTops.push(p.top);
            if (i > 0) {
              const before = parts[i - 1];
              if (p.top > before.top + 4) {
                wrapped++;
                if (!before.text.endsWith(' +')) bad('a line does not end with "+"');
              } else if (p.left < before.right - 0.5) {
                bad('two parts overlap');
              }
            }
          }
          // The fit counts the same lines as the parts take.
          if (a.lines !== lineTops.length) bad('the bar counts ' + a.lines + ' lines, the parts take ' + lineTops.length);
          if (lineTops.length === 0 || lineTops.length > 2) bad('the bar takes ' + lineTops.length + ' lines');

          if (fastest) await screen.screenshot({ path: testInfo.outputPath(theme + '-' + size.width + '-side-' + side + '.png') });
        }
      }
    }
    expect(problems, problems.join('\n')).toEqual([]);
    expect(wrapped).toBeGreaterThan(0);
    expect(errors, errors.join('\n')).toEqual([]);
  });
}
